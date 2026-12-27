/**
 * Jahres-Rhythmus aus Anker (Startdatum + N/S/F-Blöcke) — generisch für beliebige Werkspläne.
 * Keine festen Kalenderdaten im Modul; Import nutzt KI-Anker + Legende + optional pattern.
 *
 * Legende: Rhythmus-FREE entspricht @shift_plan „FREE“ (wie hintergrund_mapping „arbeitsfrei“
 * in der Extract-Phase). Dunkle OCR-Zellen werden dort aufgelöst, nicht hier neu geraten.
 */
import {
  DEFAULT_HOLIDAY_REGION,
  getPublicHolidaysForYear,
  resolveHolidayRegion,
  type HolidayRegionConfig,
} from './holidayRegion';
import type { ShiftLegend } from './shiftPlanLegend';

export type ShiftCode = 'N' | 'S' | 'F';
export type DayCode = ShiftCode | 'FREE' | 'AZV' | 'MTV' | 'FN' | 'FT';

/** `calendar`: count/free_after = Kalendertage. `werktage`: count = Mo–Fr (optional Sa), free_after = Kalendertage Pause. */
export type RotationMode = 'calendar' | 'werktage';

export type YearPlanAnchor = {
  start_date: string;
  start_shift: ShiftCode;
};

export type RotationPattern = {
  N: { count: number; free_after: number };
  S: { count: number; free_after: number };
  F: { count: number; free_after: number };
  start_date: string;
  start_shift: ShiftCode;
  rotation_mode?: RotationMode;
  samstag_arbeit?: boolean;
};

export type RotationBlockOverride = Partial<Record<ShiftCode, { count?: number; free_after?: number }>>;

/** Fallback N→S→F-Blöcke, nur wenn Anker kein pattern liefert (MGB 4-Tage-System). */
export const DEFAULT_MGB_ROTATION_BLOCKS = {
  N: { count: 4, free_after: 3 },
  S: { count: 4, free_after: 2 },
  F: { count: 4, free_after: 3 },
} as const;

export type DetectedRotationBlock = {
  schicht: string;
  arbeitstage: number;
  freitage: number;
};

/** Chronologische Blockfolge für Uhrwerk (KI detected_rotation_blocks). */
export type OrderedRotationBlock = {
  schicht: ShiftCode;
  arbeitstage: number;
  freitage: number;
};

export type AnchorOverlayDay = { datum: string; code: string };

export type AnchorFeiertagErkannt = { datum: string; symbol: string; typ: string };

export type AnchorScanResult = {
  gruppe?: string;
  erster_schicht_typ?: string;
  start_datum?: string;
  pattern?: RotationBlockOverride;
  detected_rotation_blocks?: DetectedRotationBlock[];
  /** KI: Raster-Symbol → App-Code (z. B. ★F → HOLIDAY). */
  symbol_mapping?: Record<string, string>;
  sonderzeichen_regeln?: Record<string, string>;
  overlay_days?: AnchorOverlayDay[];
  /** Sichtbare ★F-Tage aus dem Scan (Server normalisiert → overlay_days / special_days). */
  feiertage_erkannt?: AnchorFeiertagErkannt[];
  special_days?: Record<string, string>;
  sondertage?: Record<string, string>;
};

export type YearPlanJsonRow = {
  datum: string;
  schicht: 'F' | 'S' | 'N' | 'Frei' | 'HOLIDAY';
};

function toBlock(
  raw: { count?: number; free_after?: number } | undefined,
  fallback: { count: number; free_after: number },
): { count: number; free_after: number } {
  const countRaw = Number(raw?.count ?? fallback.count);
  const freeRaw = Number(raw?.free_after ?? fallback.free_after);
  return {
    count: Math.max(0, Number.isFinite(countRaw) && countRaw > 0 ? countRaw : fallback.count),
    free_after: Math.max(
      0,
      Number.isFinite(freeRaw) && freeRaw >= 0 ? freeRaw : fallback.free_after,
    ),
  };
}

export function normalizeRotationMode(mode?: string | null): RotationMode {
  return mode === 'werktage' ? 'werktage' : 'calendar';
}

function assertValidStartDate(iso: string): void {
  const trimmed = String(iso ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new Error('Startdatum ungültig — bitte YYYY-MM-DD eingeben (z. B. 2026-01-03).');
  }
  const d = parseLocalIsoDate(trimmed);
  if (Number.isNaN(d.getTime())) {
    throw new Error('Startdatum ungültig — bitte ein gültiges Kalenderdatum wählen.');
  }
}

/** Verhindert Endlosschleife, wenn count und free_after beide 0 sind. */
function ensureRotationCursorAdvances(
  beforeMs: number,
  afterMs: number,
  currentDate: Date,
): Date {
  if (afterMs !== beforeMs) return currentDate;
  return addDays(currentDate, 1);
}

