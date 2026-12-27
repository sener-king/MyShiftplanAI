import { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ScrollView,
  ActivityIndicator,
  Alert,
  Pressable,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { palette } from '../lib/designTokens';
import { STORAGE_SHIFT_PLAN_LAST_UPDATED } from '../lib/shiftPlanStorage';
import {
  getShiftKeyFromCell,
  mergeLegendWithDefaults,
  type ShiftPlanLegend,
} from '../lib/shiftPlanLegend';
import { API_ENDPOINTS, checkServerHealth } from '../lib/apiConfig';
import {
  mapPersonalPlanCodeToStorage,
  MAX_PERSONAL_PLAN_CELLS,
  countPersonalPlanMonthCells,
  validatePersonalPlanExtract,
  PERSONAL_PLAN_REJECT_HINT,
} from '../lib/mapPersonalPlanCodeToStorage';
import {
  buildRotationFromAnchor,
  calculateYearPlan,
  collectRawDetectedRotationBlocks,
  dayCodePlanToStorage,
  DEFAULT_MGB_ROTATION_BLOCKS,
  getOrderedKiBlocks,
  hasDetectedRotationBlocks,
  hasValidDetectedRotationBlocks,
  resolveHybridAnchor,
  rotationBlocksFromDetected,
  specialDaysFromLegendAndAnchor,
  type AnchorScanResult,
  type OrderedRotationBlock,
  type RotationMode,
  type RotationBlockOverride,
  type RotationPattern,
  type ShiftCode,
} from '../lib/shiftCalculator';
import {
  parseHolidayRegionJson,
  saveHolidayRegion,
  STORAGE_HOLIDAY_REGION,
  type HolidayRegionConfig as StoredHolidayRegion,
} from '../lib/holidayRegion';
import {
  buildImportHint,
  detectDeviceLocale,
  detectHolidayRegionFromDevice,
  formatChooseGroupSub,
  getImportModalStrings,
  type ImportModalLang,
} from '../lib/importModalI18n';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { useRouter } from 'expo-router';

/** Schichtplan-Import: Legende + Anker + Rotation — keine festen Kalenderdaten im Code. */

const PERSONAL_PLAN_HINT =
  'Persönlicher Jahresplan (Gemini 1.5 Flash): schnell & günstig, aber nicht zu 100 % genau — bitte Stichprobe im Kalender prüfen.';

const STORAGE_ONBOARDING_IMPORT_DONE = '@onboarding_import_done';

type HolidayChip = { datum: string; symbol: string; label: string };

type ChronSegmentDraft = {
  id: string;
  schicht: ShiftCode | 'Frei';
  tage: string;
  isFree: boolean;
};

function formatIsoDateDe(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

function extractHolidayChips(anchor: AnchorScanResult): HolidayChip[] {
  const chips: HolidayChip[] = [];
  const seen = new Set<string>();
  const feiertage = anchor.feiertage_erkannt;
  if (Array.isArray(feiertage)) {
    for (const f of feiertage) {
      const datum = String(f?.datum ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || seen.has(datum)) continue;
      seen.add(datum);
      chips.push({
        datum,
        symbol: String(f.symbol ?? '★F'),
        label: String(f.typ ?? 'Feiertag'),
      });
    }
  }
  const overlay = anchor.overlay_days;
  if (Array.isArray(overlay)) {
    for (const o of overlay) {
      const datum = String(o?.datum ?? '').trim();
      const code = String(o?.code ?? '').toUpperCase();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || seen.has(datum)) continue;
      if (code === 'HOLIDAY' || code === 'FT') {
        seen.add(datum);
        chips.push({ datum, symbol: '★F', label: 'Feiertag' });
      }
    }
  }
  chips.sort((a, b) => a.datum.localeCompare(b.datum));
  return chips;
}

function chronSegmentsFromBlocks(blocks: OrderedRotationBlock[] | null): ChronSegmentDraft[] {
  if (!blocks?.length) return [];
  let i = 0;
  const segs: ChronSegmentDraft[] = [];
  for (const b of blocks) {
    if (b.arbeitstage > 0) {
      segs.push({
        id: `w-${i++}`,
        schicht: b.schicht,
        tage: String(b.arbeitstage),
        isFree: false,
      });
    }
    if (b.freitage > 0) {
      segs.push({
        id: `f-${i++}`,
        schicht: 'Frei',
        tage: String(b.freitage),
        isFree: true,
      });
    }
  }
  return segs;
}

function chronSegmentsToRawBlocks(
  segs: ChronSegmentDraft[],
): { schicht: string; tage: number }[] {
  const raw: { schicht: string; tage: number }[] = [];
  for (const s of segs) {
    const tage = Math.max(0, Number.parseInt(s.tage, 10) || 0);
    if (tage <= 0) continue;
    raw.push({ schicht: s.isFree ? 'Frei' : s.schicht.toUpperCase(), tage });
  }
  return raw;
}

function buildReviewAnchorFromEdits(
  base: AnchorScanResult,
  opts: {
    startDatum: string;
    initialShift: ShiftCode;
    segmentDrafts: ChronSegmentDraft[];
    hasKiBlocks: boolean;
  },
): AnchorScanResult {
  const out: AnchorScanResult = {
    ...base,
    start_datum: opts.startDatum,
    erster_schicht_typ: opts.initialShift,
  };
  if (opts.hasKiBlocks && opts.segmentDrafts.length > 0) {
    const raw = chronSegmentsToRawBlocks(opts.segmentDrafts);
    if (raw.length > 0) {
      out.detected_rotation_blocks = raw as unknown as AnchorScanResult['detected_rotation_blocks'];
    }
  }
  return out;
}

function showPlanAcceptedAlert(extraLine?: string) {
  const body =
    '• Nicht zu 100 % genau — bitte Stichprobe im Kalender prüfen\n' +
    '• Einzelne Tage unter Bearbeiten anpassen\n' +
    '• Urlaub separat unter Urlaub erfassen' +
    (extraLine ? `\n\n${extraLine}` : '');
  Alert.alert('Schichtplan übernommen', body, [{ text: 'Zum Kalender', style: 'default' }]);
}

function filePickedTitle(asset: PickedAsset): string {
  return isPdfAsset(asset) ? 'PDF hochgeladen' : 'Foto hochgeladen';
}

function filePickedMessage(asset: PickedAsset): string {
  const name = String(asset.name || '').trim();
  return name ? name : filePickedTitle(asset);
}

function showFilePickedAlert(asset: PickedAsset) {
  setTimeout(() => {
    Alert.alert(filePickedTitle(asset), filePickedMessage(asset), [{ text: 'OK', style: 'default' }]);
  }, 80);
}

/** Gleicher Default wie Server HTTP_TIMEOUT_MS (3 Min.), sonst bricht fetch mit AbortError ab. */
const SCHICHTPLAN_FETCH_TIMEOUT_MS = 180000;

const MONTH_NAME_TO_INDEX: Record<string, number> = {
  januar: 0,
  februar: 1,
  maerz: 2,
  märz: 2,
  april: 3,
  mai: 4,
  juni: 5,
  juli: 6,
  august: 7,
  september: 8,
  oktober: 9,
  november: 10,
  dezember: 11,
};

/** 1–12 für Date(); mit Klein-/Großschreibung und Umlaut-Varianten. */
const MONATE_NUMMER: Record<string, number> = (function () {
  const base: Record<string, number> = {
    Januar: 1,
    Februar: 2,
    März: 3,
    Maerz: 3,
    April: 4,
    Mai: 5,
    Juni: 6,
    Juli: 7,
    August: 8,
    September: 9,
    Oktober: 10,
    November: 11,
    Dezember: 12,
  };
  const out: Record<string, number> = { ...base };
  Object.keys(base).forEach(function (k) {
    out[k.toLowerCase()] = base[k];
    out[k.toUpperCase()] = base[k];
  });
  return out;
})();

function isDayKeyedRecord(obj: unknown): boolean {
  if (!obj || typeof obj !== 'object') return false;
  const keys = Object.keys(obj as Record<string, unknown>);
  if (keys.length === 0) return false;
  return keys.every(function (k) {
    return /^\d{1,2}$/.test(k);
  });
}

/** Entfernt angehängtes Schichtkürzel am Zeilenkopf („3R6C 02 F“ → „3R6C 02“). */
function sanitizeGroupName(name: string): string {
  let s = String(name || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!s) return s;
  let prev: string;
  do {
    prev = s;
    s = s.replace(/\s+([FSNT])$/i, '').trim();
  } while (s !== prev && s.length > 0);
  return s;
}

function normalizeGroupLabel(s: string): string {
  return sanitizeGroupName(s).toUpperCase();
}

function compactGroupKey(s: string): string {
  return String(s || '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

/**
 * Ordnet die KI-„markierte_gruppe“ einer erkannten Listen-Bezeichnung zu (für jeden Plantyp).
 */
function resolveMarkierteGruppeForImport(detectResult: any, groups: string[]): string | null {
  const raw = detectResult?.markierte_gruppe;
  if (raw == null) return null;
  const wantTrim = sanitizeGroupName(String(raw));
  if (!wantTrim || /^null$/i.test(wantTrim)) return null;
  const wantNorm = normalizeGroupLabel(wantTrim);
  const wantCompact = compactGroupKey(wantTrim);
  for (const g of groups) {
    const t = String(g).trim();
    if (!t) continue;
    if (normalizeGroupLabel(t) === wantNorm) return t;
    if (compactGroupKey(t) === wantCompact) return t;
  }
  return null;
}

function resultGruppeRaw(result: any): string {
  const v =
    result?.gruppe ??
    result?.Gruppe ??
    result?.group ??
    result?.markierte_gruppe ??
    result?.markierteGruppe;
  return v != null ? String(v).trim() : '';
}

const MAX_GROUP_YEAR_WORK_SHIFTS = 300;
const MAX_GROUP_MONTH_WORK_SHIFTS = 28;
const HALLUCINATION_MONTH_WORK_MAX = 25;
const FULL_YEAR_FILL_WORK_MIN = 340;
const FULL_MONTH_FILL_WORK_MIN = 29;
const CONSECUTIVE_FILL_MIN_DAYS = 28;
const DENSITY_FAIL_MIN_WORK_SHIFTS = 250;
const DENSITY_FAIL_MIN_RATIO = 0.92;
const WEEKEND_BLOCK_MIN_WORK_SHIFTS = 280;
const WEEKEND_BLOCK_MIN_RATIO = 0.35;

function isWorkShiftKey(key: string): boolean {
  return key === 'F' || key === 'S' || key === 'N';
}

function countPlanBreakdown(plan: Record<string, string>) {
  const breakdown: Record<string, number> = { F: 0, S: 0, N: 0, other: 0 };
  for (const v of Object.values(plan)) {
    if (v === 'F') breakdown.F++;
    else if (v === 'S') breakdown.S++;
    else if (v === 'N') breakdown.N++;
    else breakdown.other++;
  }
  const work = breakdown.F + breakdown.S + breakdown.N;
  return { total: Object.keys(plan).length, work, breakdown };
}

function isGeminiQuotaMessage(raw: string): boolean {
  const u = raw.toUpperCase();
  return (
    u.includes('429') ||
    u.includes('QUOTA') ||
    u.includes('KONTINGENT') ||
    u.includes('TOO MANY REQUESTS') ||
    u.includes('EXCEEDED YOUR CURRENT QUOTA')
  );
}

function isWeekendPlanKey(key: string): boolean {
  const d = new Date(`${key}T12:00:00`);
  if (Number.isNaN(d.getTime())) return false;
  const w = d.getDay();
  return w === 0 || w === 6;
}

function hasConsecutiveCalendarFill(workDays: number[]): boolean {
  if (workDays.length < CONSECUTIVE_FILL_MIN_DAYS) return false;
  const sorted = [...workDays].sort((a, b) => a - b);
  if (sorted[0] !== 1) return false;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1] + 1) run++;
    else if (sorted[i] > sorted[i - 1] + 1) break;
  }
  return run >= CONSECUTIVE_FILL_MIN_DAYS;
}

