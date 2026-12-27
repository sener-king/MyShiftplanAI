import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseOrderedRotationBlocks } from './shiftCalculator';

export const STORAGE_SHIFT_PLAN_LEGEND = '@shift_plan_legend';

export type DetectedRotationBlockLegend = {
  schicht: string;
  arbeitstage: number;
  freitage: number;
};

export type ShiftPlanLegend = {
  unternehmen_kontext?: string;
  schicht_mapping: Record<string, string>;
  sonderzeichen_mapping: Record<string, string>;
  hintergrund_mapping: Record<string, string>;
  visuelle_regeln?: string[];
  legend_erkannt?: boolean;
  detected_rotation_blocks?: DetectedRotationBlockLegend[];
};

/** Alias für generische Jahresplan-Berechnung / API. */
export type ShiftLegend = ShiftPlanLegend;

/** MGB-typische Standard-Legende, wenn KI-Scan unvollständig ist. */
export const DEFAULT_MGB_LEGEND: ShiftPlanLegend = {
  unternehmen_kontext: 'MGB / Gruppen-Schichtplan',
  schicht_mapping: {
    F: 'Frühschicht',
    S: 'Spätschicht',
    N: 'Nachtschicht',
    T: 'Tagschicht',
  },
  sonderzeichen_mapping: {
    '*': 'Gesetzlicher Feiertag',
    '★F': 'Feiertag Stern-F — IMMER arbeitsfrei',
    '0': 'Freischicht für regelmäßige Nachtarbeit',
    '>': 'Freischicht gemäß MTV (nur Jahresende, z. B. 31.12.)',
    '*F': 'Feiertag Frühschicht — IMMER arbeitsfrei',
    G: 'AZV / Gleitzeit',
  },
  hintergrund_mapping: {
    dunkelgrau_schwarz: 'Arbeitsfreie Werktage (Freischicht)',
    weiss_wochenende: 'Sonntagsruhe / Frei',
  },
  visuelle_regeln: [
    'dunkelgrau_schwarz ohne Buchstabe = Frei',
    'weiss am Wochenende = Frei',
  ],
};

function sanitizeMap(
  raw: unknown,
  maxEntries = 16,
  maxKeyLen = 12,
  maxValLen = 48,
): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= maxEntries) break;
    const key = String(k ?? '')
      .trim()
      .slice(0, maxKeyLen);
    if (!key) continue;
    const val = String(v ?? '')
      .trim()
      .replace(/[\r\n\t"]/g, ' ')
      .replace(/\s+/g, ' ')
      .slice(0, maxValLen);
    if (!val) continue;
    out[key] = val;
  }
  return out;
}

function sanitizeVisuelleRegeln(raw: unknown, maxItems = 8, maxLen = 80): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    const s = String(item ?? '')
      .trim()
      .replace(/[\r\n\t"]/g, ' ')
      .replace(/\s+/g, ' ')
      .slice(0, maxLen);
    if (s) out.push(s);
  }
  return out;
}

function sanitizeDetectedRotationBlocks(raw: unknown): DetectedRotationBlockLegend[] | undefined {
  const ordered = parseOrderedRotationBlocks(raw);
  if (!ordered?.length) return undefined;
  return ordered.map((b) => ({
    schicht: b.schicht,
    arbeitstage: b.arbeitstage,
    freitage: b.freitage,
  }));
}

/** Teil-Legende mit MGB-Defaults zusammenführen. */
export function mergeLegendWithDefaults(partial?: Partial<ShiftPlanLegend> | null): ShiftPlanLegend {
  const p = partial && typeof partial === 'object' ? partial : {};
  const vr = sanitizeVisuelleRegeln(p.visuelle_regeln);
  const detected_rotation_blocks = sanitizeDetectedRotationBlocks(p.detected_rotation_blocks);
  const out: ShiftPlanLegend = {
    unternehmen_kontext:
      String(p.unternehmen_kontext ?? '').trim() || DEFAULT_MGB_LEGEND.unternehmen_kontext,
    schicht_mapping: {
      ...DEFAULT_MGB_LEGEND.schicht_mapping,
      ...sanitizeMap(p.schicht_mapping, 16, 8, 48),
    },
    sonderzeichen_mapping: {
      ...DEFAULT_MGB_LEGEND.sonderzeichen_mapping,
      ...sanitizeMap(p.sonderzeichen_mapping, 16, 8, 48),
    },
    hintergrund_mapping: {
      ...DEFAULT_MGB_LEGEND.hintergrund_mapping,
      ...sanitizeMap(p.hintergrund_mapping, 12, 24, 48),
    },
    visuelle_regeln: vr.length > 0 ? vr : [...(DEFAULT_MGB_LEGEND.visuelle_regeln ?? [])],
    legend_erkannt: !!p.legend_erkannt,
  };
  if (detected_rotation_blocks) out.detected_rotation_blocks = detected_rotation_blocks;
  return out;
}

export async function saveShiftPlanLegend(legend: ShiftPlanLegend): Promise<void> {
  await AsyncStorage.setItem(STORAGE_SHIFT_PLAN_LEGEND, JSON.stringify(mergeLegendWithDefaults(legend)));
}

export async function loadShiftPlanLegend(): Promise<ShiftPlanLegend> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_SHIFT_PLAN_LEGEND);
    if (!raw) return mergeLegendWithDefaults(null);
    return mergeLegendWithDefaults(JSON.parse(raw) as Partial<ShiftPlanLegend>);
  } catch {
    return mergeLegendWithDefaults(null);
  }
}

