/**
 * Deterministischer Lohn-Audit: Schichtplan vs. extrahierte Abrechnungsdaten (keine KI-Mathematik).
 * Wiederherstellung der früheren Lohncheck-Logik: 0401 vs. Planstunden, Mehrarbeit vs. eingetragene Überstunden.
 */

import type { OvertimeMap } from './overtimeStorage';
import { parseEuroFloat } from './salaryUtils';

export type PayrollAuditExtractInput = {
  /** Summe Std./Anz. aus Kennzahl 0401 (Monatslohn-Zeile), wie extrahiert */
  stundenKennzahl0401: number;
};

export type MehrarbeitRegel = 'gleicher_monat' | 'naechster_monat';

export const STORAGE_MEHRARBEIT_REGELUNG = 'mehrarbeit_regelung';
export const STORAGE_MEHRARBEIT_STICHTAG = 'mehrarbeit_stichtag';
/** MGB zahlt Mehrarbeit typischerweise auf der Folgemonats-Abrechnung (siehe z. B. Dezember-Zettel mit 11/26). */
export const DEFAULT_MEHRARBEIT_REGELUNG: MehrarbeitRegel = 'naechster_monat';
export const DEFAULT_MEHRARBEIT_STICHTAG = 25;

export const MEHRARBEIT_KENNZAHLEN = ['2100', '2115', '2129', '2132'] as const;

export type MehrarbeitEintrag = {
  dateKey: string;
  day: number;
  stunden: number;
  expectedInSelectedMonth: boolean;
  expectedMonth: number;
  expectedYear: number;
  source: 'plan' | 'overtime';
};

export type PayslipPlanAudit = {
  year: number;
  month: number;
  planArbeitStunden: number;
  arbeitstagePlan: number;
  abrechnungStunden0401: number | null;
  stundenWarnung: string | null;
  overtimeEntries: MehrarbeitEintrag[];
  expectedOvertimeHours: number;
  paidOvertimeHours: number | null;
  missingOvertimeHours: number | null;
  overtimeStatus: 'ok' | 'missing' | 'extra' | 'unknown' | 'no_plan';
  overtimeHinweis: string;
  deferredOvertimeHours: number;
  deferredHinweis: string | null;
  hasPlan: boolean;
};

export type PayrollAuditResult = {
  planArbeitStunden: number;
  abrechnungStunden0401: number;
  differenz: number;
  warnung: string | null;
  /** Kurzinfo MGB-A: KZ 1205 / 1215 vs. Plan-Codes */
  mgbZulagenHinweis: string;
  /** Gezählte Arbeitstage (F/S/N/M) im Monat */
  arbeitstagePlan: number;
};

/** Kurzinfo für UI (MGB-A Schichtzuschläge). */
export const PAYROLL_AUDIT_MGB_HINWEIS =
  'MGB-A (Info): KZ 1205 (12,5 %) = Plan-Tage Früh (F) + Mittag (M/MA); KZ 1215 (20 %) = Spät (S) + Nacht (N). Berechnung in der App.';

/** Arbeitstage mit voller Schichtdauer (für 0401-Vergleich: F, S, N, M, MA). */
const PLAN_ARBEIT_TAGS = new Set(['F', 'TAG', 'S', 'N', 'M', 'MA']);

function monatPrefix(year: number, month1to12: number): string {
  const m = month1to12 < 10 ? '0' + month1to12 : '' + month1to12;
  return year + '-' + m;
}

/** Anzahl Kalendertage im Monat mit genau diesem Schicht-Kürzel (z. B. "M"). */
export function countSchichtTageImMonat(
  plan: Record<string, string>,
  year: number,
  month1to12: number,
  schichtCode: string
): number {
  const prefix = monatPrefix(year, month1to12);
  let n = 0;
  for (const [key, schicht] of Object.entries(plan)) {
    if (!key.startsWith(prefix)) continue;
    if (schicht === schichtCode) n += 1;
  }
  return n;
}

/**
 * Summiert geleistete Plan-Stunden im Kalendermonat (nur F, S, N, M × Std./Tag).
 */