function assertReasonableImportedPlan(plan: Record<string, string>, jahr: number) {
  const { work, total } = countPlanBreakdown(plan);
  if (work >= FULL_YEAR_FILL_WORK_MIN) {
    throw new Error('KI hat alle Tage befüllt — nur sichtbare Kürzel');
  }
  if (work > MAX_GROUP_YEAR_WORK_SHIFTS) {
    throw new Error('UNREALISTIC_PLAN');
  }
  const perMonth: Record<number, number> = {};
  const perMonthDays: Record<number, number[]> = {};
  let workWeekend = 0;
  for (const key of Object.keys(plan)) {
    if (!isWorkShiftKey(plan[key])) continue;
    if (isWeekendPlanKey(key)) workWeekend++;
    const y = parseInt(key.slice(0, 4), 10);
    const mo = parseInt(key.slice(5, 7), 10);
    const d = parseInt(key.slice(8, 10), 10);
    if (y !== jahr || mo < 1 || mo > 12) continue;
    perMonth[mo] = (perMonth[mo] || 0) + 1;
    if (!perMonthDays[mo]) perMonthDays[mo] = [];
    if (Number.isFinite(d)) perMonthDays[mo].push(d);
  }
  for (const [, n] of Object.entries(perMonth)) {
    if (n >= FULL_MONTH_FILL_WORK_MIN) {
      throw new Error('KI hat alle Tage befüllt — nur sichtbare Kürzel');
    }
    if (n > MAX_GROUP_MONTH_WORK_SHIFTS) {
      throw new Error('UNREALISTIC_PLAN');
    }
  }
  for (const [moStr, days] of Object.entries(perMonthDays)) {
    const n = perMonth[parseInt(moStr, 10)] || 0;
    if (n > HALLUCINATION_MONTH_WORK_MAX || hasConsecutiveCalendarFill(days)) {
      throw new Error('UNREALISTIC_PLAN');
    }
  }
  if (
    total > 0 &&
    work > DENSITY_FAIL_MIN_WORK_SHIFTS &&
    work / total > DENSITY_FAIL_MIN_RATIO
  ) {
    throw new Error('UNREALISTIC_PLAN');
  }
  if (
    work > WEEKEND_BLOCK_MIN_WORK_SHIFTS &&
    work > 0 &&
    workWeekend / work > WEEKEND_BLOCK_MIN_RATIO
  ) {
    throw new Error('UNREALISTIC_PLAN');
  }
}

/**
 * Wandelt Sonnet-/Server-JSON (monate → Tage → Schicht) in @shift_plan-Keys um.
 * Unterstützt flache Monate (Tag→Schicht) und gruppierte Monate (Gruppe→Tag→Schicht).
 */
function buildPlanFromGroupResult(
  result: any,
  gruppe: string,
  jahr: number,
  legend?: ShiftPlanLegend | null,
): Record<string, string> {
  const plan: Record<string, string> = {};
  const parsedYear = Number.parseInt(String(result?.jahr ?? ''), 10);
  const planYear = Number.isFinite(parsedYear) ? parsedYear : jahr;
  const selectedGroup = sanitizeGroupName(gruppe);

  const monate = result?.monate && typeof result.monate === 'object' ? result.monate : {};

  Object.entries(monate).forEach(function ([monatNameRaw, tageRaw]) {
    const monatNr = MONATE_NUMMER[String(monatNameRaw).trim()];
    if (!monatNr) return;

    let tage: Record<string, unknown> | null = null;
    if (tageRaw && typeof tageRaw === 'object') {
      if (isDayKeyedRecord(tageRaw)) {
        const apiGroup = sanitizeGroupName(resultGruppeRaw(result));
        const mark =
          result?.markierte_gruppe != null
            ? sanitizeGroupName(String(result.markierte_gruppe))
            : '';
        const flatOk =
          (!!apiGroup && normalizeGroupLabel(apiGroup) === normalizeGroupLabel(selectedGroup)) ||
          (!!mark && normalizeGroupLabel(selectedGroup) === normalizeGroupLabel(mark));
        if (flatOk) {
          tage = tageRaw as Record<string, unknown>;
        }
      } else {
        const norm = (s: string) => sanitizeGroupName(s).toLowerCase();
        const nestedEntry = Object.entries(tageRaw as Record<string, unknown>).find(
          ([k]) => norm(k) === norm(selectedGroup)
        );
        const nested = nestedEntry?.[1];
        if (nested && typeof nested === 'object' && isDayKeyedRecord(nested)) {
          tage = nested as Record<string, unknown>;
        }
      }
    }
    if (!tage) return;

    Object.entries(tage).forEach(function ([tag, schichtRaw]) {
      const tagNr = parseInt(String(tag), 10);
      if (isNaN(tagNr)) return;

      const datum = new Date(planYear, monatNr - 1, tagNr);
      if (
        datum.getFullYear() !== planYear ||
        datum.getMonth() !== monatNr - 1 ||
        datum.getDate() !== tagNr
      ) {
        return;
      }
      const key =
        datum.getFullYear() +
        '-' +
        String(datum.getMonth() + 1).padStart(2, '0') +
        '-' +
        String(datum.getDate()).padStart(2, '0');

      const schicht = String(schichtRaw ?? '').trim();
      const sl = schicht.toLowerCase();
      const u = schicht.toUpperCase();
      const SHIFT_MAP: Record<string, string> = {
        F: 'F',
        S: 'S',
        N: 'N',
        f: 'F',
        s: 'S',
        n: 'N',
        Früh: 'F',
        Frühschicht: 'F',
        früh: 'F',
        Spät: 'S',
        Spätschicht: 'S',
        spät: 'S',
        Nacht: 'N',
        Nachtschicht: 'N',
        nacht: 'N',
        FREI: 'FREE',
        FREE: 'FREE',
        frei: 'FREE',
        G: 'AZV',
        AZV: 'AZV',
        '*': 'HOLIDAY',
        '*F': 'HOLIDAY',
        'F*': 'HOLIDAY',
        FT: 'HOLIDAY',
        FEIERTAG: 'HOLIDAY',
        '>': 'MTV',
        MTV: 'MTV',
        '0': 'FN',
        FN: 'FN',
        T: 'TAG',
        TU: 'TU',
        WE: 'WE',
        WOCHENENDE: 'WE',
        A: 'AZV',
        V: 'VACATION',
        K: 'K',
        '-': 'FREE',
      };
      let mapped = SHIFT_MAP[schicht] || SHIFT_MAP[sl] || SHIFT_MAP[u];
      if (!mapped && legend) {
        mapped = getShiftKeyFromCell(schicht, undefined, legend);
      }
      if (!mapped) mapped = schicht;

      if (mapped) {
        plan[key] = mapped;
      }
    });
  });

  const stats = countPlanBreakdown(plan);
  console.log(
    'IMPORT buildPlanFromGroupResult:',
    stats.total,
    'entries | F/S/N:',
    stats.work,
    stats.breakdown
  );
  return plan;
}

function pad(n: number): string {
  return n < 10 ? '0' + n : '' + n;
}

function monthIndicesFromSichtbareMonate(sichtbareMonate: string[]): Set<number> {
  const out = new Set<number>();
  for (const raw of sichtbareMonate) {
    const idx = MONTH_NAME_TO_INDEX[String(raw || '').trim().toLowerCase()];
    if (typeof idx === 'number') out.add(idx);
  }
  return out;
}

/** Nur Keys in sichtbaren Monaten (Hybrid: nur Januar befüllen wenn nur Januar im Foto). */
function filterPlanToVisibleMonths(
  plan: Record<string, string>,
  jahr: number,
  sichtbareMonate: string[],
): Record<string, string> {
  const allowed = monthIndicesFromSichtbareMonate(sichtbareMonate);
  if (allowed.size === 0) return plan;
  const out: Record<string, string> = {};
  const prefix = `${jahr}-`;
  for (const [key, val] of Object.entries(plan)) {
    if (!key.startsWith(prefix)) continue;
    const mi = parseInt(key.slice(5, 7), 10) - 1;
    if (allowed.has(mi)) out[key] = val;
  }
  return out;
}

/** Entfernt alle Tage des Jahres außerhalb sichtbarer Monate, dann merge mit neuem Plan. */
function mergePlanScopedToVisibleMonths(
  basePlan: Record<string, string>,
  newPlan: Record<string, string>,
  jahr: number,
  sichtbareMonate: string[],
): Record<string, string> {
  const allowed = monthIndicesFromSichtbareMonate(sichtbareMonate);
  if (allowed.size === 0) return { ...basePlan, ...newPlan };
  const prefix = `${jahr}-`;
  const merged: Record<string, string> = {};
  for (const [key, val] of Object.entries(basePlan)) {
    if (!key.startsWith(prefix)) {
      merged[key] = val;
      continue;
    }
    const mi = parseInt(key.slice(5, 7), 10) - 1;
    if (allowed.has(mi)) merged[key] = val;
  }
  return { ...merged, ...newPlan };
}

type PersonalVacationBlock = { startDate: string; endDate: string; title?: string };

type PickedAsset = { uri: string; name: string; mimeType: string; base64?: string };

function isPdfAsset(asset: { mimeType?: string; name?: string }): boolean {
  const mime = String(asset.mimeType || '').toLowerCase();
  const name = String(asset.name || '').toLowerCase();
  return mime.includes('pdf') || name.endsWith('.pdf');
}

function pickerAssetsFromResult(res: unknown): PickedAsset[] {
  if (!res || typeof res !== 'object') return [];
  const raw = res as {
    canceled?: boolean;
    type?: string;
    assets?: { uri?: string; name?: string; mimeType?: string; base64?: string }[] | null;
    uri?: string;
    name?: string;
    mimeType?: string;
    base64?: string;
  };
  if (raw.canceled === true || raw.type === 'cancel') return [];
  if (Array.isArray(raw.assets) && raw.assets.length > 0) {
    return raw.assets
      .filter((asset) => !!asset?.uri)
      .map((asset) => ({
        uri: String(asset.uri),
        name: asset.name || 'schichtplan.pdf',
        mimeType: asset.mimeType || 'application/pdf',
        base64: asset.base64,
      }));
  }
  if ((raw.type === 'success' || raw.uri) && raw.uri) {
    return [
      {
        uri: raw.uri,
        name: raw.name || 'schichtplan.pdf',
        mimeType: raw.mimeType || 'application/pdf',
        base64: raw.base64,
      },
    ];
  }
  return [];
}