function hasAnchorPattern(pat: AnchorScanResult['pattern']): pat is RotationBlockOverride {
  return !!pat && typeof pat === 'object' && Object.keys(pat).length > 0;
}

function isFreeSegmentLabel(schicht: string): boolean {
  const u = schicht.trim().toUpperCase();
  return u === 'FREI' || u === 'FREE' || u === 'PAUSE' || u === 'R';
}

/** Neu: `{ schicht, tage }` — alternierend Arbeit/Frei in Bild-Reihenfolge. */
function isChronologicalTageFormat(raw: unknown[]): boolean {
  return raw.some((item) => {
    if (!item || typeof item !== 'object') return false;
    const row = item as Record<string, unknown>;
    const hasTage = row.tage != null || row.days != null;
    const hasLegacy =
      row.arbeitstage != null ||
      row.freitage != null ||
      row.count != null ||
      row.free_after != null;
    return hasTage && !hasLegacy;
  });
}

/** KI-Chronologie (tage-Segmente) → interne Arbeit+Frei-Blöcke. */
function segmentsToOrderedBlocks(
  segments: { schicht: ShiftCode | 'FREE'; tage: number }[],
): OrderedRotationBlock[] {
  const blocks: OrderedRotationBlock[] = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.schicht === 'FREE') {
      if (blocks.length > 0) blocks[blocks.length - 1].freitage += seg.tage;
      continue;
    }
    let freitage = 0;
    const next = segments[i + 1];
    if (next?.schicht === 'FREE') {
      freitage = next.tage;
      i++;
    }
    blocks.push({ schicht: seg.schicht, arbeitstage: seg.tage, freitage });
  }
  return blocks;
}

function parseChronologicalTageSegments(
  detected: unknown[],
): { schicht: ShiftCode | 'FREE'; tage: number }[] | null {
  const segments: { schicht: ShiftCode | 'FREE'; tage: number }[] = [];
  for (const item of detected) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const rawSchicht = String(row.schicht ?? row.shift ?? '').trim();
    const tage = Math.max(
      0,
      Number.parseInt(String(row.tage ?? row.days ?? ''), 10) || 0,
    );
    if (tage <= 0) continue;
    if (isFreeSegmentLabel(rawSchicht)) {
      segments.push({ schicht: 'FREE', tage });
      continue;
    }
    const su = rawSchicht.toUpperCase();
    if (su !== 'N' && su !== 'S' && su !== 'F') continue;
    segments.push({ schicht: su as ShiftCode, tage });
  }
  return segments.length > 0 ? segments : null;
}

/** KI-Array → chronologische Blockliste (Reihenfolge bleibt erhalten). */
export function parseOrderedRotationBlocks(detected: unknown): OrderedRotationBlock[] | null {
  if (!Array.isArray(detected) || detected.length === 0) return null;
  if (isChronologicalTageFormat(detected)) {
    const segments = parseChronologicalTageSegments(detected);
    if (!segments) return null;
    const blocks = segmentsToOrderedBlocks(segments);
    return blocks.length > 0 ? blocks : null;
  }
  const blocks: OrderedRotationBlock[] = [];
  for (const item of detected) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const schicht = String(row.schicht ?? row.shift ?? '')
      .trim()
      .toUpperCase();
    if (schicht !== 'N' && schicht !== 'S' && schicht !== 'F') continue;
    const arbeitstage = Math.max(
      0,
      Number.parseInt(String(row.arbeitstage ?? row.count ?? ''), 10) || 0,
    );
    const freitage = Math.max(
      0,
      Number.parseInt(String(row.freitage ?? row.free_after ?? ''), 10) || 0,
    );
    if (arbeitstage <= 0 && freitage <= 0) continue;
    blocks.push({ schicht: schicht as ShiftCode, arbeitstage, freitage });
  }
  return blocks.length > 0 ? blocks : null;
}

/** KI-Array detected_rotation_blocks → RotationBlockOverride (N/S/F, letzter Block pro Schicht). */
export function rotationBlocksFromDetected(
  detected: unknown,
): RotationBlockOverride | null {
  const ordered = parseOrderedRotationBlocks(detected);
  if (!ordered) return null;
  const partial: RotationBlockOverride = {};
  for (const b of ordered) {
    partial[b.schicht] = {
      count: b.arbeitstage > 0 ? b.arbeitstage : undefined,
      free_after: b.freitage,
    };
  }
  return Object.keys(partial).length > 0 ? partial : null;
}

/** Review-Overrides auf chronologische KI-Blöcke anwenden (gleiche Schicht → gleiche Länge). */
export function applyOverrideToOrderedBlocks(
  blocks: OrderedRotationBlock[],
  override?: RotationBlockOverride | null,
): OrderedRotationBlock[] {
  if (!override) return blocks;
  return blocks.map((b) => ({
    schicht: b.schicht,
    arbeitstage:
      override[b.schicht]?.count != null && override[b.schicht]!.count! > 0
        ? override[b.schicht]!.count!
        : b.arbeitstage,
    freitage:
      override[b.schicht]?.free_after != null
        ? Math.max(0, override[b.schicht]!.free_after!)
        : b.freitage,
  }));
}