export function countPlanArbeitstunden(
  plan: Record<string, string>,
  year: number,
  month1to12: number,
  stundenProArbeitstag: number
): { stunden: number; tage: number } {
  const prefix = monatPrefix(year, month1to12);
  let tage = 0;
  for (const [key, schicht] of Object.entries(plan)) {
    if (!key.startsWith(prefix)) continue;
    if (PLAN_ARBEIT_TAGS.has(schicht)) tage += 1;
  }
  return { stunden: tage * stundenProArbeitstag, tage };
}

/**
 * Vergleicht Schichtplan-Arbeitsstunden mit Abrechnungs-Stunden (0401).
 */
export function performPayrollAudit(
  plan: Record<string, string>,
  extracted: PayrollAuditExtractInput,
  year: number,
  month1to12: number,
  stundenProArbeitstag = 8
): PayrollAuditResult {
  const { stunden: planArbeitStunden, tage: arbeitstagePlan } = countPlanArbeitstunden(
    plan,
    year,
    month1to12,
    stundenProArbeitstag
  );
  const abr = Number.isFinite(extracted.stundenKennzahl0401) ? extracted.stundenKennzahl0401 : 0;
  const differenz = planArbeitStunden - abr;
  let warnung: string | null = null;
  if (Number.isFinite(abr) && Math.abs(differenz) > 0.1) {
    warnung =
      'Abweichung: ' +
      planArbeitStunden.toFixed(1).replace(/\.0$/, '') +
      ' Std. (Plan) vs. ' +
      abr.toFixed(1).replace(/\.0$/, '') +
      ' Std. (Zettel 0401).';
  }
  return {
    planArbeitStunden,
    abrechnungStunden0401: abr,
    differenz,
    warnung,
    mgbZulagenHinweis: PAYROLL_AUDIT_MGB_HINWEIS,
    arbeitstagePlan,
  };
}