function cacheExtForAsset(asset: PickedAsset, isPdf: boolean): string {
  if (isPdf) return 'pdf';
  const mime = String(asset.mimeType || '').toLowerCase();
  const name = String(asset.name || '').toLowerCase();
  if (mime.includes('png') || name.endsWith('.png')) return 'png';
  return 'jpg';
}

async function copyUriToCache(uri: string, ext: string): Promise<string> {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) return uri;
  const dest = `${cacheDir}plan-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  await FileSystem.copyAsync({ from: uri, to: dest });
  return dest;
}

async function readUriAsBase64(uri: string): Promise<string> {
  try {
    const fromLegacy = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    if (fromLegacy) return fromLegacy;
  } catch {
    /* fallback: neue File-API, danach fetch */
  }
  try {
    const fromFile = await new File(uri).base64();
    if (fromFile) return fromFile;
  } catch {
    /* fallback: fetch */
  }
  const blob = await fetch(uri).then((r) => r.blob());
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const out = String(reader.result || '');
      const idx = out.indexOf(',');
      resolve(idx >= 0 ? out.slice(idx + 1) : out);
    };
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.readAsDataURL(blob);
  });
}

async function readPlanAssetBase64(asset: PickedAsset): Promise<{ image: string; mime: string }> {
  const rawMime = String(asset.mimeType || 'image/jpeg').toLowerCase();
  const isPdf = isPdfAsset(asset);
  const uploadMime = isPdf
    ? 'application/pdf'
    : rawMime === 'image/png' || rawMime === 'image/jpeg' || rawMime === 'image/jpg'
      ? rawMime === 'image/jpg'
        ? 'image/jpeg'
        : rawMime
      : 'image/jpeg';

  const fromPicker = String(asset.base64 || '').replace(/\s/g, '');
  if (fromPicker) {
    return { image: fromPicker, mime: uploadMime };
  }

  let readableUri = asset.uri;
  const needsCacheCopy =
    !!readableUri &&
    !readableUri.startsWith('file://') &&
    !readableUri.startsWith('data:');
  if (needsCacheCopy) {
    try {
      readableUri = await copyUriToCache(readableUri, cacheExtForAsset(asset, isPdf));
    } catch {
      /* fallback: Original-URI direkt lesen */
    }
  }

  const image = String((await readUriAsBase64(readableUri)) || '').replace(/\s/g, '');
  if (!image) {
    throw new Error(
      isPdf
        ? 'Die PDF-Datei konnte nicht gelesen werden. Bitte die Datei erneut wählen.'
        : 'Das Foto konnte nicht gelesen werden. Bitte Galerie oder Kamera erneut versuchen.',
    );
  }
  return { image, mime: uploadMime };
}

type Props = {
  visible: boolean;
  onClose: () => void;
  onApplied?: () => void;
  year?: number;
  selectedType?: ImportType;
  setSelectedType?: (value: ImportType) => void;
  isAnalyzing?: boolean;
  setIsAnalyzing?: (value: boolean) => void;
  loadingText?: string;
  setLoadingText?: (value: string) => void;
};

type ImportType = 'auto' | 'gruppenplan' | 'persoenlich' | null;
type ImportSource = 'camera' | 'gallery' | 'pdf';
/** Anker hat Vorrang; fehlende KI-Blöcke nur aus Legende übernehmen. */
function mergeAnchorWithLegendBlocks(
  anchor: AnchorScanResult,
  legend: ShiftPlanLegend | null,
): AnchorScanResult {
  const merged: AnchorScanResult = { ...anchor };
  const anchorOrdered = getOrderedKiBlocks(anchor);
  const legendOrdered = getOrderedKiBlocks({
    detected_rotation_blocks: legend?.detected_rotation_blocks,
  });
  if (!anchorOrdered?.length && legendOrdered?.length && legend?.detected_rotation_blocks) {
    merged.detected_rotation_blocks = legend.detected_rotation_blocks;
  }
  return merged;
}

function kiBlocksFallbackFromAnchor(
  anchor: AnchorScanResult,
  legend?: ShiftPlanLegend | null,
): RotationBlockOverride | null {
  const raw = collectRawDetectedRotationBlocks(anchor, legend ?? null);
  return (
    rotationBlocksFromDetected(raw) ??
    (anchor.pattern && Object.keys(anchor.pattern).length > 0 ? anchor.pattern : null)
  );
}

type HybridPatternPreset = 'custom' | 'mgb' | 'weekly522';

type HybridPatternDraft = {
  N: { count: string; free_after: string };
  S: { count: string; free_after: string };
  F: { count: string; free_after: string };
};

function hybridPatternPreset(
  anchor: AnchorScanResult,
  legend?: ShiftPlanLegend | null,
): HybridPatternPreset {
  const raw = collectRawDetectedRotationBlocks(anchor, legend ?? null);
  return hasValidDetectedRotationBlocks(raw) ? 'custom' : 'mgb';
}

function patternDraftToOverride(
  draft: HybridPatternDraft,
  kiFallback?: RotationBlockOverride | null,
  preset: HybridPatternPreset = 'custom',
): RotationBlockOverride {
  const hasKi =
    !!kiFallback &&
    (['N', 'S', 'F'] as const).some(
      (c) =>
        (kiFallback[c]?.count != null && kiFallback[c]!.count! > 0) ||
        kiFallback[c]?.free_after != null,
    );
  if (preset === 'mgb' && !hasKi) {
    return {
      N: { ...DEFAULT_MGB_ROTATION_BLOCKS.N },
      S: { ...DEFAULT_MGB_ROTATION_BLOCKS.S },
      F: { ...DEFAULT_MGB_ROTATION_BLOCKS.F },
    };
  }
  if (hasKi && preset === 'mgb') {
    return {
      N: {
        count: kiFallback!.N?.count ?? DEFAULT_MGB_ROTATION_BLOCKS.N.count,
        free_after: kiFallback!.N?.free_after ?? DEFAULT_MGB_ROTATION_BLOCKS.N.free_after,
      },
      S: {
        count: kiFallback!.S?.count ?? DEFAULT_MGB_ROTATION_BLOCKS.S.count,
        free_after: kiFallback!.S?.free_after ?? DEFAULT_MGB_ROTATION_BLOCKS.S.free_after,
      },
      F: {
        count: kiFallback!.F?.count ?? DEFAULT_MGB_ROTATION_BLOCKS.F.count,
        free_after: kiFallback!.F?.free_after ?? DEFAULT_MGB_ROTATION_BLOCKS.F.free_after,
      },
    };
  }
  const fb = (code: ShiftCode) => ({
    count: hasKi
      ? (kiFallback![code]?.count ?? DEFAULT_MGB_ROTATION_BLOCKS[code].count)
      : DEFAULT_MGB_ROTATION_BLOCKS[code].count,
    free_after: hasKi
      ? (kiFallback![code]?.free_after ?? DEFAULT_MGB_ROTATION_BLOCKS[code].free_after)
      : DEFAULT_MGB_ROTATION_BLOCKS[code].free_after,
  });
  const toNum = (s: string, fallback: number, minPositive = false) => {
    const n = Number.parseInt(s, 10);
    if (!Number.isFinite(n) || n < 0) return fallback;
    if (minPositive && n <= 0) return fallback;
    return n;
  };
  return {
    N: {
      count: toNum(draft.N.count, fb('N').count, true),
      free_after: toNum(draft.N.free_after, fb('N').free_after),
    },
    S: {
      count: toNum(draft.S.count, fb('S').count, true),
      free_after: toNum(draft.S.free_after, fb('S').free_after),
    },
    F: {
      count: toNum(draft.F.count, fb('F').count, true),
      free_after: toNum(draft.F.free_after, fb('F').free_after),
    },
  };
}

type HybridReviewState = {
  anchor: AnchorScanResult;
  legend: ShiftPlanLegend;
  gn: string;
  jahr: number;
  sichtbareMonate: string[];
  holidayChips: HolidayChip[];
  segmentDrafts: ChronSegmentDraft[];
  patternDraft: HybridPatternDraft;
  startDatum: string;
  initialShift: ShiftCode;
  preset: HybridPatternPreset;
  hasKiBlocks: boolean;
};

function patternDraftFromAnchor(
  anchor: AnchorScanResult,
  legend?: ShiftPlanLegend | null,
): HybridPatternDraft {
  const fb = kiBlocksFallbackFromAnchor(anchor, legend ?? null);
  const val = (code: ShiftCode, field: 'count' | 'free_after') =>
    String(fb?.[code]?.[field] ?? DEFAULT_MGB_ROTATION_BLOCKS[code][field]);
  return {
    N: { count: val('N', 'count'), free_after: val('N', 'free_after') },
    S: { count: val('S', 'count'), free_after: val('S', 'free_after') },
    F: { count: val('F', 'count'), free_after: val('F', 'free_after') },
  };
}

function openHybridReviewState(
  anchorIn: AnchorScanResult,
  legend: ShiftPlanLegend,
  gn: string,
  jahr: number,
  sichtbareMonate: string[],
): HybridReviewState {
  const anchor = mergeAnchorWithLegendBlocks(anchorIn, legend);
  const rawDetected = collectRawDetectedRotationBlocks(anchor, legend);
  const orderedKi = rawDetected ? getOrderedKiBlocks({ detected_rotation_blocks: rawDetected }) : null;
  const hasKiBlocks = !!orderedKi?.length;
  return {
    anchor,
    legend,
    gn,
    jahr,
    sichtbareMonate,
    holidayChips: extractHolidayChips(anchor),
    segmentDrafts: chronSegmentsFromBlocks(orderedKi),
    patternDraft: patternDraftFromAnchor(anchor, legend),
    startDatum: anchor.start_datum ?? `${jahr}-01-01`,
    initialShift: (anchor.erster_schicht_typ as ShiftCode) ?? 'N',
    preset: hybridPatternPreset(anchor, legend),
    hasKiBlocks,
  };
}

function isPersonalPlanDetect(detectResult: Record<string, unknown>): boolean {
  const planTyp = String(detectResult?.plan_typ ?? '')
    .trim()
    .toLowerCase();
  if (planTyp === 'persoenlich' || planTyp === 'personal') return true;
  const groups = Array.isArray(detectResult?.gruppen) ? detectResult.gruppen : [];
  if (groups.length === 0 && planTyp !== 'gruppenplan' && planTyp !== 'gruppe') {
    const monate = detectResult?.monate;
    if (monate && typeof monate === 'object' && !Array.isArray(monate)) {
      const monthVals = Object.values(monate as Record<string, unknown>);
      if (
        monthVals.length > 0 &&
        monthVals.every(function (m) {
          return m && typeof m === 'object' && isDayKeyedRecord(m);
        })
      ) {
        return true;
      }
    }
  }
  return false;
}

async function pickAssetFromSource(source: ImportSource): Promise<PickedAsset | null> {
  if (source === 'pdf') {
    const res = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'application/x-pdf'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    const assets = pickerAssetsFromResult(res);
    const asset = assets[0];
    if (!asset) return null;
    if (!isPdfAsset(asset) && asset.mimeType && !String(asset.mimeType).includes('octet-stream')) {
      throw new Error('Bitte eine PDF-Datei wählen.');
    }
    return {
      uri: asset.uri,
      name: asset.name || 'schichtplan.pdf',
      mimeType: 'application/pdf',
      base64: asset.base64,
    };
  }
  if (source === 'gallery') {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Berechtigung', 'Bitte Galerie-Zugriff erlauben.');
      return null;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
      base64: true,
      allowsEditing: false,
    });
    if (res.canceled || !res.assets?.[0]) return null;
    const a = res.assets[0];
    const mimeType = a.mimeType || 'image/jpeg';
    const name = a.fileName || 'photo.jpg';
    return { uri: a.uri, name, mimeType, base64: a.base64 || undefined };
  }
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    Alert.alert('Berechtigung', 'Bitte Kamera-Zugriff erlauben.');
    return null;
  }
  const res = await ImagePicker.launchCameraAsync({
    quality: 0.85,
    base64: true,
    allowsEditing: false,
  });
  if (res.canceled || !res.assets?.[0]) return null;
  const a = res.assets[0];
  const mimeType = a.mimeType || 'image/jpeg';
  return { uri: a.uri, name: a.fileName || 'photo.jpg', mimeType, base64: a.base64 || undefined };
}

export default function ImportPlanModal({
  visible,
  onClose,
  onApplied,
  year = 2026,
  selectedType: selectedTypeProp,
  setSelectedType: setSelectedTypeProp,
  isAnalyzing: isAnalyzingProp,
  setIsAnalyzing: setIsAnalyzingProp,
  loadingText: loadingTextProp,
  setLoadingText: setLoadingTextProp,
}: Props) {
  const router = useRouter();
  const [selectedTypeInternal, setSelectedTypeInternal] = useState<ImportType>('auto');
  const [selectedSource, setSelectedSource] = useState<ImportSource>('camera');
  const [pickedAsset, setPickedAsset] = useState<PickedAsset | null>(null);
  const [importError, setImportError] = useState('');
  const [isAnalyzingInternal, setIsAnalyzingInternal] = useState(false);
  const [loadingTextInternal, setLoadingTextInternal] = useState('');
  const [groupSelectionVisible, setGroupSelectionVisible] = useState(false);
  const [recognizedGroupPlan, setRecognizedGroupPlan] = useState<any>(null);
  const [pickedGroup, setPickedGroup] = useState<string | null>(null);
  const [holidayRegion, setHolidayRegion] = useState<StoredHolidayRegion>({
    country: 'DE',
    state: 'NW',
  });
  const [holidayCountry, setHolidayCountry] = useState('DE');
  const [holidayState, setHolidayState] = useState('NW');
  const [importLang, setImportLang] = useState<ImportModalLang>('de');
  const [analysisStartedAt, setAnalysisStartedAt] = useState<number | null>(null);
  const [hybridReviewVisible, setHybridReviewVisible] = useState(false);
  const [hybridReview, setHybridReview] = useState<HybridReviewState | null>(null);
  /** Zwischen Speicher nach phase=detect, damit phase=extract dasselbe Bild/PDF nutzt (kein kompletter Neu-Import). */
  const pendingShiftplanPayloadRef = useRef<{ image: string; mime: string } | null>(null);
  const pendingLegendRef = useRef<ShiftPlanLegend | null>(null);

  const selectedType = selectedTypeProp ?? selectedTypeInternal;
  const setSelectedType = setSelectedTypeProp ?? setSelectedTypeInternal;
  const isAnalyzing = isAnalyzingProp ?? isAnalyzingInternal;
  const setIsAnalyzing = setIsAnalyzingProp ?? setIsAnalyzingInternal;
  const loadingText = loadingTextProp ?? loadingTextInternal;
  const setLoadingText = setLoadingTextProp ?? setLoadingTextInternal;
  const t = useMemo(() => getImportModalStrings(importLang), [importLang]);
  const importHintText = useMemo(
    () => buildImportHint(importLang, t, PERSONAL_PLAN_HINT),
    [importLang, t],
  );

  function applyHolidayCountryState(country: string, state: string, persist = false) {
    const cc = country.trim().toUpperCase();
    const st = state.trim().toUpperCase();
    const config: StoredHolidayRegion =
      cc === 'DE' && st ? { country: cc, state: st } : { country: cc };
    setHolidayCountry(cc);
    setHolidayState(cc === 'DE' ? st : '');
    setHolidayRegion(config);
    if (persist) {
      void saveHolidayRegion(config);
    }
  }

  useEffect(() => {
    if (!visible) return;
    const device = detectDeviceLocale();
    setImportLang(device.lang);
    void (async () => {
      const raw = await AsyncStorage.getItem(STORAGE_HOLIDAY_REGION);
      if (raw) {
        const loaded = parseHolidayRegionJson(raw);
        applyHolidayCountryState(
          loaded.country,
          loaded.state ?? (loaded.country === 'DE' ? 'NW' : ''),
        );
        return;
      }
      const detected = detectHolidayRegionFromDevice(device);
      applyHolidayCountryState(
        detected.country,
        detected.state ?? (detected.country === 'DE' ? 'NW' : ''),
      );
    })();
  }, [visible]);

  useEffect(() => {
    if (!isAnalyzing || !analysisStartedAt) {
      return;
    }
    const startedAt = analysisStartedAt;
    function tick() {
      const seconds = Math.floor((Date.now() - startedAt) / 1000);
      if (seconds < 15) {
        setLoadingText('📄 Dokument wird hochgeladen...');
      } else if (seconds < 30) {
        setLoadingText('🔍 KI analysiert deinen Schichtplan...');
      } else if (seconds < 60) {
        setLoadingText('⚙️ Daten werden verarbeitet...\n(kann 1-3 Minuten dauern)');
      } else if (seconds < 90) {
        setLoadingText('🕐 Fast fertig, bitte geduldig bleiben...\nAnalyse läuft noch');
      } else {
        setLoadingText('⏳ Noch etwas Geduld...\nKomplexe Pläne brauchen bis zu 3 Min.');
      }
    }
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [analysisStartedAt, isAnalyzing]);

  const canClose = useMemo(
    () => !isAnalyzing && !hybridReviewVisible,
    [isAnalyzing, hybridReviewVisible],
  );

  const recognizedGroups = useMemo(
    () => (recognizedGroupPlan ? extractGroupEntries(recognizedGroupPlan) : []),
    [recognizedGroupPlan]
  );

  useEffect(() => {
    if (!groupSelectionVisible) return;
    const plan = recognizedGroupPlan;
    if (!plan) {
      setPickedGroup(null);
      return;
    }
    const gList = extractGroupEntries(plan);
    const hit = resolveMarkierteGruppeForImport(plan, gList);
    setPickedGroup(hit ?? (gList.length === 1 ? gList[0] : null));
  }, [groupSelectionVisible, recognizedGroupPlan]);

  async function notifyApplied() {
    if (!onApplied) return;
    try {
      await Promise.resolve(onApplied());
    } catch (e) {
      console.error(e);
    }
  }

  function resetAnalyzingState() {
    setIsAnalyzing(false);
    setLoadingText('');
    setAnalysisStartedAt(null);
  }

  function extractGroupEntries(result: any): string[] {
    const dedupe = (names: string[]) => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const raw of names) {
        const g = sanitizeGroupName(raw);
        if (!g) continue;
        const key = g.toLowerCase().replace(/\s+/g, '');
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(g);
      }
      return out;
    };
    if (Array.isArray(result?.gruppen) && result.gruppen.length > 0) {
      return dedupe(result.gruppen.map((g: unknown) => String(g)));
    }
    const g0 = sanitizeGroupName(resultGruppeRaw(result));
    if (g0) {
      return [g0];
    }
    const mg =
      result?.markierte_gruppe != null ? sanitizeGroupName(String(result.markierte_gruppe)) : '';
    const monate = result?.monate && typeof result.monate === 'object' ? result.monate : {};
    const monthVals = Object.values(monate);
    if (
      monthVals.length > 0 &&
      monthVals.every(function (m) {
        return m && typeof m === 'object' && isDayKeyedRecord(m);
      })
    ) {
      if (mg) return [mg];
      return [];
    }
    const all: string[] = [];
    Object.values(monate).forEach((monthData: any) => {
      if (monthData && typeof monthData === 'object' && !isDayKeyedRecord(monthData)) {
        Object.keys(monthData).forEach((group) => all.push(group));
      }
    });
    return dedupe(all);
  }

  /** Nach phase=detect: eine/markierte Gruppe → still importieren; sonst minimale Gruppenliste. */
  function routeGroupPlanAfterDetect(detectResult: any): 'handled' | 'no_groups' | 'auto_started' {
    const groups = extractGroupEntries(detectResult);
    if (groups.length === 0) return 'no_groups';
    setRecognizedGroupPlan(detectResult);
    const auto =
      resolveMarkierteGruppeForImport(detectResult, groups) ?? (groups.length === 1 ? groups[0] : null);
    if (auto) {
      const jy = Number.parseInt(String(detectResult?.jahr ?? ''), 10);
      void runHybridAnchorPipeline(auto, Number.isFinite(jy) ? jy : undefined);
      return 'auto_started';
    }
    resetAnalyzingState();
    setGroupSelectionVisible(true);
    return 'handled';
  }

  async function persistPlan(nextPlan: Record<string, string>) {
    const nowIso = new Date().toISOString();
    await AsyncStorage.setItem('@shift_plan', JSON.stringify(nextPlan));
    await AsyncStorage.setItem(STORAGE_SHIFT_PLAN_LAST_UPDATED, nowIso);
  }

  /** Persönlicher Import: Jahr im Plan ersetzen (kein Merge mit altem Hybrid N/S/F). */
  function stripPlanYear(plan: Record<string, string>, planYear: number): Record<string, string> {
    const prefix = `${planYear}-`;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(plan)) {
      if (!k.startsWith(prefix)) out[k] = v;
    }
    return out;
  }

  function mergePersonalPlan(basePlan: Record<string, string>, result: any): Record<string, string> {
    const parsedYear = Number.parseInt(String(result?.jahr || year), 10);
    const planYear = Number.isFinite(parsedYear) ? parsedYear : year;
    const merged: Record<string, string> = stripPlanYear(basePlan, planYear);
    const monate = result?.monate && typeof result.monate === 'object' ? result.monate : {};
    Object.entries(monate).forEach(([monthNameRaw, monthData]: [string, any]) => {
      const monthName = String(monthNameRaw).trim().toLowerCase();
      const monthIndex = MONTH_NAME_TO_INDEX[monthName];
      if (typeof monthIndex !== 'number' || !monthData || typeof monthData !== 'object') return;
      Object.entries(monthData).forEach(([dayRaw, tokenRaw]) => {
        const day = Number.parseInt(String(dayRaw), 10);
        if (!Number.isFinite(day)) return;
        const shiftKey = mapPersonalPlanCodeToStorage(String(tokenRaw ?? ''));
        if (!shiftKey) return;
        const dateKey = `${planYear}-${pad(monthIndex + 1)}-${pad(day)}`;
        merged[dateKey] = shiftKey;
      });
    });
    return merged;
  }

  function countPersonalImportedSpecialDays(plan: Record<string, string>, planYear: number): number {
    const prefix = `${planYear}-`;
    let n = 0;
    for (const [k, v] of Object.entries(plan)) {
      if (!k.startsWith(prefix)) continue;
      if (v && v !== 'WE') n++;
    }
    return n;
  }

  function assertReasonablePersonalImport(result: any) {
    const monate =
      result?.monate && typeof result.monate === 'object'
        ? (result.monate as Record<string, Record<string, unknown>>)
        : {};
    validatePersonalPlanExtract(monate);
    const cellCount = countPersonalPlanMonthCells(monate);
    if (cellCount > MAX_PERSONAL_PLAN_CELLS) {
      throw new Error('UNREALISTIC_PERSONAL_PLAN');
    }
  }

  async function mergePersonalVacations(urlaube: PersonalVacationBlock[]) {
    if (!urlaube?.length) return;
    const raw = await AsyncStorage.getItem('@vacations');
    const existing: PersonalVacationBlock[] = raw ? JSON.parse(raw) : [];
    const seen = new Set(existing.map((v) => `${v.startDate}|${v.endDate}`));
    const added: PersonalVacationBlock[] = [];
    for (const u of urlaube) {
      if (!u?.startDate || !u?.endDate) continue;
      const key = `${u.startDate}|${u.endDate}`;
      if (seen.has(key)) continue;
      seen.add(key);
      added.push({
        startDate: u.startDate,
        endDate: u.endDate,
        title: u.title || 'Urlaub (Import)',
      });
    }
    if (added.length === 0) return;
    const merged = [...existing, ...added].sort((a, b) => a.startDate.localeCompare(b.startDate));
    await AsyncStorage.setItem('@vacations', JSON.stringify(merged));
  }

  async function finishPersonalPlanImport(result: any) {
    assertReasonablePersonalImport(result);
    const parsedYear = Number.parseInt(String(result?.jahr || year), 10);
    const planYear = Number.isFinite(parsedYear) ? parsedYear : year;
    const raw = await AsyncStorage.getItem('@shift_plan');
    const basePlan = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const merged = mergePersonalPlan(basePlan, result);
    const specialCount = countPersonalImportedSpecialDays(merged, planYear);
    await persistPlan(merged);
    const gruppe = sanitizeGroupName(
      String(result?.gruppe ?? result?.markierte_gruppe ?? resultGruppeRaw(result) ?? ''),
    );
    if (gruppe) {
      await AsyncStorage.setItem('@shift_group', gruppe);
    }
    const urlaube = Array.isArray(result?.urlaube) ? (result.urlaube as PersonalVacationBlock[]) : [];
    await mergePersonalVacations(urlaube);
    onClose();
    await notifyApplied();
    const countLine = `\n\n${specialCount} Sonder-Tage importiert (Urlaub, frei, Feiertag).`;
    const vacHint =
      urlaube.length > 0
        ? `\n${urlaube.length} Urlaubsblock(e) auch unter Urlaub übernommen — bitte dort vergleichen.`
        : '\nTU-Tage stehen im Kalender; Urlaubsliste ggf. unter Urlaub ergänzen.';
    const validierungHinweis =
      typeof result?.validierung_hinweis === 'string' && result.validierung_hinweis.trim()
        ? `\n\n⚠ ${result.validierung_hinweis.trim()}`
        : '';
    showPlanAcceptedAlert(`${countLine}${vacHint}${validierungHinweis}`);
  }

  async function postSchichtplan(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, SCHICHTPLAN_FETCH_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(API_ENDPOINTS.analyzeShiftplan, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }
    let payload: Record<string, unknown> = {};
    try {
      payload = (await response.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }
    if (!response.ok) {
      throw new Error(String(payload?.error || payload?.message || 'ANALYSE_FAILED'));
    }
    if (payload.success === false) {
      throw new Error(String(payload?.message || payload?.error || 'ANALYSE_FAILED'));
    }
    const st = payload?.status;
    if (typeof st === 'string' && st !== 'success') {
      throw new Error(String(payload?.error || 'ANALYSE_FAILED'));
    }
    const result = (payload?.result || {}) as Record<string, unknown>;
    if (result?.fehler === 'QUALITAET' || result?.error === 'QUALITAET') {
      throw new Error('QUALITAET');
    }
    return result;
  }

  function resolveImportJahr(jahrHint?: number): number {
    if (typeof jahrHint === 'number' && Number.isFinite(jahrHint)) return jahrHint;
    const jp = Number.parseInt(String(recognizedGroupPlan?.jahr ?? ''), 10);
    return Number.isFinite(jp) ? jp : year;
  }

  async function saveHybridPlanFromAnchor(
    anchorIn: AnchorScanResult,
    gn: string,
    jahr: number,
    sichtbareMonate: string[] = [],
    patternOverride?: RotationBlockOverride,
    rhythm?: Pick<RotationPattern, 'rotation_mode' | 'samstag_arbeit'>,
    opts?: { preset?: HybridPatternPreset; legendContext?: ShiftPlanLegend | null },
  ) {
    const legend = opts?.legendContext ?? pendingLegendRef.current ?? mergeLegendWithDefaults(null);
    const anchor = resolveHybridAnchor(anchorIn, jahr, { userUploadedPlan: true });
    const rawDetected = collectRawDetectedRotationBlocks(anchor, legend);
    const orderedKi = rawDetected ? getOrderedKiBlocks({ detected_rotation_blocks: rawDetected }) : null;
    const kiBlocks = orderedKi?.length ? rotationBlocksFromDetected(rawDetected) : null;
    const preset = opts?.preset ?? (orderedKi?.length ? 'custom' : 'mgb');
    const usePresetOverride = preset === 'mgb' || preset === 'weekly522';
    const effectivePattern: RotationBlockOverride | undefined =
      orderedKi?.length && !usePresetOverride
        ? patternOverride
          ? { ...kiBlocks!, ...patternOverride }
          : kiBlocks!
        : patternOverride ?? (usePresetOverride ? undefined : kiBlocksFallbackFromAnchor(anchor)) ?? undefined;

    const rotation = buildRotationFromAnchor(anchor, effectivePattern, rhythm, rawDetected);
    const fullPattern: RotationPattern = {
      ...rotation,
      rotation_mode: rhythm?.rotation_mode ?? rotation.rotation_mode ?? 'calendar',
      samstag_arbeit: rhythm?.samstag_arbeit ?? rotation.samstag_arbeit ?? false,
    };
    let grundplan: ReturnType<typeof calculateYearPlan>;
    try {
      grundplan = calculateYearPlan(
        { start_date: fullPattern.start_date, start_shift: fullPattern.start_shift },
        jahr,
        legend,
        fullPattern,
        {
          holidays: true,
          region: holidayRegion,
          specialDays: specialDaysFromLegendAndAnchor(legend, anchor, jahr),
          ...(rawDetected && hasValidDetectedRotationBlocks(rawDetected)
            ? { detected_rotation_blocks: rawDetected }
            : {}),
        },
      );
    } catch (calcErr) {
      const msg = calcErr instanceof Error ? calcErr.message : String(calcErr);
      throw new Error(
        msg.includes('Startdatum')
          ? msg
          : `Jahresplan konnte nicht berechnet werden.\n${msg || 'Bitte Startdatum und Blocklängen prüfen.'}`,
      );
    }
    let plan = dayCodePlanToStorage(grundplan);
    if (sichtbareMonate.length > 0) {
      plan = filterPlanToVisibleMonths(plan, jahr, sichtbareMonate);
    }
    const raw = await AsyncStorage.getItem('@shift_plan');
    const basePlan = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const merged =
      sichtbareMonate.length > 0
        ? mergePlanScopedToVisibleMonths(basePlan, plan, jahr, sichtbareMonate)
        : { ...basePlan, ...plan };
    await persistPlan(merged);
    await saveHolidayRegion(holidayRegion);
    await AsyncStorage.setItem('rotation_pattern', JSON.stringify(fullPattern));
    await AsyncStorage.setItem('@shift_group', gn);
    onClose();
    await notifyApplied();
    showPlanAcceptedAlert(
      `Gruppe ${gn}, Rhythmus ab ${rotation.start_date}.\nFeiertage nach Geräte-Region.`,
    );
  }

  /** Hybrid-Import mit Review oder still (auto-save wenn KI-Blöcke da). */
  async function finishHybridGroupImport(
    groupName: string,
    jahrHint?: number,
    review?: {
      anchor: AnchorScanResult;
      patternDraft?: HybridPatternDraft;
      preset?: HybridPatternPreset;
      rhythm?: Pick<RotationPattern, 'rotation_mode' | 'samstag_arbeit'>;
      sichtbareMonate?: string[];
    },
  ) {
    const gn = sanitizeGroupName(groupName);
    if (!gn) return;
    const jahr = resolveImportJahr(jahrHint);
    const legend = pendingLegendRef.current ?? mergeLegendWithDefaults(null);
    const anchor = mergeAnchorWithLegendBlocks(
      resolveHybridAnchor(review?.anchor ?? ({} as AnchorScanResult), jahr, { userUploadedPlan: true }),
      legend,
    );
    const sichtbareMonate =
      review?.sichtbareMonate ??
      (Array.isArray(recognizedGroupPlan?.sichtbare_monate)
        ? (recognizedGroupPlan.sichtbare_monate as string[])
        : []);
    const kiFallback = kiBlocksFallbackFromAnchor(anchor, legend);
    const preset = review?.preset ?? hybridPatternPreset(anchor, legend);
    const patternOverride = review?.patternDraft
      ? patternDraftToOverride(review.patternDraft, kiFallback, preset)
      : undefined;
    await saveHybridPlanFromAnchor(
      anchor,
      sanitizeGroupName(anchor.gruppe || gn),
      jahr,
      sichtbareMonate,
      patternOverride,
      review?.rhythm ?? { rotation_mode: 'calendar', samstag_arbeit: false },
    );
  }

  /** Hybrid: Legende + Anker — danach Onboarding-Bestätigung (kein stilles Speichern). */
  async function runHybridAnchorPipeline(groupName: string, jahrHint?: number) {
    const gn = sanitizeGroupName(groupName);
    if (!gn) return;
    const jahr = resolveImportJahr(jahrHint);
    try {
      setGroupSelectionVisible(false);
      setIsAnalyzing(true);
      setAnalysisStartedAt(Date.now());
      const p = pendingShiftplanPayloadRef.current;
      if (!p) {
        throw new Error('Dokument nicht mehr geladen. Bitte Import erneut starten.');
      }
      setLoadingText('📋 Legende wird gelesen…');
      let legend = mergeLegendWithDefaults(null);
      try {
        const legendRaw = (await postSchichtplan({
          image: p.image,
          mime_type: p.mime,
          phase: 'legend',
        })) as Partial<ShiftPlanLegend>;
        legend = mergeLegendWithDefaults(legendRaw);
      } catch {
        /* Legende optional — Anker-Phase liefert Rhythmus */
      }
      pendingLegendRef.current = legend;

      setLoadingText('🎯 Startanker wird gelesen…');
      const anchorRaw = (await postSchichtplan({
        image: p.image,
        mime_type: p.mime,
        phase: 'anchor',
        gruppe: gn,
        jahr,
        legend,
      })) as AnchorScanResult;
      const sichtbareMonate = Array.isArray(recognizedGroupPlan?.sichtbare_monate)
        ? (recognizedGroupPlan.sichtbare_monate as string[])
        : [];
      const review = openHybridReviewState(anchorRaw, legend, gn, jahr, sichtbareMonate);
      setHybridReview(review);
      setHybridReviewVisible(true);
      resetAnalyzingState();
    } catch (e) {
      console.error(e);
      showImportFailedAlert(e);
      const groups = recognizedGroupPlan ? extractGroupEntries(recognizedGroupPlan) : [];
      if (groups.length > 1) {
        setGroupSelectionVisible(true);
      }
      pendingShiftplanPayloadRef.current = null;
      pendingLegendRef.current = null;
      setRecognizedGroupPlan(null);
      resetAnalyzingState();
    }
  }

  async function confirmHybridReview() {
    if (!hybridReview) return;
    const {
      anchor: base,
      legend,
      gn,
      jahr,
      sichtbareMonate,
      patternDraft,
      preset,
      hasKiBlocks,
      segmentDrafts,
      startDatum,
      initialShift,
    } = hybridReview;
    const anchor = buildReviewAnchorFromEdits(base, {
      startDatum: startDatum.trim(),
      initialShift,
      segmentDrafts,
      hasKiBlocks,
    });
    try {
      setHybridReviewVisible(false);
      setIsAnalyzing(true);
      setAnalysisStartedAt(Date.now());
      setLoadingText('📅 Jahresplan wird berechnet…');
      pendingLegendRef.current = legend;
      await finishHybridGroupImport(gn, jahr, {
        anchor,
        patternDraft: hasKiBlocks ? undefined : patternDraft,
        preset: hasKiBlocks ? 'custom' : preset,
        rhythm: { rotation_mode: 'calendar', samstag_arbeit: false },
        sichtbareMonate,
      });
      await AsyncStorage.setItem(STORAGE_ONBOARDING_IMPORT_DONE, '1');
    } catch (e) {
      console.error(e);
      showImportFailedAlert(e);
      setHybridReviewVisible(true);
    } finally {
      setHybridReview(null);
      pendingShiftplanPayloadRef.current = null;
      pendingLegendRef.current = null;
      setRecognizedGroupPlan(null);
      resetAnalyzingState();
    }
  }

  function updateHybridReview(patch: Partial<HybridReviewState>) {
    setHybridReview((prev) => (prev ? { ...prev, ...patch } : prev));
  }

  function updateSegmentDraft(id: string, tage: string) {
    setHybridReview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        segmentDrafts: prev.segmentDrafts.map((s) => (s.id === id ? { ...s, tage } : s)),
      };
    });
  }

  function updateSegmentShift(id: string, schicht: ShiftCode) {
    setHybridReview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        segmentDrafts: prev.segmentDrafts.map((s) =>
          s.id === id && !s.isFree ? { ...s, schicht } : s,
        ),
      };
    });
  }

  function updatePatternDraft(code: ShiftCode, field: 'count' | 'free_after', value: string) {
    setHybridReview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        patternDraft: {
          ...prev.patternDraft,
          [code]: { ...prev.patternDraft[code], [field]: value },
        },
      };
    });
  }

  function presentImportAlert(title: string, message: string, buttons?: { text: string; style?: 'cancel' | 'default'; onPress?: () => void }[]) {
    setImportError(message);
    setTimeout(() => {
      Alert.alert(title, message, buttons);
    }, 80);
  }

  function showImportFailedAlert(error: unknown) {
    const message = toUserFriendlyError(error);
    if (isGeminiQuotaMessage(message)) {
      presentImportAlert('Gemini-Kontingent erschöpft', message, [
        { text: 'Abbrechen', style: 'cancel' },
        {
          text: 'Grundplan ohne KI',
          onPress: () => {
            onClose();
            router.push('/(settings)/setup');
          },
        },
      ]);
      return;
    }
    presentImportAlert('Import fehlgeschlagen', message);
  }

  function toUserFriendlyError(error: unknown): string {
    const raw = String(error instanceof Error ? error.message : error || '');
    const message = raw.toUpperCase();
    if (isGeminiQuotaMessage(raw)) {
      return (
        'Gemini-Kontingent erschöpft. Bitte später erneut versuchen oder Schichtplan manuell unter Einstellungen → Grundplan einrichten (ohne Foto).'
      );
    }
    if (
      raw.includes('Schichtplan:') ||
      raw.includes('Schlüssel ungültig') ||
      raw.includes('Schlüssel fehlt') ||
      raw.includes('Modell überlastet') ||
      raw.includes('Modell nicht verfügbar') ||
      raw.includes('PDF abgelehnt')
    ) {
      return raw.length > 280 ? `${raw.slice(0, 280)}…` : raw;
    }
    if (message.includes('KI-SERVER NICHT ERREICHBAR') || message.includes('NOT REACHABLE')) {
      return raw;
    }
    if (message.includes('NETWORK') || message.includes('FAILED TO FETCH') || message.includes('NETWORK REQUEST FAILED')) {
      return 'KI-Server nicht erreichbar.\nAuf dem PC im Projektordner: npm run server\nHandy und PC müssen im gleichen WLAN sein.';
    }
    if (raw.includes('konnte nicht gelesen werden') || raw.includes('PDF-Datei wählen')) {
      return raw;
    }
    if (message.includes('TIMEOUT') || message.includes('ABORT') || raw.includes('monatsweise')) {
      if (raw.includes('monatsweise')) return raw;
      return (
        'Analyse hat zu lange gedauert.\n' +
        'Tipp: Schichtplan monatsweise fotografieren (ein Monat pro Foto) statt ganzes Jahr auf einmal.'
      );
    }
    if (message.includes('QUALITAET')) {
      return 'Foto zu unscharf.\nBitte mehr Licht und näher fotografieren.';
    }
    if (raw.includes('KI hat alle Tage befüllt') || raw.includes('jeden Kalendertag befüllt')) {
      return (
        'Die KI hat zu viele Kalendertage befüllt (Halluzination).\n' +
        'Nur Zellen mit sichtbarem Schichtkürzel zählen — typisch 12–18 pro Monat.\n' +
        'Foto schärfer, nur einen Monat im Bild, oder Gruppe ohne „ F/S/N“ am Namen wählen.'
      );
    }
    if (
      message.includes('UNREALISTIC_PERSONAL') ||
      message.includes('PERSONAL_PLAN_') ||
      raw.includes('Zu viele Einträge') ||
      raw.includes('persönlichen Plan') ||
      raw.includes(PERSONAL_PLAN_REJECT_HINT)
    ) {
      return (
        'Persönlicher Plan konnte nicht übernommen werden.\n' +
        PERSONAL_PLAN_REJECT_HINT +
        '\n\nFoto schärfer, Modus „Persönlicher Jahresplan“ wählen, oder alten Gruppen-Hybridplan in Einstellungen löschen und erneut importieren.'
      );
    }
    if (
      message.includes('UNREALISTIC_PLAN') ||
      message.includes('UNREALISTISCH') ||
      message.includes('ZU VIELE')
    ) {
      return (
        'Zu viele Schicht-Tage erkannt (fast jeder Kalendertag).\n' +
        'Bitte nur deine Gruppenzeile importieren — leere/freie Zellen dürfen leer bleiben.\n' +
        'Foto schärfer/neuer Versuch oder andere Gruppe wählen.'
      );
    }
    if (message.includes('404') || message.includes('NOT FOUND')) {
      return raw.length > 40
        ? raw
        : 'KI-Modell nicht erreichbar.\nServer neu starten (npm run server) und erneut versuchen.';
    }
    if (message.includes('STREAMING')) {
      return 'Server-Antwort fehlgeschlagen.\nBitte „npm run server“ neu starten und Import mit Foto erneut versuchen (Kamera/Galerie).';
    }
    if (message.includes('ANCHOR:') || message.includes('START_DATUM') || raw.includes('Startdatum')) {
      return raw.replace(/^Anchor:\s*/i, '').trim() || 'Startanker unvollständig — bitte Startdatum und erste Schicht prüfen.';
    }
    if (message.includes('ANALYSE_FAILED') || message.includes('KEIN GEMINI')) {
      return (
        'KI-Analyse fehlgeschlagen.\n' +
        'Server mit „npm run server“ starten und GEMINI_SCHICHTPLAN_MODELS in .env prüfen (z. B. gemini-2.5-flash).'
      );
    }
    if (message.includes('JAHRESPLAN KONNTE NICHT')) {
      return raw;
    }
    if (raw.length > 80) {
      return raw.slice(0, 200) + (raw.length > 200 ? '…' : '');
    }
    return raw || 'Import fehlgeschlagen.\nBitte erneut versuchen.';
  }

  async function chooseSource(source: ImportSource) {
    if (isAnalyzing) return;
    setSelectedSource(source);
    setImportError('');
    try {
      const asset = await pickAssetFromSource(source);
      if (!asset) return;
      setPickedAsset(asset);
      showFilePickedAlert(asset);
    } catch (e) {
      console.error(e);
      const message =
        source === 'pdf'
          ? 'PDF konnte nicht gewählt werden.\n' + toUserFriendlyError(e)
          : 'Datei konnte nicht gewählt werden.\n' + toUserFriendlyError(e);
      presentImportAlert(source === 'pdf' ? 'PDF-Auswahl fehlgeschlagen' : 'Auswahl fehlgeschlagen', message);
    }
  }

  async function runImport() {
    if (isAnalyzing) return;
    let silentImportStarted = false;
    try {
      let asset = pickedAsset;
      if (!asset) {
        asset = await pickAssetFromSource(selectedSource);
        if (!asset) {
          presentImportAlert(
            'Keine Datei gewählt',
            'Bitte zuerst Kamera, Galerie oder PDF wählen und danach Import starten.',
          );
          return;
        }
        setPickedAsset(asset);
      }

      setIsAnalyzing(true);
      setAnalysisStartedAt(null);
      setImportError('');
      setLoadingText('Verbindung wird geprüft...');
      const health = await checkServerHealth();
      if (!health.ok) {
        resetAnalyzingState();
        presentImportAlert('KI-Server nicht erreichbar', health.message);
        setSelectedType('auto');
        return;
      }
      setAnalysisStartedAt(Date.now());
      setLoadingText(asset.mimeType.includes('pdf') ? '📄 PDF wird gelesen...' : '🖼️ Foto wird gelesen...');
      const { image, mime } = await readPlanAssetBase64(asset);
      if (!image) {
        throw new Error('Die gewählte Datei ist leer oder konnte nicht gelesen werden.');
      }

      pendingShiftplanPayloadRef.current = { image, mime };
      pendingLegendRef.current = mergeLegendWithDefaults(null);
      setLoadingText('🔍 Plantyp wird erkannt…');
      const detectResult = (await postSchichtplan({
        image,
        mime_type: mime,
        phase: 'detect',
      })) as Record<string, unknown>;
      console.log('SCHICHTPLAN DETECT:', JSON.stringify(detectResult, null, 2));

      if (isPersonalPlanDetect(detectResult)) {
        setLoadingText('📅 Persönlicher Jahresplan wird ausgelesen…');
        const result = await postSchichtplan({ image, mime_type: mime, phase: 'personal' });
        pendingShiftplanPayloadRef.current = null;
        await finishPersonalPlanImport(result);
        return;
      }

      const routed = routeGroupPlanAfterDetect(detectResult);
      if (routed === 'auto_started') {
        silentImportStarted = true;
        return;
      }
      if (routed === 'handled') {
        return;
      }

      pendingShiftplanPayloadRef.current = null;
      resetAnalyzingState();
      presentImportAlert(
        'Import',
        'Keine Gruppen im Plan erkannt. Bitte Foto schärfer aufnehmen (Gruppenzeile sichtbar) und Server prüfen.',
      );
    } catch (e) {
      console.error(e);
      pendingShiftplanPayloadRef.current = null;
      pendingLegendRef.current = null;
      setSelectedType('auto');
      resetAnalyzingState();
      showImportFailedAlert(e);
    } finally {
      if (!silentImportStarted) {
        resetAnalyzingState();
      }
    }
  }

  function handleClose() {
    if (!canClose) return;
    setGroupSelectionVisible(false);
    setHybridReviewVisible(false);
    setHybridReview(null);
    setRecognizedGroupPlan(null);
    setPickedGroup(null);
    pendingShiftplanPayloadRef.current = null;
    pendingLegendRef.current = null;
    setPickedAsset(null);
    setImportError('');
    setSelectedSource('camera');
    setSelectedType('auto');
    onClose();
  }

  function cancelHybridReview() {
    setHybridReviewVisible(false);
    setHybridReview(null);
    pendingShiftplanPayloadRef.current = null;
    pendingLegendRef.current = null;
    setRecognizedGroupPlan(null);
    const groups = recognizedGroupPlan ? extractGroupEntries(recognizedGroupPlan) : [];
    if (groups.length > 1) {
      setGroupSelectionVisible(true);
    } else {
      handleClose();
    }
  }

  return (
    <>
      <Modal visible={visible} transparent animationType="slide" onRequestClose={handleClose}>
        <Pressable style={styles.backdrop} onPress={canClose ? handleClose : undefined}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle}>{t.importTitle}</Text>

            <Text style={styles.sheetAiNote}>Hinweis: {t.importAiSubtitle}</Text>
            <Text style={styles.sheetHint}>{importHintText}</Text>

            <View style={styles.inlineRow}>
              <TouchableOpacity
                style={[styles.sourceBtn, selectedSource === 'camera' && styles.sourceBtnSelected]}
                onPress={() => {
                  void chooseSource('camera');
                }}
                disabled={isAnalyzing}
              >
                <Text style={styles.sourceBtnText}>{t.camera}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sourceBtn, selectedSource === 'gallery' && styles.sourceBtnSelected]}
                onPress={() => {
                  void chooseSource('gallery');
                }}
                disabled={isAnalyzing}
              >
                <Text style={styles.sourceBtnText}>{t.gallery}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.sourceBtn, selectedSource === 'pdf' && styles.sourceBtnSelected]}
                onPress={() => {
                  void chooseSource('pdf');
                }}
                disabled={isAnalyzing}
              >
                <Text style={styles.sourceBtnText}>PDF</Text>
              </TouchableOpacity>
            </View>

            {pickedAsset ? (
              <Text style={styles.pickedFileText}>
                {filePickedTitle(pickedAsset)}
                {pickedAsset.name ? `: ${pickedAsset.name}` : ''}
              </Text>
            ) : (
              <Text style={styles.pickedFileHint}>
                Zuerst Kamera, Galerie oder PDF wählen, danach Import starten.
              </Text>
            )}
            {importError ? <Text style={styles.importErrorText}>{importError}</Text> : null}

            <TouchableOpacity style={styles.startBtn} onPress={() => void runImport()} disabled={isAnalyzing}>
              <Text style={styles.startBtnText}>{t.importStart}</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.cancelBtn} onPress={handleClose} disabled={!canClose}>
              <Text style={styles.cancelBtnText}>{t.cancel}</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={groupSelectionVisible} transparent animationType="fade" onRequestClose={handleClose}>
        <View style={styles.overlayCenter}>
          <View style={styles.groupCard}>
            <Text style={styles.sheetTitle}>{t.chooseGroup}</Text>
            <Text style={styles.groupCountSubtitle}>
              {formatChooseGroupSub(recognizedGroups.length, importLang)}
            </Text>
            <Text style={styles.groupModalHint}>{t.chooseGroupHint}</Text>
            <ScrollView style={{ maxHeight: 240 }}>
              {recognizedGroups.map((groupName) => {
                const on = pickedGroup === groupName;
                return (
                  <TouchableOpacity
                    key={groupName}
                    style={[styles.groupItem, on && styles.groupItemSelected]}
                    onPress={() => setPickedGroup(groupName)}
                  >
                    <Text style={styles.groupItemText}>
                      {on ? '●  ' : '○  '}
                      {groupName}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              style={[styles.groupImportBtn, !pickedGroup && styles.groupImportBtnDisabled]}
              disabled={!pickedGroup}
              onPress={() => {
                if (!pickedGroup) return;
                const jy = Number.parseInt(String(recognizedGroupPlan?.jahr ?? ''), 10);
                void runHybridAnchorPipeline(pickedGroup, Number.isFinite(jy) ? jy : undefined);
              }}
            >
              <Text style={styles.groupImportBtnText}>
                {!pickedGroup ? t.pickGroup : t.importStart}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.cancelBtn} onPress={handleClose}>
              <Text style={styles.cancelBtnText}>{t.cancel}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={hybridReviewVisible && !!hybridReview}
        transparent
        animationType="slide"
        onRequestClose={cancelHybridReview}
      >
        <View style={styles.overlayCenter}>
          <View style={[styles.groupCard, { maxHeight: '92%' }]}>
            <ScrollView
              style={{ maxHeight: '100%' }}
              contentContainerStyle={styles.hybridReviewScroll}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.sheetTitle}>{t.onboardingTitle}</Text>
              <Text style={styles.hybridReviewMeta}>{t.onboardingSub}</Text>
              {hybridReview ? (
                <>
                  <View style={styles.hybridReviewSummaryBox}>
                    <Text style={styles.hybridReviewSummaryTitle}>{hybridReview.gn}</Text>
                    <Text style={styles.hybridReviewSummaryLine}>
                      {hybridReview.jahr} · {t.onboardingStartDate}
                    </Text>
                  </View>

                  <Text style={styles.hybridPatternSectionTitle}>{t.onboardingStartDate}</Text>
                  <View style={styles.hybridAnchorRow}>
                    <TextInput
                      style={styles.hybridStartInput}
                      value={hybridReview.startDatum}
                      onChangeText={(v) => updateHybridReview({ startDatum: v })}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor={palette.onSurfaceVariant}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>

                  <Text style={styles.hybridPatternSectionTitle}>{t.onboardingFirstShift}</Text>
                  <View style={styles.hybridShiftPickRow}>
                    {(['N', 'S', 'F'] as const).map((code) => {
                      const on = hybridReview.initialShift === code;
                      const label =
                        code === 'N' ? t.shiftN : code === 'S' ? t.shiftS : t.shiftF;
                      return (
                        <TouchableOpacity
                          key={code}
                          style={[styles.hybridShiftPickBtn, on && styles.hybridShiftPickBtnOn]}
                          onPress={() => updateHybridReview({ initialShift: code })}
                        >
                          <Text
                            style={[styles.hybridShiftPickText, on && styles.hybridShiftPickTextOn]}
                          >
                            {code} · {label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <Text style={styles.hybridPatternSectionTitle}>{t.onboardingRhythm}</Text>
                  {hybridReview.hasKiBlocks ? (
                    <>
                      <Text style={styles.hybridReviewHint}>{t.onboardingRhythmKi}</Text>
                      {hybridReview.segmentDrafts.map((seg) => (
                        <View key={seg.id} style={styles.hybridPatternRow}>
                          {seg.isFree ? (
                            <Text style={styles.hybridPatternLabel}>{t.shiftFree}</Text>
                          ) : (
                            <View style={styles.hybridSegShiftRow}>
                              {(['N', 'S', 'F'] as const).map((code) => {
                                const on = seg.schicht === code;
                                const label =
                                  code === 'N' ? t.shiftN : code === 'S' ? t.shiftS : t.shiftF;
                                return (
                                  <TouchableOpacity
                                    key={code}
                                    style={[
                                      styles.hybridSegShiftBtn,
                                      on && styles.hybridSegShiftBtnOn,
                                    ]}
                                    onPress={() => updateSegmentShift(seg.id, code)}
                                    accessibilityLabel={label}
                                  >
                                    <Text
                                      style={[
                                        styles.hybridSegShiftText,
                                        on && styles.hybridSegShiftTextOn,
                                      ]}
                                    >
                                      {code}
                                    </Text>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          )}
                          <TextInput
                            style={styles.hybridPatternInput}
                            value={seg.tage}
                            onChangeText={(v) => updateSegmentDraft(seg.id, v)}
                            keyboardType="number-pad"
                          />
                          <Text style={styles.hybridPatternSub}>{t.onboardingSegmentDays}</Text>
                        </View>
                      ))}
                    </>
                  ) : (
                    <>
                      <Text style={styles.hybridPatternFallbackLabel}>{t.onboardingRhythmFallback}</Text>
                      {(['N', 'S', 'F'] as const).map((code) => (
                        <View key={code} style={styles.hybridPatternRow}>
                          <Text style={styles.hybridPatternLabel}>{code}</Text>
                          <TextInput
                            style={styles.hybridPatternInput}
                            value={hybridReview.patternDraft[code].count}
                            onChangeText={(v) => updatePatternDraft(code, 'count', v)}
                            keyboardType="number-pad"
                          />
                          <Text style={styles.hybridPatternSub}>+</Text>
                          <TextInput
                            style={styles.hybridPatternInput}
                            value={hybridReview.patternDraft[code].free_after}
                            onChangeText={(v) => updatePatternDraft(code, 'free_after', v)}
                            keyboardType="number-pad"
                          />
                          <Text style={styles.hybridPatternSub}>{t.shiftFree}</Text>
                        </View>
                      ))}
                    </>
                  )}

                  <Text style={[styles.hybridPatternSectionTitle, { marginTop: 8 }]}>
                    {t.onboardingHolidays}
                  </Text>
                  {hybridReview.holidayChips.length === 0 ? (
                    <Text style={styles.hybridReviewHint}>{t.onboardingHolidaysEmpty}</Text>
                  ) : (
                    <View style={styles.holidayChipWrap}>
                      {hybridReview.holidayChips.map((chip) => (
                        <View key={chip.datum} style={styles.holidayChip}>
                          <Text style={styles.holidayChipSymbol}>{chip.symbol}</Text>
                          <Text style={styles.holidayChipDate}>{formatIsoDateDe(chip.datum)}</Text>
                        </View>
                      ))}
                    </View>
                  )}

                  <TouchableOpacity
                    style={styles.groupImportBtn}
                    onPress={() => void confirmHybridReview()}
                  >
                    <Text style={styles.groupImportBtnText}>{t.onboardingConfirm}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.cancelBtn} onPress={cancelHybridReview}>
                    <Text style={styles.cancelBtnText}>{t.cancel}</Text>
                  </TouchableOpacity>
                </>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal visible={isAnalyzing} transparent animationType="fade" onRequestClose={() => {}}>
        <View style={styles.loadingOverlay}>
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color={palette.primary} style={styles.loadingSpinner} />
            <Text style={styles.loadingTitle}>{loadingText || '📄 Dokument wird hochgeladen...'}</Text>
            <Text style={styles.loadingSubTitle}>
              Hinweis: {t.importAiSubtitle}
              {'\n\nBitte App nicht schließen\n⏱️ Normale Dauer: 1-3 Minuten'}
            </Text>
          </View>
        </View>
      </Modal>

    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: palette.surfaceContainerHigh,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingBottom: 28,
    paddingTop: 8,
    borderTopWidth: 1,
    borderColor: palette.outlineVariant,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: palette.outlineVariant,
    marginBottom: 16,
  },
  sheetTitle: { fontFamily: 'Manrope_700Bold', fontSize: 18, color: palette.onSurface, marginBottom: 8 },
  sheetAiNote: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: palette.onSurfaceVariant,
    marginBottom: 10,
    lineHeight: 17,
  },
  sheetHint: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: palette.onSurfaceVariant,
    marginBottom: 14,
    lineHeight: 17,
  },
  betaModeWarn: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    color: '#f59e0b',
    marginBottom: 10,
    lineHeight: 16,
  },
  hybridModeHint: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: palette.onSurfaceVariant,
    marginBottom: 10,
    lineHeight: 16,
  },
  typeButton: { borderRadius: 14, padding: 14, marginBottom: 10, borderWidth: 2 },
  typeButtonDefault: { borderColor: '#4b5563', backgroundColor: '#1f2937' },
  groupTypeSelected: { borderColor: '#3b82f6', backgroundColor: '#3b82f620' },
  autoTypeSelected: { borderColor: '#22c55e', backgroundColor: '#22c55e20' },
  personalTypeSelected: { borderColor: '#16a34a', backgroundColor: '#16a34a20' },
  typeText: { fontFamily: 'Inter_600SemiBold', fontSize: 15, color: '#d1d5db' },
  typeTextSelected: { color: '#ffffff', fontFamily: 'Inter_700Bold' },
  typeSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: palette.onSurfaceVariant,
    marginTop: 4,
    lineHeight: 15,
  },
  sheetHintEm: { fontFamily: 'Inter_700Bold', color: '#e5e7eb' },
  holidayRegionLabel: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: palette.onSurfaceVariant,
    marginTop: 14,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  holidayPickerSubLabel: {
    fontFamily: 'Inter_500Medium',
    fontSize: 11,
    color: palette.onSurfaceVariant,
    marginBottom: 6,
  },
  holidayPresetScroll: { marginBottom: 6, maxHeight: 44 },
  holidayPresetChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    backgroundColor: palette.surfaceContainer,
    marginRight: 8,
  },
  holidayPresetChipSelected: { borderColor: palette.primary, backgroundColor: 'rgba(59,130,246,0.15)' },
  holidayPresetChipText: { fontFamily: 'Inter_500Medium', fontSize: 12, color: palette.onSurfaceVariant },
  holidayPresetChipTextSelected: { color: palette.primary, fontFamily: 'Inter_600SemiBold' },
  holidayRegionHint: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: palette.onSurfaceVariant,
    marginBottom: 8,
    lineHeight: 16,
  },
  inlineRow: { flexDirection: 'row', gap: 12, marginBottom: 14, marginTop: 4 },
  sourceBtn: {
    flex: 1,
    backgroundColor: '#374151',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  sourceBtnSelected: { backgroundColor: '#3b82f620', borderColor: palette.primary },
  sourceBtnText: { fontFamily: 'Inter_600SemiBold', color: palette.onSurface, fontSize: 13 },
  pickedFileText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: '#22c55e',
    marginBottom: 10,
    lineHeight: 17,
  },
  pickedFileHint: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: palette.onSurfaceVariant,
    marginBottom: 10,
    lineHeight: 17,
  },
  importErrorText: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: '#f87171',
    marginBottom: 10,
    lineHeight: 17,
  },
  startBtn: { paddingVertical: 14, borderRadius: 12, alignItems: 'center', backgroundColor: palette.primary },
  startBtnText: { fontFamily: 'Inter_700Bold', color: palette.background, fontSize: 15 },
  cancelBtn: {
    marginTop: 8,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: palette.surfaceContainer,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  cancelBtnText: { fontFamily: 'Inter_600SemiBold', color: palette.onSurfaceVariant, fontSize: 15 },
  overlayCenter: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
  groupCard: {
    backgroundColor: palette.surfaceContainerHigh,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  groupCountSubtitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: palette.primary,
    marginBottom: 6,
  },
  groupModalHint: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: palette.onSurfaceVariant,
    marginBottom: 12,
    lineHeight: 18,
  },
  importModeRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  importModeBtn: {
    flex: 1,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    backgroundColor: palette.surfaceContainer,
  },
  importModeBtnSelected: { borderColor: palette.primary, backgroundColor: 'rgba(59,130,246,0.15)' },
  importModeBtnText: { fontFamily: 'Inter_600SemiBold', fontSize: 12, color: palette.onSurface },
  importModeBtnTextSelected: { color: palette.primary },
  importModeSub: {
    fontFamily: 'Inter_400Regular',
    fontSize: 10,
    color: palette.onSurfaceVariant,
    marginTop: 4,
  },
  groupItem: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    marginBottom: 8,
    backgroundColor: palette.surfaceContainer,
  },
  groupItemText: { fontSize: 14, color: palette.onSurface, fontFamily: 'Inter_500Medium' },
  groupItemSelected: {
    borderColor: palette.primary,
    backgroundColor: 'rgba(59,130,246,0.18)',
  },
  groupImportBtn: {
    marginTop: 4,
    marginBottom: 4,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: palette.primary,
  },
  groupImportBtnDisabled: { opacity: 0.45 },
  groupImportBtnText: { fontFamily: 'Manrope_700Bold', fontSize: 15, color: palette.background },
  loadingOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'center', padding: 20 },
  loadingCard: {
    backgroundColor: palette.surfaceContainerHigh,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  loadingSpinner: { marginBottom: 14 },
  loadingTitle: {
    fontFamily: 'Manrope_700Bold',
    fontSize: 18,
    color: palette.onSurface,
    textAlign: 'center',
    marginBottom: 8,
  },
  loadingSubTitle: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: palette.onSurfaceVariant,
    textAlign: 'center',
    lineHeight: 18,
  },
  hybridReviewScroll: { flexGrow: 1, justifyContent: 'center', padding: 16 },
  hybridReviewSummaryBox: {
    backgroundColor: palette.surfaceContainer,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    padding: 12,
    marginBottom: 12,
    gap: 4,
  },
  hybridReviewSummaryTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 11,
    color: palette.onSurfaceVariant,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: 4,
  },
  hybridReviewSummaryLine: {
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 14,
    color: palette.onSurface,
    lineHeight: 20,
  },
  hybridReviewMeta: {
    fontFamily: 'Inter_400Regular',
    fontSize: 13,
    color: palette.onSurfaceVariant,
    lineHeight: 20,
    marginBottom: 10,
  },
  hybridReviewHint: {
    fontFamily: 'Inter_400Regular',
    fontSize: 12,
    color: palette.onSurfaceVariant,
    marginBottom: 12,
    lineHeight: 17,
  },
  hybridPatternRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  hybridPatternSectionTitle: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 14,
    color: palette.onSurface,
    marginBottom: 4,
  },
  hybridPatternFallbackLabel: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    color: palette.onSurfaceVariant,
    marginBottom: 8,
  },
  hybridPresetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  hybridPresetChip: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    backgroundColor: palette.surfaceContainer,
  },
  hybridPresetChipOn: { borderColor: palette.primary, backgroundColor: 'rgba(59,130,246,0.18)' },
  hybridPresetChipText: { fontFamily: 'Inter_500Medium', fontSize: 11, color: palette.onSurfaceVariant },
  hybridPresetChipTextOn: { color: palette.primary },
  hybridPatternLabel: { fontFamily: 'Inter_600SemiBold', fontSize: 13, color: palette.onSurface, width: 72 },
  hybridPatternSub: { fontFamily: 'Inter_400Regular', fontSize: 11, color: palette.onSurfaceVariant },
  hybridPatternInput: {
    width: 44,
    textAlign: 'center',
    backgroundColor: palette.surfaceContainer,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    color: palette.onSurface,
    borderRadius: 8,
    paddingVertical: 6,
    fontFamily: 'Inter_500Medium',
  },
  hybridReviewWarn: {
    fontFamily: 'Inter_600SemiBold',
    fontSize: 12,
    color: '#f59e0b',
    marginBottom: 8,
    lineHeight: 17,
  },
  hybridAnchorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  hybridStartInput: {
    flex: 1,
    backgroundColor: palette.surfaceContainer,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    color: palette.onSurface,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    fontFamily: 'Inter_500Medium',
    fontSize: 14,
  },
  hybridShiftPickRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  hybridShiftPickBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    alignItems: 'center',
    backgroundColor: palette.surfaceContainer,
  },
  hybridShiftPickBtnOn: { borderColor: palette.primary, backgroundColor: 'rgba(59,130,246,0.15)' },
  hybridShiftPickText: { fontFamily: 'Inter_500Medium', fontSize: 11, color: palette.onSurfaceVariant },
  hybridShiftPickTextOn: { color: palette.primary, fontFamily: 'Inter_600SemiBold' },
  hybridSegShiftRow: { flexDirection: 'row', gap: 4, width: 72 },
  hybridSegShiftBtn: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    alignItems: 'center',
    backgroundColor: palette.surfaceContainer,
  },
  hybridSegShiftBtnOn: { borderColor: palette.primary, backgroundColor: 'rgba(59,130,246,0.15)' },
  hybridSegShiftText: { fontFamily: 'Inter_500Medium', fontSize: 11, color: palette.onSurfaceVariant },
  hybridSegShiftTextOn: { color: palette.primary, fontFamily: 'Inter_600SemiBold' },
  hybridSamstagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  hybridSamstagCheck: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
    backgroundColor: palette.surfaceContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hybridSamstagCheckOn: { borderColor: palette.primary, backgroundColor: 'rgba(59,130,246,0.2)' },
  hybridSamstagCheckDisabled: { opacity: 0.4 },
  hybridSamstagCheckMark: { color: palette.primary, fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  hybridSamstagLabel: { fontFamily: 'Inter_500Medium', fontSize: 13, color: palette.onSurface, flex: 1 },
  hybridSamstagLabelDisabled: { color: palette.onSurfaceVariant, opacity: 0.6 },
  holidayChipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  holidayChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 20,
    backgroundColor: 'rgba(255,183,134,0.2)',
    borderWidth: 1,
    borderColor: 'rgba(255,183,134,0.45)',
  },
  holidayChipSymbol: { fontFamily: 'Inter_700Bold', fontSize: 12, color: '#ffb786' },
  holidayChipDate: { fontFamily: 'Inter_500Medium', fontSize: 12, color: palette.onSurface },
});