/** RotationPattern N→S→F als chronologische Fallback-Blöcke (nur ohne KI-Liste). */
export function patternToOrderedBlocks(pattern: RotationPattern): OrderedRotationBlock[] {
  const shifts: ShiftCode[] = ['N', 'S', 'F'];
  return shifts.map((schicht) => ({
    schicht,
    arbeitstage: Math.max(0, Number(pattern[schicht]?.count || 0)),
    freitage: Math.max(0, Number(pattern[schicht]?.free_after || 0)),
  }));
}

/** Chronologische KI-Blockliste (geparst); Roh-Array allein reicht nicht. */
export function getOrderedKiBlocks(
  anchor: Pick<AnchorScanResult, 'detected_rotation_blocks'>,
): OrderedRotationBlock[] | null {
  return parseOrderedRotationBlocks(anchor.detected_rotation_blocks);
}

export function collectRawDetectedRotationBlocks(
  anchor?: AnchorScanResult | null,
  legend?: ShiftLegend | null,
): DetectedRotationBlock[] | null {
  const fromAnchor = anchor?.detected_rotation_blocks;
  if (Array.isArray(fromAnchor) && fromAnchor.length > 0) return fromAnchor;
  const fromLegend = legend?.detected_rotation_blocks;
  if (Array.isArray(fromLegend) && fromLegend.length > 0) return fromLegend;
  return null;
}

export function hasValidDetectedRotationBlocks(detected: unknown): boolean {
  return (parseOrderedRotationBlocks(detected)?.length ?? 0) > 0;
}

export function hasDetectedRotationBlocks(anchor: AnchorScanResult): boolean {
  if (getOrderedKiBlocks(anchor)?.length) return true;
  return hasAnchorPattern(anchor.pattern);
}

const MGB_JANUARY_2026_ANCHOR = {
  start_datum: '2026-01-05',
  erster_schicht_typ: 'N' as const,
};

/** Anker normalisieren; 2026 ohne gültigen KI-Anker → 05.01. + N (nur wenn KI keinen liefert). */
export function resolveHybridAnchor(
  anchor: AnchorScanResult,
  year: number,
  opts?: { userUploadedPlan?: boolean },
): AnchorScanResult {
  const start = String(anchor.start_datum ?? '').trim();
  const shiftRaw = String(anchor.erster_schicht_typ ?? '')
    .trim()
    .toUpperCase();
  const hasValidStart = /^\d{4}-\d{2}-\d{2}$/.test(start);
  const hasValidShift = shiftRaw === 'N' || shiftRaw === 'S' || shiftRaw === 'F';
  if (hasValidStart && hasValidShift) return anchor;
  if (year !== 2026 || opts?.userUploadedPlan === false) return anchor;
  console.warn('[shiftCalculator] KI anchor missing, using MGB January fallback');
  return {
    ...anchor,
    start_datum: hasValidStart ? start : MGB_JANUARY_2026_ANCHOR.start_datum,
    erster_schicht_typ: hasValidShift
      ? (shiftRaw as ShiftCode)
      : MGB_JANUARY_2026_ANCHOR.erster_schicht_typ,
  };
}

function normalizeStartShift(raw: string | undefined): ShiftCode {
  const u = String(raw ?? 'N')
    .trim()
    .toUpperCase();
  return u === 'S' || u === 'F' ? u : 'N';
}

export function anchorScanToYearPlanAnchor(anchor: AnchorScanResult): YearPlanAnchor {
  return {
    start_date: String(anchor.start_datum ?? '').trim(),
    start_shift: normalizeStartShift(anchor.erster_schicht_typ),
  };
}

/** Baut RotationPattern aus Anker-JSON; DEFAULT_MGB nur ohne gültige KI-Blockliste. */
export function buildRotationFromAnchor(
  anchor: AnchorScanResult,
  patternOverride?: RotationBlockOverride,
  rhythm?: Pick<RotationPattern, 'rotation_mode' | 'samstag_arbeit'>,
  rawDetected?: DetectedRotationBlock[] | null,
): RotationPattern {
  const start_shift = normalizeStartShift(anchor.erster_schicht_typ);
  const start_date = String(anchor.start_datum ?? '').trim();
  const detected = rawDetected ?? anchor.detected_rotation_blocks ?? null;
  const orderedKi = parseOrderedRotationBlocks(detected);
  const kiBlocks = orderedKi?.length ? rotationBlocksFromDetected(detected) : null;
  const pat =
    patternOverride ??
    (hasAnchorPattern(anchor.pattern) ? anchor.pattern : null) ??
    kiBlocks;
  const useDefaults = !pat && !orderedKi?.length;
  const zeroFb = { count: 0, free_after: 0 };
  const fb = (code: ShiftCode) =>
    orderedKi?.length ? zeroFb : DEFAULT_MGB_ROTATION_BLOCKS[code];
  return {
    N: toBlock(useDefaults ? undefined : pat?.N, fb('N')),
    S: toBlock(useDefaults ? undefined : pat?.S, fb('S')),
    F: toBlock(useDefaults ? undefined : pat?.F, fb('F')),
    start_date,
    start_shift,
    rotation_mode: rhythm?.rotation_mode
      ? normalizeRotationMode(rhythm.rotation_mode)
      : 'calendar',
    samstag_arbeit: rhythm?.samstag_arbeit,
  };
}