function pad2(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function nextMonthYear(year: number, month1to12: number): { year: number; month: number } {
  if (month1to12 === 12) return { year: year + 1, month: 1 };
  return { year, month: month1to12 + 1 };
}

function prevMonthYear(year: number, month1to12: number): { year: number; month: number } {
  if (month1to12 === 1) return { year: year - 1, month: 12 };
  return { year, month: month1to12 - 1 };
}

function parseDayFromDateKey(dateKey: string): number {
  const parts = String(dateKey).split('-');
  const d = parseInt(parts[2] || '', 10);
  return Number.isFinite(d) ? d : 0;
}

function expectedPayMonth(
  year: number,
  month1to12: number,
  day: number,
  regelung: MehrarbeitRegel,
  stichtag: number
): { year: number; month: number } {
  if (regelung === 'naechster_monat' || day >= stichtag) {
    return nextMonthYear(year, month1to12);
  }
  return { year, month: month1to12 };
}

/**
 * Alte Lohncheck-Hilfe: MA/PLUS im Plan plus eingetragene Überstunden eines Monats,
 * inkl. Stichtag (ab Tag 25 bzw. Folgemonat).
 */
export function collectMehrarbeitForMonth(
  year: number,
  month1to12: number,
  plan: Record<string, string>,
  overtimeMap: OvertimeMap,
  regelung: MehrarbeitRegel,
  stichtag: number,
  hoursPerShift = 8
): MehrarbeitEintrag[] {
  const monthKey = year + '-' + pad2(month1to12);
  const byDate = new Map<string, MehrarbeitEintrag>();

  Object.entries(plan).forEach(function ([dateKey, shift]) {
    if (!dateKey.startsWith(monthKey)) return;
    if (shift !== 'MA' && shift !== 'PLUS') return;
    const d = parseDayFromDateKey(dateKey);
    if (!(d > 0)) return;
    const expected = expectedPayMonth(year, month1to12, d, regelung, stichtag);
    byDate.set(dateKey, {
      dateKey,
      day: d,
      stunden: hoursPerShift,
      expectedInSelectedMonth: expected.year === year && expected.month === month1to12,
      expectedMonth: expected.month,
      expectedYear: expected.year,
      source: 'plan',
    });
  });

  Object.values(overtimeMap).forEach(function (entry) {
    if (!entry?.date?.startsWith(monthKey) || !(entry.hours > 0)) return;
    const d = parseDayFromDateKey(entry.date);
    if (!(d > 0)) return;
    const expected = expectedPayMonth(year, month1to12, d, regelung, stichtag);
    byDate.set(entry.date, {
      dateKey: entry.date,
      day: d,
      stunden: Math.round(entry.hours * 100) / 100,
      expectedInSelectedMonth: expected.year === year && expected.month === month1to12,
      expectedMonth: expected.month,
      expectedYear: expected.year,
      source: 'overtime',
    });
  });

  return Array.from(byDate.values()).sort(function (a, b) {
    return a.dateKey.localeCompare(b.dateKey);
  });
}

function kzFromRow(row: unknown): string {
  if (!row || typeof row !== 'object') return '';
  const o = row as Record<string, unknown>;
  return String(o.kennzahl ?? o.kz ?? o.Kennz ?? '')
    .replace(/[^\d]/g, '')
    .trim();
}

function hoursFromRow(row: unknown): number {
  if (!row || typeof row !== 'object') return 0;
  const o = row as Record<string, unknown>;
  const raw = o.stunden_text ?? o.stunden ?? o.anzahl_stunden ?? o['Std./Anz.'] ?? o.std;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const n = parseEuroFloat(String(raw ?? ''));
  return Number.isFinite(n) ? n : 0;
}

/** Summe der Mehrarbeitsstunden (2100/2115/2129/2132) aus den Lohnartenzeilen. */
export function sumMehrarbeitHoursFromLohnarten(rows: unknown): number {
  if (!Array.isArray(rows)) return 0;
  let sum = 0;
  for (const row of rows) {
    const kz = kzFromRow(row);
    if (!(MEHRARBEIT_KENNZAHLEN as readonly string[]).includes(kz)) continue;
    const h = hoursFromRow(row);
    if (h > 0) sum += h;
  }
  return Math.round(sum * 100) / 100;
}

export function hoursKennzahl0401FromLohnarten(rows: unknown): number {
  if (!Array.isArray(rows)) return 0;
  let sum = 0;
  for (const row of rows) {
    if (kzFromRow(row) !== '0401') continue;
    const h = hoursFromRow(row);
    if (h > 0) sum += h;
  }
  return Math.round(sum * 100) / 100;
}

function fmtH(n: number): string {
  return n.toLocaleString('de-DE', { maximumFractionDigits: 2 });
}

/**
 * Vergleicht einen gescannten Lohnzettel mit Schichtplan und eingetragenen Überstunden.
 * Mehrarbeit des Vormonats wird gegen die auf dem Zettel bezahlten MA-Stunden gehalten.
 */
export function auditPayslipAgainstPlan(input: {
  plan: Record<string, string>;
  overtimeMap: OvertimeMap;
  year: number;
  month: number;
  stunden0401: number | null;
  mehrarbeitStunden: number | null;
  regelung?: MehrarbeitRegel;
  stichtag?: number;
  hoursPerShift?: number;
}): PayslipPlanAudit {
  const regelung = input.regelung ?? DEFAULT_MEHRARBEIT_REGELUNG;
  const stichtag = input.stichtag ?? DEFAULT_MEHRARBEIT_STICHTAG;
  const hoursPerShift = input.hoursPerShift ?? 8;
  const prefix = input.year + '-' + pad2(input.month);
  const hasPlan = Object.keys(input.plan).some(function (k) {
    return k.startsWith(prefix);
  });

  const planAudit = performPayrollAudit(
    input.plan,
    { stundenKennzahl0401: input.stunden0401 ?? 0 },
    input.year,
    input.month,
    hoursPerShift
  );

  const prev = prevMonthYear(input.year, input.month);
  const currentEntries = collectMehrarbeitForMonth(
    input.year,
    input.month,
    input.plan,
    input.overtimeMap,
    regelung,
    stichtag,
    hoursPerShift
  );
  const prevEntries = collectMehrarbeitForMonth(
    prev.year,
    prev.month,
    input.plan,
    input.overtimeMap,
    regelung,
    stichtag,
    hoursPerShift
  );

  const expectedOnThisPayslip = [...prevEntries, ...currentEntries].filter(function (e) {
    return e.expectedYear === input.year && e.expectedMonth === input.month;
  });
  const deferred = currentEntries.filter(function (e) {
    return !(e.expectedYear === input.year && e.expectedMonth === input.month);
  });

  const expectedOvertimeHours = Math.round(
    expectedOnThisPayslip.reduce(function (s, e) {
      return s + e.stunden;
    }, 0) * 100
  ) / 100;
  const deferredOvertimeHours = Math.round(
    deferred.reduce(function (s, e) {
      return s + e.stunden;
    }, 0) * 100
  ) / 100;

  const paid = input.mehrarbeitStunden;
  let overtimeStatus: PayslipPlanAudit['overtimeStatus'] = 'unknown';
  let missingOvertimeHours: number | null = null;
  let overtimeHinweis = 'Überstunden konnten nicht gegen den Zettel geprüft werden.';

  if (!hasPlan && expectedOvertimeHours <= 0) {
    overtimeStatus = 'no_plan';
    overtimeHinweis =
      'Kein Schichtplan für diesen Monat. Bitte zuerst den Plan importieren und Überstunden eintragen.';
  } else if (paid == null || !Number.isFinite(paid)) {
    overtimeStatus = 'unknown';
    overtimeHinweis =
      expectedOvertimeHours > 0
        ? 'Auf dem Zettel wurden keine Mehrarbeitsstunden erkannt. Eingetragen/erwartet: ' +
          fmtH(expectedOvertimeHours) +
          ' h.'
        : 'Keine Mehrarbeit auf dem Zettel und keine Überstunden für diese Abrechnung eingetragen.';
  } else {
    const diff = Math.round((expectedOvertimeHours - paid) * 100) / 100;
    missingOvertimeHours = diff;
    if (Math.abs(diff) <= 0.15) {
      overtimeStatus = 'ok';
      overtimeHinweis =
        'Überstunden stimmen: ' +
        fmtH(expectedOvertimeHours) +
        ' h erwartet, ' +
        fmtH(paid) +
        ' h bezahlt.';
    } else if (diff > 0.15) {
      overtimeStatus = 'missing';
      overtimeHinweis =
        'Fehlende Überstunden: ' +
        fmtH(expectedOvertimeHours) +
        ' h erwartet, nur ' +
        fmtH(paid) +
        ' h bezahlt (' +
        fmtH(diff) +
        ' h fehlen).';
    } else {
      overtimeStatus = 'extra';
      overtimeHinweis =
        'Auf dem Zettel stehen ' +
        fmtH(paid) +
        ' h Mehrarbeit, erwartet waren ' +
        fmtH(expectedOvertimeHours) +
        ' h.';
    }
  }

  const next = nextMonthYear(input.year, input.month);
  const deferredHinweis =
    deferredOvertimeHours > 0
      ? 'Überstunden dieses Monats (' +
        fmtH(deferredOvertimeHours) +
        ' h) erscheinen erst in der Abrechnung ' +
        pad2(next.month) +
        '/' +
        next.year +
        '.'
      : null;

  return {
    year: input.year,
    month: input.month,
    planArbeitStunden: planAudit.planArbeitStunden,
    arbeitstagePlan: planAudit.arbeitstagePlan,
    abrechnungStunden0401: input.stunden0401,
    stundenWarnung: hasPlan ? planAudit.warnung : 'Kein Schichtplan für diesen Monat geladen.',
    overtimeEntries: expectedOnThisPayslip,
    expectedOvertimeHours,
    paidOvertimeHours: paid,
    missingOvertimeHours,
    overtimeStatus,
    overtimeHinweis,
    deferredOvertimeHours,
    deferredHinweis,
    hasPlan,
  };
}
