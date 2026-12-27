import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseShiftPlanRaw, STORAGE_SHIFT_PLAN, type ShiftPlanMap } from './shiftPlanStorage';

export type VacationEntry = {
  startDate: string;
  endDate: string;
  title?: string;
};

export const STORAGE_VACATIONS = '@vacations';

function nextIsoDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Gruppiert zusammenhängende VACATION- oder TU-Tage aus @shift_plan in Urlaubs-Blöcke. */
export function extractVacationBlocksFromPlan(plan: ShiftPlanMap): VacationEntry[] {
  const blocks: VacationEntry[] = [];
  const targets: { code: 'VACATION' | 'TU'; title: string }[] = [
    { code: 'VACATION', title: 'Urlaub (Kalender)' },
    { code: 'TU', title: 'Tarifurlaub (Kalender)' },
  ];

  for (const target of targets) {
    const vacDates = Object.keys(plan)
      .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && plan[k] === target.code)
      .sort();
    if (vacDates.length === 0) continue;

    let start = vacDates[0];
    let prev = vacDates[0];

    for (let i = 1; i < vacDates.length; i++) {
      const cur = vacDates[i];
      if (cur === nextIsoDay(prev)) {
        prev = cur;
      } else {
        blocks.push({ startDate: start, endDate: prev, title: target.title });
        start = cur;
        prev = cur;
      }
    }
    blocks.push({ startDate: start, endDate: prev, title: target.title });
  }
  return blocks;
}

/**
 * Synchronisiert @vacations mit VACATION-Einträgen aus @shift_plan,
 * sodass im Kalender eingetragener Urlaub immer auch im Urlaubsplaner erscheint.
 */
export async function syncAndLoadVacations(planOverride?: ShiftPlanMap): Promise<VacationEntry[]> {
  const [rawVacs, rawPlan] = await Promise.all([
    AsyncStorage.getItem(STORAGE_VACATIONS),
    planOverride ? Promise.resolve(null) : AsyncStorage.getItem(STORAGE_SHIFT_PLAN),
  ]);

  let list: VacationEntry[] = [];
  try {
    const parsed = rawVacs ? JSON.parse(rawVacs) : [];
    if (Array.isArray(parsed)) list = parsed;
  } catch {
    list = [];
  }

  const plan = planOverride ?? parseShiftPlanRaw(rawPlan);
  const calendarBlocks = extractVacationBlocksFromPlan(plan);

  const isCalendarAutoTitle = (title?: string) =>
    title === 'Urlaub (Kalender)' || title === 'Tarifurlaub (Kalender)';

  const manualEntries = list.filter((v) => !isCalendarAutoTitle(v.title));
  const merged = [...manualEntries];

  for (const block of calendarBlocks) {
    const alreadyCovered = manualEntries.some(
      (v) => v.startDate <= block.startDate && v.endDate >= block.endDate
    );
    if (!alreadyCovered) {
      merged.push(block);
    }
  }

  merged.sort((a, b) => a.startDate.localeCompare(b.startDate));
  const prevJson = JSON.stringify(list);
  const nextJson = JSON.stringify(merged);
  if (prevJson !== nextJson) {
    await AsyncStorage.setItem(STORAGE_VACATIONS, nextJson);
  }
  return merged;
}

/** Entfernt VACATION/TU-Tage aus @shift_plan, wenn ein Urlaubsblock gelöscht wird. */
export async function clearVacationFromPlan(startDate: string, endDate: string): Promise<void> {
  const plan = parseShiftPlanRaw(await AsyncStorage.getItem(STORAGE_SHIFT_PLAN));
  let changed = false;
  let cur = startDate;
  while (cur <= endDate) {
    if (plan[cur] === 'VACATION' || plan[cur] === 'TU') {
      delete plan[cur];
      changed = true;
    }
    cur = nextIsoDay(cur);
  }
  if (changed) {
    await AsyncStorage.setItem(STORAGE_SHIFT_PLAN, JSON.stringify(plan));
  }
}