export function resolveRotationPattern(
  anchor: YearPlanAnchor,
  pattern?: RotationBlockOverride | RotationPattern | null,
): RotationPattern {
  if (pattern && 'N' in pattern && 'S' in pattern && 'F' in pattern) {
    const full = pattern as RotationPattern;
    return {
      N: toBlock(full.N, DEFAULT_MGB_ROTATION_BLOCKS.N),
      S: toBlock(full.S, DEFAULT_MGB_ROTATION_BLOCKS.S),
      F: toBlock(full.F, DEFAULT_MGB_ROTATION_BLOCKS.F),
      start_date: anchor.start_date,
      start_shift: anchor.start_shift,
      rotation_mode: normalizeRotationMode(full.rotation_mode),
      samstag_arbeit: full.samstag_arbeit === true,
    };
  }
  return buildRotationFromAnchor(
    {
      start_datum: anchor.start_date,
      erster_schicht_typ: anchor.start_shift,
      pattern: pattern ?? undefined,
    },
    pattern ?? undefined,
  );
}

/** @shift_plan-Speicher: FT → HOLIDAY, FREE bleibt FREE (Legende-kompatibel). */
export function dayCodePlanToStorage(plan: Record<string, DayCode>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, code] of Object.entries(plan)) {
    if (code === 'FT') out[key] = 'HOLIDAY';
    else out[key] = code;
  }
  return out;
}

function dayCodeToJsonSchicht(code: DayCode): YearPlanJsonRow['schicht'] {
  if (code === 'FT') return 'HOLIDAY';
  if (code === 'FREE') return 'Frei';
  if (code === 'N' || code === 'S' || code === 'F') return code;
  return 'Frei';
}

export type Sondereintrag = {
  datum: string;
  typ: 'AZV' | 'MTV' | 'FN' | 'FT';
};

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** ISO YYYY-MM-DD ohne UTC-Verschiebung (new Date('YYYY-MM-DD') wäre UTC-Mitternacht). */
function parseLocalIsoDate(iso: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso).trim());
  if (!m) return new Date(iso);
  return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
}

function getDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Vom 01.01. des Planjahres bis zum Tag vor dem Anker: FREI (Plan beginnt oft später im Jahr). */
function fillPreAnchorFreeDays(
  plan: Record<string, DayCode>,
  year: number,
  startDate: Date,
): void {
  const yearStart = new Date(year, 0, 1);
  if (startDate.getFullYear() !== year || startDate <= yearStart) return;
  for (let d = new Date(yearStart); d < startDate; d = addDays(d, 1)) {
    plan[getDateKey(d)] = 'FREE';
  }
}

/** Mo–Fr immer; Sa nur mit samstag_arbeit; So nie. */
export function isWorkEligibleDay(date: Date, samstagArbeit: boolean): boolean {
  const dow = date.getDay();
  if (dow === 0) return false;
  if (dow === 6) return samstagArbeit;
  return true;
}

export type DisplayOverlays = {
  /** Gesetzliche Feiertage als FT/HOLIDAY — verschiebt den Rhythmus-Index nicht. */
  holidays?: boolean;
  /** Land/Bundesland für date-holidays (Default: DE/NW). */
  region?: HolidayRegionConfig;
  /** Kurzform zu region (countryCode + optional regionCode/state). */
  countryCode?: string;
  regionCode?: string;
  /** z. B. { "2026-12-31": "MTV" } aus Legende/KI */
  specialDays?: Record<string, DayCode | string>;
  /** KI-Blockfolge für Uhrwerk; hat Vorrang vor festem N→S→F-Muster. */
  detected_rotation_blocks?: DetectedRotationBlock[] | null;
};

export type { HolidayRegionConfig };

function normalizeOverlayDayCode(raw: string): DayCode | null {
  const u = String(raw ?? '').trim().toUpperCase();
  if (u === 'N' || u === 'S' || u === 'F') return u;
  if (u === 'FREE' || u === 'FREI') return 'FREE';
  if (u === 'FT' || u === 'HOLIDAY' || u === '*') return 'FT';
  if (u === 'MTV' || u === '>') return 'MTV';
  if (u === 'AZV') return 'AZV';
  if (u === 'FN' || u === '0') return 'FN';
  return null;
}

