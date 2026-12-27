/**
 * Gesetzliche Feiertage nach Land/Region (date-holidays).
 * Overlay-Codes: FT / HOLIDAY — verschiebt den Rhythmus-Index nicht.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Holidays = require('date-holidays') as new (country?: string, state?: string) => {
  init(country: string, state?: string): void;
  getHolidays(year: number): { date: string; name: string; type: string }[];
};

export type HolidayRegionConfig = {
  country: string;
  state?: string;
};

export const STORAGE_HOLIDAY_REGION = '@holiday_region';

export const DEFAULT_HOLIDAY_REGION: HolidayRegionConfig = {
  country: 'DE',
  state: 'NW',
};

/** UI-Presets (Land + optional Bundesland). */
export const HOLIDAY_REGION_PRESETS: {
  id: string;
  label: string;
  config: HolidayRegionConfig;
}[] = [
  { id: 'de-nw', label: 'Deutschland — NRW', config: { country: 'DE', state: 'NW' } },
  { id: 'de-by', label: 'Deutschland — Bayern', config: { country: 'DE', state: 'BY' } },
  { id: 'de-be', label: 'Deutschland — Berlin', config: { country: 'DE', state: 'BE' } },
  { id: 'de', label: 'Deutschland (bundesweit)', config: { country: 'DE' } },
  { id: 'at', label: 'Österreich', config: { country: 'AT' } },
  { id: 'nl', label: 'Niederlande', config: { country: 'NL' } },
  { id: 'tr', label: 'Türkei', config: { country: 'TR' } },
];

export const HOLIDAY_COUNTRY_OPTIONS: { code: string; label: string }[] = [
  { code: 'DE', label: 'Deutschland' },
  { code: 'AT', label: 'Österreich' },
  { code: 'NL', label: 'Niederlande' },
  { code: 'TR', label: 'Türkei' },
];

/** Optionen für resolveHolidayRegion (countryCode/regionCode oder region-Objekt). */
export type HolidayRegionResolveOptions = {
  countryCode?: string;
  regionCode?: string;
  region?: HolidayRegionConfig | null;
};

/** countryCode/regionCode oder HolidayRegionConfig → normalisierte Region. */
export function resolveHolidayRegion(
  opts?: HolidayRegionResolveOptions | null,
): HolidayRegionConfig {
  if (opts?.region) return normalizeConfig(opts.region);
  const cc = opts?.countryCode?.trim();
  if (cc) {
    const rc = opts?.regionCode?.trim();
    return normalizeConfig(rc ? { country: cc, state: rc } : { country: cc });
  }
  return { ...DEFAULT_HOLIDAY_REGION };
}

export const DE_STATE_OPTIONS: { code: string; label: string }[] = [
  { code: 'NW', label: 'Nordrhein-Westfalen' },
  { code: 'BY', label: 'Bayern' },
  { code: 'BW', label: 'Baden-Württemberg' },
  { code: 'BE', label: 'Berlin' },
  { code: 'BB', label: 'Brandenburg' },
  { code: 'HB', label: 'Bremen' },
  { code: 'HH', label: 'Hamburg' },
  { code: 'HE', label: 'Hessen' },
  { code: 'MV', label: 'Mecklenburg-Vorpommern' },
  { code: 'NI', label: 'Niedersachsen' },
  { code: 'RP', label: 'Rheinland-Pfalz' },
  { code: 'SL', label: 'Saarland' },
  { code: 'SN', label: 'Sachsen' },
  { code: 'ST', label: 'Sachsen-Anhalt' },
  { code: 'SH', label: 'Schleswig-Holstein' },
  { code: 'TH', label: 'Thüringen' },
];

const holidaysCache = new Map<string, Record<string, string>>();

function regionCacheKey(config: HolidayRegionConfig, year: number): string {
  const c = String(config.country || 'DE').trim().toUpperCase();
  const s = config.state ? String(config.state).trim().toUpperCase() : '';
  return `${c}|${s}|${year}`;
}

