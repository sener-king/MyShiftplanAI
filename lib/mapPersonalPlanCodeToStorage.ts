/**
 * Persönlicher Jahresplan (eine Zeile pro Monat, Tage 1–31 als Spalten).
 *
 * Kontext „persoenlich“: grünes **F** = Arbeitsfrei → Storage-Key **FREE** (nicht Frühschicht **F**).
 * Gruppen-Hybridplan: **F** = Frühschicht — nur in buildPlanFromGroupResult / shiftCalculator.
 */

const PERSONAL_CODE_MAP: Record<string, string> = {
  F: 'FREE',
  FREI: 'FREE',
  FREE: 'FREE',
  ARBEITSFREI: 'FREE',
  '-': 'FREE',
  G: 'AZV',
  Z: 'AZV',
  AZV: 'AZV',
  A: 'AZV',
  T: 'TU',
  TU: 'TU',
  U: 'VACATION',
  URLAUB: 'VACATION',
  VACATION: 'VACATION',
  TV: 'TV',
  K: 'K',
  KA: 'K',
  O: 'O',
  FN: 'O',
  '0': 'O',
  NS: 'NS',
  NN: 'NS',
  '*': 'HOLIDAY',
  FT: 'HOLIDAY',
  '*F': 'HOLIDAY',
  '★F': 'HOLIDAY',
  'F*': 'HOLIDAY',
  FEIERTAG: 'HOLIDAY',
  HOLIDAY: 'HOLIDAY',
  WE: 'WE',
  WOCHENENDE: 'WE',
  TAG: 'TAG',
  MTV: 'MTV',
  MA: 'MA',
};

/** Persönlicher Plan: nur markierte Sonder-Tage (~80–150/Jahr), nicht 365. */
export const MAX_PERSONAL_PLAN_CELLS = 200;
export const MAX_PERSONAL_ROTATION_CODES = 30;
export const MAX_PERSONAL_YEAR_FILL_RATIO = 0.5;

export const PERSONAL_PLAN_REJECT_HINT =
  'Persönlicher Plan: nur markierte Tage (F, T, Urlaub, Feiertag). Leere Zellen = Arbeit — nicht eintragen.';

/** N/S/F-Frühschicht-Kürzel im Persönlichen Plan → Halluzination oder Gruppenplan. */
const PERSONAL_BLOCKED_CODES = new Set(['N', 'S']);

export function mapPersonalPlanCodeToStorage(code: string | null | undefined): string | null {
  const raw = String(code ?? '').trim();
  if (!raw) return null;
  const u = raw.toUpperCase().replace(/\s+/g, '');
  if (!u) return null;
  if (PERSONAL_BLOCKED_CODES.has(u)) return null;
  if (PERSONAL_CODE_MAP[u]) return PERSONAL_CODE_MAP[u];
  if (u.length <= 8 && /^[A-Z0-9+*-]+$/.test(u)) return u;
  return null;
}

export function countPersonalPlanRotationCodes(
  monate: Record<string, Record<string, unknown>>,
): number {
  let n = 0;
  for (const monthVal of Object.values(monate || {})) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    for (const code of Object.values(monthVal)) {
      const u = String(code ?? '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '');
      if (u === 'N' || u === 'S') n++;
    }
  }
  return n;
}

export function validatePersonalPlanExtract(
  monate: Record<string, Record<string, unknown>>,
): void {
  const total = countPersonalPlanMonthCells(monate);
  if (total === 0) {
    throw new Error('PERSONAL_PLAN_EMPTY');
  }
  if (total > MAX_PERSONAL_PLAN_CELLS) {
    throw new Error('PERSONAL_PLAN_TOO_MANY');
  }
  if (total > 365 * MAX_PERSONAL_YEAR_FILL_RATIO) {
    throw new Error('PERSONAL_PLAN_OVERFILLED');
  }
  const rot = countPersonalPlanRotationCodes(monate);
  if (rot > MAX_PERSONAL_ROTATION_CODES) {
    throw new Error('PERSONAL_PLAN_ROTATION');
  }
}

export function countPersonalPlanMonthCells(monate: Record<string, Record<string, unknown>>): number {
  let n = 0;
  for (const monthVal of Object.values(monate || {})) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    n += Object.keys(monthVal).length;
  }
  return n;
}