const DEFAULT_SYMBOL_MAPPING: Record<string, string> = {
  '★F': 'HOLIDAY',
  '*': 'HOLIDAY',
  '>': 'MTV',
  '<': 'AZV',
  '0': 'FN',
};

function codeFromSymbolMappingEntry(raw: string): DayCode | null {
  const u = String(raw ?? '').trim().toUpperCase();
  if (u === 'HOLIDAY' || u === 'FT' || u === '*') return 'FT';
  return normalizeOverlayDayCode(u);
}

/** Legende/Anchor-Sonderzeichen + optionale overlay_days; Rhythmus unberührt. */
export function specialDaysFromLegendAndAnchor(
  legend: ShiftLegend | null | undefined,
  anchor: AnchorScanResult | null | undefined,
  year: number,
): Record<string, DayCode> {
  const out: Record<string, DayCode> = {};
  const sz = legend?.sonderzeichen_mapping ?? {};
  if (Object.prototype.hasOwnProperty.call(sz, '>')) {
    out[`${year}-12-31`] = 'MTV';
  }

  const symMap = {
    ...DEFAULT_SYMBOL_MAPPING,
    ...(anchor?.symbol_mapping ?? {}),
    ...(anchor?.sonderzeichen_regeln ?? {}),
  };
  if (Object.prototype.hasOwnProperty.call(symMap, '>') && !out[`${year}-12-31`]) {
    out[`${year}-12-31`] = 'MTV';
  }

  const overlayList = anchor?.overlay_days;
  if (Array.isArray(overlayList)) {
    for (const item of overlayList) {
      const dateKey = String(item?.datum ?? '').trim();
      const mapped = codeFromSymbolMappingEntry(String(item?.code ?? ''));
      if (mapped && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)) out[dateKey] = mapped;
    }
  }

  const feiertage = anchor?.feiertage_erkannt;
  if (Array.isArray(feiertage)) {
    for (const item of feiertage) {
      const dateKey = String(item?.datum ?? '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && !out[dateKey]) out[dateKey] = 'FT';
    }
  }

  const raw = anchor?.sondertage ?? anchor?.special_days;
  if (raw && typeof raw === 'object') {
    for (const [dateKey, token] of Object.entries(raw)) {
      const mapped = codeFromSymbolMappingEntry(String(token));
      if (mapped && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)) out[dateKey] = mapped;
    }
  }
  return out;
}

/**
 * Nur Anzeige — ändert nicht den zugrunde liegenden clockwork dayIndex.
 * Feiertage: N/S/F → FT; FREE → FT. specialDays überschreibt zuletzt.
 */
export function applyDisplayOverlays(
  displayPlan: Record<string, DayCode>,
  overlays?: DisplayOverlays,
  year?: number,
): Record<string, DayCode> {
  const out = { ...displayPlan };
  const applyHolidays = overlays?.holidays !== false;

  if (applyHolidays && year != null) {
    const region = resolveHolidayRegion({
      region: overlays?.region,
      countryCode: overlays?.countryCode,
      regionCode: overlays?.regionCode,
    });
    const statutory = getPublicHolidaysForYear(year, region);
    for (const dateKey of Object.keys(statutory)) {
      if (!(dateKey in out)) continue;
      const code = out[dateKey];
      if (code === 'N' || code === 'S' || code === 'F') {
        out[dateKey] = 'FT';
      } else if (!code || code === 'FREE') {
        out[dateKey] = 'FT';
      }
    }
  }

  if (overlays?.specialDays) {
    for (const [dateKey, token] of Object.entries(overlays.specialDays)) {
      const mapped = normalizeOverlayDayCode(String(token));
      if (mapped && (year == null || dateKey.startsWith(`${year}-`))) {
        if (!(dateKey in out)) continue;
        const base = out[dateKey];
        // KI/Scan-Feiertag auf FREE → FT (Speicher: HOLIDAY); auf Schicht → FT
        if (mapped === 'FT' && (!base || base === 'FREE')) {
          out[dateKey] = 'FT';
        } else if (mapped === 'FT' && (base === 'N' || base === 'S' || base === 'F')) {
          out[dateKey] = 'FT';
        } else {
          out[dateKey] = mapped;
        }
      }
    }
  }

  return out;
}

/** @deprecated Alias — nutzt applyDisplayOverlays. */
export function applyStatutoryHolidays(
  plan: Record<string, DayCode>,
  year: number,
): Record<string, DayCode> {
  return applyDisplayOverlays(plan, { holidays: true }, year);
}

const MS_PER_DAY = 86_400_000;

function calendarDaysSinceAnchor(anchor: Date, date: Date): number {
  return Math.floor((date.getTime() - anchor.getTime()) / MS_PER_DAY);
}

