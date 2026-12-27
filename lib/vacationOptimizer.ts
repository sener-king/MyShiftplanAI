import { getPublicHolidaysForYear, type HolidayRegionConfig } from './holidayRegion';
import type { ShiftPlanMap } from './shiftPlanStorage';

export type VacationOpportunity = {
  id: string;
  title: string;
  vacationStart: string;
  vacationEnd: string;
  vacationDays: number;
  freeStart: string;
  freeEnd: string;
  totalFreeDays: number;
  efficiency: number;
  replacedShifts: string;
};

const WORK_CODES = new Set(['F', 'S', 'N', 'TAG', 'MA', 'PLUS']);

function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function addDaysIso(iso: string, delta: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function buildYearDays(year: number): string[] {
  const days: string[] = [];
  let cur = `${year}-01-01`;
  const end = `${year}-12-31`;
  while (cur <= end) {
    days.push(cur);
    cur = addDaysIso(cur, 1);
  }
  return days;
}

function isWorkDay(plan: ShiftPlanMap, iso: string): boolean {
  const code = plan[iso];
  return !!code && WORK_CODES.has(code);
}

function findNearbyHolidayLabel(
  freeStart: string,
  freeEnd: string,
  holidays: Record<string, string>
): string | null {
  let cur = freeStart;
  while (cur <= freeEnd) {
    if (holidays[cur]) return holidays[cur];
    cur = addDaysIso(cur, 1);
  }
  return null;
}

export function computeBestVacationWindows(
  plan: ShiftPlanMap,
  year: number,
  maxVacationDays = 5,
  region?: HolidayRegionConfig | null
): VacationOpportunity[] {
  const hasYear = Object.keys(plan).some((k) => k.startsWith(`${year}-`));
  if (!hasYear) return [];

  const holidays = {
    ...getPublicHolidaysForYear(year, region),
    ...getPublicHolidaysForYear(year + 1, region),
  };

  const days = buildYearDays(year);
  const candidates: VacationOpportunity[] = [];

  for (let i = 0; i < days.length; i++) {
    if (!isWorkDay(plan, days[i])) continue;

    for (let len = 1; len <= maxVacationDays; len++) {
      const endIdx = i + len - 1;
      if (endIdx >= days.length) break;
      if (!isWorkDay(plan, days[endIdx])) continue;

      let workCount = 0;
      const shiftMap: Record<string, number> = {};
      for (let k = i; k <= endIdx; k++) {
        const iso = days[k];
        if (isWorkDay(plan, iso)) {
          workCount++;
          const c = plan[iso];
          shiftMap[c] = (shiftMap[c] || 0) + 1;
        }
      }
      if (workCount === 0 || workCount > maxVacationDays) continue;

      let freeStart = days[i];
      while (true) {
        const prev = addDaysIso(freeStart, -1);
        if (prev < `${year}-01-01` || isWorkDay(plan, prev)) break;
        freeStart = prev;
      }

      let freeEnd = days[endIdx];
      while (true) {
        const next = addDaysIso(freeEnd, 1);
        const hasNext = next in plan;
        if (!hasNext || isWorkDay(plan, next)) break;
        freeEnd = next;
      }

      const startMs = new Date(`${freeStart}T12:00:00Z`).getTime();
      const endMs = new Date(`${freeEnd}T12:00:00Z`).getTime();
      const totalFreeDays = Math.round((endMs - startMs) / 86400000) + 1;

      if (totalFreeDays <= workCount + 2) continue;

      const efficiency = Math.round((totalFreeDays / workCount) * 10) / 10;
      const holidayLabel = findNearbyHolidayLabel(freeStart, freeEnd, holidays);
      const replacedShifts = Object.entries(shiftMap)
        .map(([code, n]) => `${n}× ${code}`)
        .join(', ');

      candidates.push({
        id: `${days[i]}-${days[endIdx]}`,
        title: holidayLabel ? `${holidayLabel} ${year}` : `Brückentage ${days[i].slice(5)}`,
        vacationStart: days[i],
        vacationEnd: days[endIdx],
        vacationDays: workCount,
        freeStart,
        freeEnd,
        totalFreeDays,
        efficiency,
        replacedShifts,
      });
    }
  }

  candidates.sort((a, b) => {
    const aHol = a.title.startsWith('Brückentage') ? 0 : 1;
    const bHol = b.title.startsWith('Brückentage') ? 0 : 1;
    if (bHol !== aHol) return bHol - aHol;
    if (maxVacationDays > 3) {
      if (b.totalFreeDays !== a.totalFreeDays) return b.totalFreeDays - a.totalFreeDays;
      return b.efficiency - a.efficiency;
    }
    if (b.efficiency !== a.efficiency) return b.efficiency - a.efficiency;
    return b.totalFreeDays - a.totalFreeDays;
  });

  // Deduplicate by overlapping vacation days (so a 1-day tip doesn't hide a 4-5 day holiday block)
  const picked: VacationOpportunity[] = [];
  for (const cand of candidates) {
    const sameVacOverlap = picked.some(
      (p) => cand.vacationStart <= p.vacationEnd && cand.vacationEnd >= p.vacationStart
    );
    if (!sameVacOverlap) {
      picked.push(cand);
    }
    if (picked.length >= 12) break;
  }

  return picked;
}