function meaningImpliesShift(meaning: string, targets: string[]): boolean {
  const m = meaning.toLowerCase();
  return targets.some((t) => m.includes(t));
}

function meaningImpliesFree(meaning: string): boolean {
  const m = meaning.toLowerCase();
  return (
    m.includes('frei') ||
    m.includes('arbeitsfrei') ||
    m.includes('wochenende') ||
    m.includes('sonntagsruhe') ||
    m.includes('freischicht')
  );
}

/** Sonderzeichen 0, >, < usw. → arbeitsfrei laut Legende? */
export function symbolImpliesFree(symbol: string, legend?: ShiftLegend | null): boolean {
  const tok = String(symbol ?? '').trim();
  if (!tok) return false;
  const lg = mergeLegendWithDefaults(legend ?? undefined);
  const meaning = lg.sonderzeichen_mapping[tok] ?? lg.sonderzeichen_mapping[tok.toUpperCase()];
  if (meaning) return meaningImpliesFree(meaning);
  return ['0', '>', '<'].includes(tok);
}

/**
 * Legende: Hintergrund-Schlüssel (z. B. dunkelgrau_schwarz) → arbeitsfrei?
 * OCR dunkle Zellen werden in der Extract-Phase damit als FREE gespeichert;
 * Rotation-FREE in calculateYearPlan nutzt denselben Speicher-Key FREE.
 */
export function backgroundKeyImpliesFree(bgKey: string, legend?: ShiftLegend | null): boolean {
  const lg = mergeLegendWithDefaults(legend ?? undefined);
  const meaning = lg.hintergrund_mapping[String(bgKey ?? '').trim()];
  if (!meaning) return false;
  return meaningImpliesFree(meaning);
}

/** Beliebiger Hintergrund-Hinweistext (OCR) → FREE laut Legende? */
export function backgroundHintImpliesFree(hint: string, legend?: ShiftLegend | null): boolean {
  const bg = String(hint ?? '').trim().toLowerCase();
  if (!bg) return false;
  const lg = mergeLegendWithDefaults(legend ?? undefined);
  for (const [bgKey, meaning] of Object.entries(lg.hintergrund_mapping)) {
    const keyNorm = bgKey.toLowerCase().replace(/_/g, '');
    if (!bg.includes(keyNorm) && !bg.includes(bgKey.toLowerCase())) continue;
    if (meaningImpliesFree(meaning)) return true;
  }
  return false;
}

/**
 * Zell-Kürzel + optionaler Hintergrund-Hinweis → App-Speicher-Key (F, S, N, FREE, HOLIDAY, …).
 * Nutzt schicht_mapping / sonderzeichen_mapping / hintergrund_mapping der Legende.
 */
export function getShiftKeyFromCell(
  letter: string,
  backgroundHint?: string,
  legend?: ShiftPlanLegend | null,
): string {
  const lg = mergeLegendWithDefaults(legend ?? undefined);
  const bg = String(backgroundHint ?? '')
    .trim()
    .toLowerCase();
  if (bg) {
    for (const [bgKey, meaning] of Object.entries(lg.hintergrund_mapping)) {
      if (!bg.includes(bgKey.toLowerCase().replace(/_/g, '')) && !bg.includes(bgKey.toLowerCase())) continue;
      const ml = meaning.toLowerCase();
      if (ml.includes('feiertag')) return 'HOLIDAY';
      if (ml.includes('frei') || ml.includes('arbeitsfrei')) return 'FREE';
    }
  }

  const tok = String(letter ?? '').trim();
  if (!tok) return 'FREE';
  const u = tok.toUpperCase();

  if (u === 'FREI' || u === 'FREE' || u === '-') return 'FREE';
  if (u === 'FT' || u === 'FEIERTAG' || u === '*' || u === '★F' || u === '*F' || u === 'F*') return 'HOLIDAY';
  if (u.includes('★') && u.includes('F')) return 'HOLIDAY';

  const sonder = lg.sonderzeichen_mapping[tok] ?? lg.sonderzeichen_mapping[u];
  if (sonder) {
    if (symbolImpliesFree(tok, legend)) return 'FREE';
    const sl = sonder.toLowerCase();
    if (sl.includes('feiertag') || sl.includes('stern')) return 'HOLIDAY';
    if (sl.includes('azv') || sl.includes('gleit')) return 'AZV';
    if (sl.includes('urlaub')) return 'VACATION';
  }

  const meaning = lg.schicht_mapping[tok] ?? lg.schicht_mapping[u] ?? '';
  if (meaning) {
    if (meaningImpliesShift(meaning, ['früh', 'frueh', 'morgen'])) return 'F';
    if (meaningImpliesShift(meaning, ['spät', 'spaet', 'abend'])) return 'S';
    if (meaningImpliesShift(meaning, ['nacht'])) return 'N';
    if (meaningImpliesShift(meaning, ['tag', 'tagschicht'])) return 'F';
  }

  if (u === 'F' || u === 'S' || u === 'N') return u;
  if (u === 'T') return 'F';
  return u;
}

/** Kurze UI-Zusammenfassung (Beta-Hinweis). */
export function formatLegendSummary(legend: ShiftPlanLegend): string {
  const lg = mergeLegendWithDefaults(legend);
  const parts: string[] = [];
  for (const [k, v] of Object.entries(lg.schicht_mapping).slice(0, 8)) {
    parts.push(`${k}=${v}`);
  }
  const sonder = Object.entries(lg.sonderzeichen_mapping)
    .slice(0, 4)
    .map(([k, v]) => `${k}=${v}`);
  if (sonder.length) parts.push(...sonder);
  return parts.join(', ');
}