/** Expandiert chronologische Blöcke zu Tag-Slots; Tag 0 = erster Arbeitstag am Anker (start_shift). */
export function expandOrderedBlocksToCycle(
  blocks: OrderedRotationBlock[],
  startShift: ShiftCode,
): DayCode[] {
  const expanded: DayCode[] = [];
  for (const b of blocks) {
    for (let i = 0; i < b.arbeitstage; i++) expanded.push(b.schicht);
    for (let i = 0; i < b.freitage; i++) expanded.push('FREE');
  }
  if (expanded.length === 0) return ['FREE'];

  let offset = 0;
  let pos = 0;
  for (const b of blocks) {
    if (b.schicht === startShift) {
      offset = pos;
      break;
    }
    pos += b.arbeitstage + b.freitage;
  }
  if (offset <= 0 || offset >= expanded.length) return expanded;
  return [...expanded.slice(offset), ...expanded.slice(0, offset)];
}

/** Fallback-Zyklus aus N→S→F-Pattern (nur wenn keine KI-Blockliste). */
export function buildClockworkCycle(pattern: RotationPattern): DayCode[] {
  return expandOrderedBlocksToCycle(patternToOrderedBlocks(pattern), pattern.start_shift);
}

/**
 * Reiner Kalender-Uhrwerk-Rhythmus: dayIndex = Kalendertage seit Anker (kein Werktag-Skip).
 * Vor dem Anker im Planjahr: FREE. Feiertage/MTV erst in applyDisplayOverlays.
 */
export function computeRotationYearPlanClockwork(
  pattern: RotationPattern,
  year: number,
  orderedBlocks?: OrderedRotationBlock[] | null,
): Record<string, DayCode> {
  assertValidStartDate(pattern.start_date);
  const plan: Record<string, DayCode> = {};
  const cycle =
    orderedBlocks && orderedBlocks.length > 0
      ? expandOrderedBlocksToCycle(orderedBlocks, pattern.start_shift)
      : buildClockworkCycle(pattern);
  const cycleLength = Math.max(1, cycle.length);
  const anchor = parseLocalIsoDate(pattern.start_date);
  const yearStart = new Date(year, 0, 1);
  const yearEnd = new Date(year, 11, 31);

  fillPreAnchorFreeDays(plan, year, anchor);

  for (let d = new Date(yearStart); d <= yearEnd && d.getFullYear() === year; d = addDays(d, 1)) {
    if (d < anchor) continue;
    const dayIndex = calendarDaysSinceAnchor(anchor, d);
    plan[getDateKey(d)] = cycle[((dayIndex % cycleLength) + cycleLength) % cycleLength];
  }

  return plan;
}

/**
 * Dynamischer Jahresrhythmus: Anker + N/S/F-Blöcke (count + free_after), kein festes 28-Tage-Array.
 * @param legend — optional; Rhythmus-FREE = Speicher FREE (Extract nutzt hintergrund_mapping separat).
 * @param pattern — Block-Overrides oder volles RotationPattern; fehlt → DEFAULT_MGB_ROTATION_BLOCKS.
 * @param overlayOpts.detected_rotation_blocks — chronologische KI-Blöcke für Uhrwerk (optional).
 */
export function calculateYearPlan(
  anchor: YearPlanAnchor,
  year: number,
  legend?: ShiftLegend | null,
  pattern?: RotationBlockOverride | RotationPattern | null,
  overlayOpts?: DisplayOverlays,
): Record<string, DayCode> {
  assertValidStartDate(anchor.start_date);
  const rotation = resolveRotationPattern(anchor, pattern);
  return computeRotationYearPlan(rotation, year, legend, overlayOpts);
}

/** Kompatibilität: volles RotationPattern (Setup-Screen). */
export function calculateYearPlanFromRotation(
  pattern: RotationPattern,
  year: number,
  legend?: ShiftLegend | null,
): Record<string, DayCode> {
  return calculateYearPlan(
    { start_date: pattern.start_date, start_shift: pattern.start_shift },
    year,
    legend,
    pattern,
  );
}

function computeRotationYearPlanCalendar(
  pattern: RotationPattern,
  year: number,
): Record<string, DayCode> {
  const plan: Record<string, DayCode> = {};
  const shifts: ShiftCode[] = ['N', 'S', 'F'];
  const startDate = parseLocalIsoDate(pattern.start_date);
  let currentDate = startDate;
  let shiftIndex = Math.max(0, shifts.indexOf(pattern.start_shift));
  let guard = 0;

  fillPreAnchorFreeDays(plan, year, startDate);

  while (currentDate.getFullYear() === year) {
    if (++guard > 4000) break;
    const cursorBefore = currentDate.getTime();
    const currentShift = shifts[shiftIndex % 3];
    const count = Math.max(0, Number(pattern[currentShift]?.count || 0));
    const freeAfter = Math.max(0, Number(pattern[currentShift]?.free_after || 0));

    for (let i = 0; i < count; i++) {
      plan[getDateKey(currentDate)] = currentShift;
      currentDate = addDays(currentDate, 1);
    }

    for (let i = 0; i < freeAfter; i++) {
      plan[getDateKey(currentDate)] = 'FREE';
      currentDate = addDays(currentDate, 1);
    }

    currentDate = ensureRotationCursorAdvances(cursorBefore, currentDate.getTime(), currentDate);
    shiftIndex++;
  }

  return plan;
}

