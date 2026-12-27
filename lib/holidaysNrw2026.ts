/**
 * @deprecated Nutze `lib/holidayRegion.ts` (date-holidays). Fallback-Konstante nur noch für Alt-Imports.
 */
import {
  DEFAULT_HOLIDAY_REGION,
  getPublicHolidaysForYear,
  isPublicHolidayDateKey as isPublicHolidayDateKeyForRegion,
  type HolidayRegionConfig,
} from './holidayRegion';

/** NRW 2026 — aus date-holidays (gleiche Quelle wie Overlay). */
export const HOLIDAYS_NR_2026: Record<string, string> = getPublicHolidaysForYear(
  2026,
  DEFAULT_HOLIDAY_REGION,
);

export function isPublicHolidayDateKey(
  dateKey: string,
  region?: HolidayRegionConfig | null,
): boolean {
  return isPublicHolidayDateKeyForRegion(dateKey, region ?? DEFAULT_HOLIDAY_REGION);
}
