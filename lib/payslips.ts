import AsyncStorage from '@react-native-async-storage/async-storage';

export const STORAGE_PAYSLIPS = '@payslips';

export type PayslipLohnartRow = {
  kennzahl: string;
  mm_jj_text?: string;
  stunden_text?: string;
  satz_text?: string;
  betrag_text?: string;
};

export type PayslipScanPayload = {
  monat: string | null;
  netto: number | null;
  zahlbetrag: number | null;
  tarifurlaub_anspruch: number | null;
  tarifurlaub_rest: number | null;
  freistellungstage_anspruch: number | null;
  freistellungstage_rest: number | null;
  stunden_0401?: number | null;
  mehrarbeit_stunden?: number | null;
  lohnarten?: PayslipLohnartRow[];
  auditHinweis?: string | null;
  auditStatus?: string | null;
};

export type PayslipStored = PayslipScanPayload & {
  id: string;
  scannedAt: string;
};

export function fmtEuroDe(n: number | null | undefined): string {
  if (n == null || typeof n !== 'number' || !isFinite(n)) return '—';
  return n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

export function tarifurlaubGenommen(p: PayslipScanPayload): number | null {
  const a = p.tarifurlaub_anspruch;
  const r = p.tarifurlaub_rest;
  if (a == null || r == null || !isFinite(a) || !isFinite(r)) return null;
  return Math.max(0, Math.round(a - r));
}

export function parsePayslipMonthYear(
  monat: string | null | undefined
): { year: number; month: number } | null {
  if (!monat) return null;
  const s = String(monat).toLowerCase();
  const months = [
    'januar',
    'februar',
    'märz',
    'april',
    'mai',
    'juni',
    'juli',
    'august',
    'september',
    'oktober',
    'november',
    'dezember',
  ];
  let month = months.findIndex(function (name) {
    return s.indexOf(name) >= 0;
  });
  if (month < 0 && (s.indexOf('maerz') >= 0 || s.indexOf('mrz') >= 0)) month = 2;
  const yearMatch = s.match(/\b(20\d{2})\b/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : NaN;
  if (month < 0 || !Number.isFinite(year)) return null;
  return { year, month: month + 1 };
}

export type PayslipRecord = {
  id: string;
  month: string;
  gross: number;
  net: number;
  hours?: number;
  notes?: string;
  createdAt: string;
};

export async function loadPayslips(): Promise<PayslipRecord[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_PAYSLIPS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function savePayslip(record: PayslipRecord): Promise<PayslipRecord[]> {
  const list = await loadPayslips();
  const next = [record, ...list.filter((item) => item.id !== record.id)];
  await AsyncStorage.setItem(STORAGE_PAYSLIPS, JSON.stringify(next));
  return next;
}
