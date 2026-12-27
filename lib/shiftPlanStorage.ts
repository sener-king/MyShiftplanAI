export const STORAGE_SHIFT_PLAN = '@shift_plan';
export const STORAGE_SHIFT_PLAN_LAST_UPDATED = '@shift_plan_last_updated';
/** Einmal-Hinweis im Kalender nach erstem Schichtplan-Import. */
export const STORAGE_SHIFT_PLAN_DISCLAIMER_SEEN = '@shift_plan_disclaimer_seen';

export type ShiftPlanMap = Record<string, string>;

/** Parse @shift_plan from AsyncStorage; invalid JSON → {}. */
export function parseShiftPlanRaw(raw: string | null | undefined): ShiftPlanMap {
  if (!raw || !String(raw).trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as ShiftPlanMap;
  } catch {
    return {};
  }
}

/** True when the plan object has at least one real shift value for the given calendar year. */
export function hasShiftPlanForYear(plan: ShiftPlanMap, year: number): boolean {
  if (!plan || typeof plan !== 'object') return false;
  const prefix = year + '-';
  return Object.keys(plan).some(function (k) {
    return k.startsWith(prefix) && String(plan[k] ?? '').trim().length > 0;
  });
}

/** True when any shift date keys exist (any year). */
export function hasShiftPlanEntries(plan: ShiftPlanMap): boolean {
  return !!plan && typeof plan === 'object' && Object.keys(plan).length > 0;
}