function normalizeConfig(config?: HolidayRegionConfig | null): HolidayRegionConfig {
  const country = String(config?.country ?? DEFAULT_HOLIDAY_REGION.country)
    .trim()
    .toUpperCase();
  const stateRaw = config?.state != null ? String(config.state).trim().toUpperCase() : '';
  if (!country) return { ...DEFAULT_HOLIDAY_REGION };
  if (!stateRaw) return { country };
  return { country, state: stateRaw };
}

function isoDateFromHolidayDate(raw: string): string {
  const m = String(raw).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

/** Gesetzliche Feiertage eines Jahres: ISO-Datum → Name (Anzeige/Overlay). */
export function getPublicHolidaysForYear(
  year: number,
  config?: HolidayRegionConfig | null,
): Record<string, string> {
  const y = Number(year);
  if (!Number.isFinite(y) || y < 1900 || y > 2200) return {};
  const region = normalizeConfig(config);
  const cacheKey = regionCacheKey(region, y);
  const cached = holidaysCache.get(cacheKey);
  if (cached) return { ...cached };

  const hd = new Holidays(region.country, region.state);
  hd.init(region.country, region.state);
  const out: Record<string, string> = {};
  for (const entry of hd.getHolidays(y)) {
    if (entry.type !== 'public') continue;
    const dateKey = isoDateFromHolidayDate(entry.date);
    if (!dateKey.startsWith(`${y}-`)) continue;
    out[dateKey] = String(entry.name || 'Feiertag').trim() || 'Feiertag';
  }
  holidaysCache.set(cacheKey, out);
  return { ...out };
}

export function isPublicHolidayDateKey(
  dateKey: string,
  config?: HolidayRegionConfig | null,
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
  const year = parseInt(dateKey.slice(0, 4), 10);
  const map = getPublicHolidaysForYear(year, config);
  return Object.prototype.hasOwnProperty.call(map, dateKey);
}

export function parseHolidayRegionJson(raw: string | null): HolidayRegionConfig {
  if (!raw) return { ...DEFAULT_HOLIDAY_REGION };
  try {
    const parsed = JSON.parse(raw) as HolidayRegionConfig;
    if (parsed && typeof parsed.country === 'string' && parsed.country.trim()) {
      return normalizeConfig(parsed);
    }
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_HOLIDAY_REGION };
}

export async function loadHolidayRegion(): Promise<HolidayRegionConfig> {
  const raw = await AsyncStorage.getItem(STORAGE_HOLIDAY_REGION);
  return parseHolidayRegionJson(raw);
}

export async function saveHolidayRegion(config: HolidayRegionConfig): Promise<void> {
  await AsyncStorage.setItem(STORAGE_HOLIDAY_REGION, JSON.stringify(normalizeConfig(config)));
}

export function presetIdForConfig(config: HolidayRegionConfig): string {
  const n = normalizeConfig(config);
  const hit = HOLIDAY_REGION_PRESETS.find(
    (p) =>
      p.config.country === n.country &&
      (p.config.state ?? '') === (n.state ?? ''),
  );
  return hit?.id ?? 'custom';
}

export function formatHolidayRegionLabel(config: HolidayRegionConfig): string {
  const n = normalizeConfig(config);
  const preset = HOLIDAY_REGION_PRESETS.find(
    (p) =>
      p.config.country === n.country &&
      (p.config.state ?? '') === (n.state ?? ''),
  );
  if (preset) return preset.label;
  if (n.country === 'DE' && n.state) {
    const st = DE_STATE_OPTIONS.find((o) => o.code === n.state);
    return st ? `Deutschland — ${st.label}` : `Deutschland — ${n.state}`;
  }
  const countryLabel = HOLIDAY_COUNTRY_OPTIONS.find((o) => o.code === n.country)?.label;
  return countryLabel ?? n.country;
}
