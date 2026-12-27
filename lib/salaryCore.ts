import { parseGermanFloat } from './salaryUtils';

export { parseGermanFloat };

export type SonderzahlungEntry = {
  name: string;
  monat: number;
  monat_name: string;
  betrag: number;
  prozent: number;
};

export type SalaryConfig = {
  stundenlohn: number;
  monatsstunden: number;
  fruehZuschlagPct: number;
  spaetZuschlagPct: number;
  nachtZuschlagPct: number;
  sonntagZuschlagPct: number;
  feiertagZuschlagPct: number;
  steuerklasse: number;
  kirchensteuer: boolean;
  sonderzahlungen: SonderzahlungEntry[];
};

export const DEFAULT_SALARY_CONFIG: SalaryConfig = {
  stundenlohn: 22.5,
  monatsstunden: 160,
  fruehZuschlagPct: 0,
  spaetZuschlagPct: 15,
  nachtZuschlagPct: 25,
  sonntagZuschlagPct: 50,
  feiertagZuschlagPct: 100,
  steuerklasse: 1,
  kirchensteuer: false,
  sonderzahlungen: [],
};

export function estimateMonthlyGross(
  counts: {
    F: number;
    S: number;
    N: number;
    HOLIDAY?: number;
    sundayShifts?: number;
    holidayWorkShifts?: number;
  },
  config: SalaryConfig,
  month?: number
): {
  basePay: number;
  shiftBonus: number;
  sundayBonus: number;
  holidayBonus: number;
  specialPay: number;
  grossTotal: number;
  netEstimate: number;
} {
  const hoursPerShift = 8;
  const fHours = counts.F * hoursPerShift;
  const sHours = counts.S * hoursPerShift;
  const nHours = counts.N * hoursPerShift;
  const totalHours = fHours + sHours + nHours;
  const sundayHours = (counts.sundayShifts || 0) * hoursPerShift;
  const holidayWorkHours = (counts.holidayWorkShifts || 0) * hoursPerShift;

  const basePay = totalHours * config.stundenlohn;
  const sundayBonus = sundayHours * config.stundenlohn * (config.sonntagZuschlagPct / 100);
  const holidayBonus = holidayWorkHours * config.stundenlohn * (config.feiertagZuschlagPct / 100);
  const shiftBonus =
    fHours * config.stundenlohn * (config.fruehZuschlagPct / 100) +
    sHours * config.stundenlohn * (config.spaetZuschlagPct / 100) +
    nHours * config.stundenlohn * (config.nachtZuschlagPct / 100) +
    sundayBonus +
    holidayBonus;

  let specialPay = 0;
  if (month && Array.isArray(config.sonderzahlungen)) {
    for (const s of config.sonderzahlungen) {
      if (s.monat === month) {
        specialPay += s.prozent > 0 ? basePay * (s.prozent / 100) : s.betrag || 0;
      }
    }
  }

  const grossTotal = basePay + shiftBonus + specialPay;
  const taxRate = config.steuerklasse === 3 ? 0.24 : config.steuerklasse === 5 ? 0.38 : 0.31;
  const churchRate = config.kirchensteuer ? 0.02 : 0;
  const netEstimate = Math.max(0, grossTotal * (1 - taxRate - churchRate));

  return { basePay, shiftBonus, sundayBonus, holidayBonus, specialPay, grossTotal, netEstimate };
}

/** Kompatibilität für wiederhergestellte KI-/OCR-Module. */
export const STORAGE_CONFIG = '@salary_config';

export type SalaryConfigStored = {
  stundensatz: number;
  monatsstunden: number;
  zuschl_12_5: number;
  zuschl_20: number;
  zuschl_urlaub: number;
  zuschl_feiertag: number;
  vb_ueberweisung: number;
  setupDone: boolean;
  setupDatum: string;
  zettel_std_0401?: number;
  auszahlung_brutto_faktor?: number;
};

export const STUNDEN_PRO_SCHICHT = 8;
export const SALARY_KALIB_FAKTOR_MIN = 0.45;
export const SALARY_KALIB_FAKTOR_MAX = 0.93;

export function zuschlagRateProStunde(
  betragMonat: number,
  stundenAusZuschlagszeile: number,
  monatsstundenFallback: number
): number {
  const denom =
    stundenAusZuschlagszeile > 0
      ? stundenAusZuschlagszeile
      : monatsstundenFallback > 0
        ? monatsstundenFallback
        : 0;
  if (denom <= 0 || betragMonat <= 0) return 0;
  return betragMonat / denom;
}

export function vormonat(year: number, month1to12: number): { y: number; m: number; key: string } {
  let y = year;
  let m = month1to12 - 1;
  if (m < 1) {
    m = 12;
    y = year - 1;
  }
  const key = y + '-' + String(m).padStart(2, '0');
  return { y, m, key };
}
