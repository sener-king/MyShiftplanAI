import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_ONBOARDING_SEEN } from './appMode';
import { STORAGE_OVERTIME_MAP, STORAGE_TIME_ACCOUNT_CONFIG } from './overtimeStorage';
import { STORAGE_PAYSLIPS } from './payslips';
import { STORAGE_SHIFT_PLAN, STORAGE_SHIFT_PLAN_DISCLAIMER_SEEN, STORAGE_SHIFT_PLAN_LAST_UPDATED } from './shiftPlanStorage';
import { STORAGE_SHIFT_PLAN_LEGEND } from './shiftPlanLegend';
import { STORAGE_HOLIDAY_REGION } from './holidayRegion';
import { STORAGE_CUSTOM_SHIFT_COLORS } from './shiftColorsStorage';
import { STORAGE_CONFIG } from './salaryCore';
import { STORAGE_SKIP_PRESET_2027 } from './presetShiftPlan2027';
import { STORAGE_MEHRARBEIT_REGELUNG, STORAGE_MEHRARBEIT_STICHTAG } from './payrollAudit';

const EXTRA_KEYS = [
  '@shift_group',
  '@vacations',
  '@settings',
  '@onboarding_import_done',
  STORAGE_ONBOARDING_SEEN,
  STORAGE_SHIFT_PLAN,
  STORAGE_SHIFT_PLAN_LAST_UPDATED,
  STORAGE_SHIFT_PLAN_DISCLAIMER_SEEN,
  STORAGE_SHIFT_PLAN_LEGEND,
  STORAGE_HOLIDAY_REGION,
  STORAGE_CUSTOM_SHIFT_COLORS,
  STORAGE_PAYSLIPS,
  STORAGE_OVERTIME_MAP,
  STORAGE_TIME_ACCOUNT_CONFIG,
  STORAGE_CONFIG,
  STORAGE_MEHRARBEIT_REGELUNG,
  STORAGE_MEHRARBEIT_STICHTAG,
];

/** Löscht Testdaten, behält Theme und API-Key. Verhindert das automatische Nachladen des 2027-Plans. */
export async function clearAllAppData(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  const salaryMonthKeys = keys.filter(function (k) {
    return k.startsWith('salary_') || k.startsWith('lohn_gesperrt_') || k.startsWith('@salary');
  });
  await AsyncStorage.multiRemove([...EXTRA_KEYS, ...salaryMonthKeys]);
  await AsyncStorage.setItem(STORAGE_SKIP_PRESET_2027, '1');
}