/**
 * Werktage-Modus: `count` = Arbeitstage (Mo–Fr, optional Sa). Kalendertage Sa/So im Block → FREE.
 * `free_after` = Kalendertage Pause danach (wie bisher; Wochenenden zählen mit, bleiben ohne Schicht).
 */
function computeRotationYearPlanWerktage(
  pattern: RotationPattern,
  year: number,
  samstagArbeit: boolean,
): Record<string, DayCode> {
  const plan: Record<string, DayCode> = {};
  const shifts: ShiftCode[] = ['N', 'S', 'F'];
  const startDate = parseLocalIsoDate(pattern.start_date);
  let currentDate = startDate;
  let shiftIndex = Math.max(0, shifts.indexOf(pattern.start_shift));
  let guard = 0;

  fillPreAnchorFreeDays(plan, year, startDate);

  while (currentDate.getFullYear() === year) {
    if (++guard > 4000) break;
    const cursorBefore = currentDate.getTime();
    const currentShift = shifts[shiftIndex % 3];
    const count = Math.max(0, Number(pattern[currentShift]?.count || 0));
    const freeAfter = Math.max(0, Number(pattern[currentShift]?.free_after || 0));

    let workAssigned = 0;
    while (workAssigned < count && currentDate.getFullYear() === year) {
      if (isWorkEligibleDay(currentDate, samstagArbeit)) {
        plan[getDateKey(currentDate)] = currentShift;
        workAssigned++;
      } else {
        plan[getDateKey(currentDate)] = 'FREE';
      }
      currentDate = addDays(currentDate, 1);
    }

    for (let i = 0; i < freeAfter && currentDate.getFullYear() === year; i++) {
      plan[getDateKey(currentDate)] = 'FREE';
      currentDate = addDays(currentDate, 1);
    }

    currentDate = ensureRotationCursorAdvances(cursorBefore, currentDate.getTime(), currentDate);
    shiftIndex++;
  }

  return plan;
}

function resolveClockworkOrderedBlocks(overlayOpts?: DisplayOverlays): OrderedRotationBlock[] | null {
  return parseOrderedRotationBlocks(overlayOpts?.detected_rotation_blocks);
}

function logRotationBlockSource(
  orderedBlocks: OrderedRotationBlock[] | null,
  pattern: RotationPattern,
): void {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return;
  if (orderedBlocks?.length) {
    console.log(
      `Using KI detected_rotation_blocks (${orderedBlocks.length} segments)`,
      orderedBlocks.map((b) => `${b.schicht}${b.arbeitstage}+${b.freitage}`).join(','),
    );
    return;
  }
  console.log(
    'Using DEFAULT_MGB_ROTATION_BLOCKS fallback',
    `N${pattern.N.count}+${pattern.N.free_after}/S${pattern.S.count}+${pattern.S.free_after}/F${pattern.F.count}+${pattern.F.free_after}`,
  );
}

function computeRotationYearPlan(
  pattern: RotationPattern,
  year: number,
  legend?: ShiftLegend | null,
  overlayOpts?: DisplayOverlays,
): Record<string, DayCode> {
  assertValidStartDate(pattern.start_date);
  const mode = normalizeRotationMode(pattern.rotation_mode);
  const samstagArbeit = pattern.samstag_arbeit === true;
  const orderedBlocks = resolveClockworkOrderedBlocks(overlayOpts);
  if (mode === 'calendar') {
    logRotationBlockSource(orderedBlocks, pattern);
  }
  const base =
    mode === 'werktage'
      ? computeRotationYearPlanWerktage(pattern, year, samstagArbeit)
      : computeRotationYearPlanClockwork(pattern, year, orderedBlocks);
  const specialDays = {
    ...specialDaysFromLegendAndAnchor(legend, null, year),
    ...overlayOpts?.specialDays,
  };
  return applyDisplayOverlays(
    base,
    {
      holidays: overlayOpts?.holidays !== false,
      region: overlayOpts?.region,
      countryCode: overlayOpts?.countryCode,
      regionCode: overlayOpts?.regionCode,
      specialDays: Object.keys(specialDays).length > 0 ? specialDays : undefined,
    },
    year,
  );
}

/** API/Tests: sortiertes JSON-Array pro Kalendertag im Jahr. */
export function calculateYearPlanAsJsonArray(
  anchor: YearPlanAnchor,
  legend: ShiftLegend | null | undefined,
  pattern: RotationBlockOverride | RotationPattern | null | undefined,
  year: number,
): YearPlanJsonRow[] {
  const plan = calculateYearPlan(anchor, year, legend, pattern ?? null);
  return Object.keys(plan)
    .sort()
    .map((datum) => ({
      datum,
      schicht: dayCodeToJsonSchicht(plan[datum]),
    }));
}

