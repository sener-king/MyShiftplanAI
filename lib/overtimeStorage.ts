import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ShiftPlanMap } from './shiftPlanStorage';

export const STORAGE_OVERTIME_MAP = '@overtime_entries';
export const STORAGE_TIME_ACCOUNT_CONFIG = '@time_account_config';

export type OvertimeEntry = {
  date: string;
  hours: number;
  note?: string;
};

export type OvertimeMap = Record<string, OvertimeEntry>;

export type TimeAccountConfig = {
  initialMinusHours: number;
  initialPlusHours: number;
  hoursPerShift: number;
  overtimeReducesMinus: boolean;
};

export const DEFAULT_TIME_ACCOUNT_CONFIG: TimeAccountConfig = {
  initialMinusHours: 0,
  initialPlusHours: 0,
  hoursPerShift: 8,
  overtimeReducesMinus: false,
};

export async function loadOvertimeMap(): Promise<OvertimeMap> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_OVERTIME_MAP);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as OvertimeMap;
  } catch {
    return {};
  }
}

export async function saveOvertimeEntry(
  dateKey: string,
  hours: number,
  note?: string
): Promise<OvertimeMap> {
  const map = await loadOvertimeMap();
  const next = { ...map };
  if (!Number.isFinite(hours) || hours <= 0) {
    delete next[dateKey];
  } else {
    next[dateKey] = {
      date: dateKey,
      hours: Math.round(hours * 100) / 100,
      note: note?.trim() || undefined,
    };
  }
  await AsyncStorage.setItem(STORAGE_OVERTIME_MAP, JSON.stringify(next));
  return next;
}

export async function removeOvertimeEntry(dateKey: string): Promise<OvertimeMap> {
  const map = await loadOvertimeMap();
  const next = { ...map };
  delete next[dateKey];
  await AsyncStorage.setItem(STORAGE_OVERTIME_MAP, JSON.stringify(next));
  return next;
}

export async function loadTimeAccountConfig(): Promise<TimeAccountConfig> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_TIME_ACCOUNT_CONFIG);
    if (!raw) return DEFAULT_TIME_ACCOUNT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<TimeAccountConfig>;
    return {
      initialMinusHours:
        typeof parsed.initialMinusHours === 'number' && Number.isFinite(parsed.initialMinusHours)
          ? Math.max(0, parsed.initialMinusHours)
          : 0,
      initialPlusHours:
        typeof parsed.initialPlusHours === 'number' && Number.isFinite(parsed.initialPlusHours)
          ? Math.max(0, parsed.initialPlusHours)
          : 0,
      hoursPerShift:
        typeof parsed.hoursPerShift === 'number' && parsed.hoursPerShift > 0
          ? parsed.hoursPerShift
          : 8,
      overtimeReducesMinus:
        typeof parsed.overtimeReducesMinus === 'boolean' ? parsed.overtimeReducesMinus : false,
    };
  } catch {
    return DEFAULT_TIME_ACCOUNT_CONFIG;
  }
}

export async function saveTimeAccountConfig(cfg: TimeAccountConfig): Promise<TimeAccountConfig> {
  const clean: TimeAccountConfig = {
    initialMinusHours: Math.max(0, Math.round(cfg.initialMinusHours * 100) / 100),
    initialPlusHours: Math.max(0, Math.round(cfg.initialPlusHours * 100) / 100),
    hoursPerShift: cfg.hoursPerShift > 0 ? Math.round(cfg.hoursPerShift * 100) / 100 : 8,
    overtimeReducesMinus: cfg.overtimeReducesMinus === true,
  };
  await AsyncStorage.setItem(STORAGE_TIME_ACCOUNT_CONFIG, JSON.stringify(clean));
  return clean;
}

export type TimeAccountSummary = {
  minusDays: number;
  minusReducedHours: number;
  minusRemainingHours: number;
  plusShiftDays: number;
  plusShiftHours: number;
  overtimeHours: number;
  overtimeAppliedToMinus: number;
  plusTotalHours: number;
};

export function computeTimeAccounts(
  plan: ShiftPlanMap,
  overtimeMap: OvertimeMap,
  config: TimeAccountConfig,
  year: number
): TimeAccountSummary {
  const prefix = `${year}-`;
  let minusDays = 0;
  let plusShiftDays = 0;

  for (const [dateKey, code] of Object.entries(plan)) {
    if (!dateKey.startsWith(prefix)) continue;
    if (code === 'MINUS') minusDays++;
    else if (code === 'PLUS') plusShiftDays++;
  }

  let overtimeHours = 0;
  for (const entry of Object.values(overtimeMap)) {
    if (!entry.date.startsWith(prefix) || entry.hours <= 0) continue;
    overtimeHours += entry.hours;
  }

  const minusShiftReduced = minusDays * config.hoursPerShift;
  const plusShiftHours = plusShiftDays * config.hoursPerShift;
  const workedExtra = overtimeHours + plusShiftHours;

  const afterMinusShift = Math.max(0, config.initialMinusHours - minusShiftReduced);
  const overtimeAppliedToMinus = config.overtimeReducesMinus
    ? Math.min(afterMinusShift, workedExtra)
    : 0;

  const minusReducedHours = minusShiftReduced + overtimeAppliedToMinus;
  const minusRemainingHours = Math.max(0, config.initialMinusHours - minusReducedHours);
  const remainingExtraForPlus = workedExtra - overtimeAppliedToMinus;
  const plusTotalHours = config.initialPlusHours + remainingExtraForPlus;

  return {
    minusDays,
    minusReducedHours,
    minusRemainingHours,
    plusShiftDays,
    plusShiftHours,
    overtimeHours,
    overtimeAppliedToMinus,
    plusTotalHours,
  };
}