function firstWeekdayOfMonth(y: number, mo: number): number {
  for (let d = 1; d <= 7; d++) {
    const wd = new Date(y, mo - 1, d).getDay();
    if (wd >= 1 && wd <= 5) return d;
  }
  return 1;
}

/** Erster Montag im Monat (ab Tag 1). */
function firstMondayOfMonth(y: number, mo: number): Date {
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(y, mo - 1, d);
    if (dt.getMonth() !== mo - 1) break;
    if (dt.getDay() === 1) return dt;
  }
  return new Date(y, mo - 1, 1);
}

/** DD.MM. für Hinweistexte (z. B. erster Montag im Januar). */
export function formatGermanDayMonth(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.`;
}

/**
 * Januar-Anker vor dem ersten Montag (z. B. KI liefert 03.01., Block oft ab Mo 05.01.).
 * Kein festes Ankerdatum im Code — nur Heuristik für Review-Modal.
 */
export function isJanuaryAnchorBeforeFirstMonday(startDateIso: string, year: number): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startDateIso).trim());
  if (!m) return false;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  if (y !== year || mo !== 1) return false;
  const anchor = parseLocalIsoDate(startDateIso);
  const firstMon = firstMondayOfMonth(y, 1);
  return anchor < firstMon;
}

/** Kurzer Hinweis für Review-Modal wenn Januar-Anker zu früh wirkt. */
export function januaryAnchorBeforeMondayHint(year: number): string {
  const firstMon = firstMondayOfMonth(year, 1);
  return `Erster Block oft ab Mo ${formatGermanDayMonth(firstMon)} — bitte prüfen`;
}

/** Prüft, ob Anker-Datum/erste Schicht plausibel zum Foto passen (ohne feste Monatsnamen im Code). */
export function isSuspiciousAnchorStart(
  startDateIso: string,
  year: number,
  startShift?: string,
): boolean {
  if (isJanuaryAnchorBeforeFirstMonday(startDateIso, year)) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startDateIso).trim());
  if (!m) return false;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  if (y !== year) return false;
  const shift = String(startShift ?? '')
    .trim()
    .toUpperCase();
  if (day === 1) return true;
  if (day <= 2 && shift === 'F') return true;
  if (shift === 'F' && day === firstWeekdayOfMonth(y, mo)) return true;
  return false;
}

/** Monatsnamen (detect: sichtbare_monate) → 1–12; leer = alle Monate des Jahres. */
export function resolveVisibleMonthNumbers(monthNames: string[]): Set<number> {
  const de: Record<string, number> = {
    januar: 1,
    februar: 2,
    maerz: 3,
    märz: 3,
    april: 4,
    mai: 5,
    juni: 6,
    juli: 7,
    august: 8,
    september: 9,
    oktober: 10,
    november: 11,
    dezember: 12,
  };
  const out = new Set<number>();
  for (const raw of monthNames) {
    const n = de[String(raw || '').trim().toLowerCase()];
    if (n) out.add(n);
  }
  return out;
}

/**
 * Hybrid-Import: Jahresplan berechnen, aber nur sichtbare Monate in @shift_plan schreiben.
 * Andere Monate desselben Jahres werden entfernt (kein „volles Jahr“ bei Jan-Foto).
 */
export function mergeHybridPlanForVisibleMonths(
  existing: Record<string, string>,
  computed: Record<string, string>,
  year: number,
  visibleMonthNames: string[],
): Record<string, string> {
  const visible = resolveVisibleMonthNumbers(visibleMonthNames);
  const merged = { ...existing };
  if (visible.size === 0) {
    Object.keys(merged).forEach((k) => {
      if (k.startsWith(`${year}-`)) delete merged[k];
    });
    return { ...merged, ...computed };
  }
  Object.keys(merged).forEach((k) => {
    if (!k.startsWith(`${year}-`)) return;
    const mo = parseInt(k.slice(5, 7), 10);
    if (!visible.has(mo)) delete merged[k];
  });
  Object.entries(computed).forEach(([k, v]) => {
    if (!k.startsWith(`${year}-`)) return;
    const mo = parseInt(k.slice(5, 7), 10);
    if (visible.has(mo)) merged[k] = v;
  });
  return merged;
}

export function mergeSondereintraege(
  grundplan: Record<string, DayCode>,
  sonder: Sondereintrag[],
): Record<string, DayCode> {
  const merged: Record<string, DayCode> = { ...grundplan };

  sonder.forEach((s) => {
    merged[s.datum] = s.typ;
    if (s.typ === 'AZV') {
      merged[s.datum] = 'AZV';
    }
  });

  return merged;
}
