/**
 * Smoke test: date-holidays für DE/NW, AT, NL, TR.
 * Run: node scripts/test-holiday-region.cjs
 */
const Holidays = require('date-holidays');

function getPublicHolidaysForYear(year, config) {
  const hd = new Holidays(config.country, config.state);
  hd.init(config.country, config.state);
  const out = {};
  for (const entry of hd.getHolidays(year)) {
    if (entry.type !== 'public') continue;
    const dateKey = String(entry.date).slice(0, 10);
    if (!dateKey.startsWith(`${year}-`)) continue;
    out[dateKey] = entry.name || 'Feiertag';
  }
  return out;
}

const CASES = [
  { label: 'DE-NW', config: { country: 'DE', state: 'NW' }, expectKey: '2026-01-01' },
  { label: 'AT', config: { country: 'AT' }, expectKey: '2026-01-01' },
  { label: 'NL', config: { country: 'NL' }, expectKey: '2026-01-01' },
  { label: 'TR', config: { country: 'TR' }, expectKey: '2026-01-01' },
];

let failed = false;
for (const c of CASES) {
  const map = getPublicHolidaysForYear(2026, c.config);
  if (!map[c.expectKey]) {
    console.error('FAIL', c.label, '— expected public holiday on', c.expectKey);
    failed = true;
    continue;
  }
  console.log('OK', c.label, c.expectKey, '→', map[c.expectKey], `(${Object.keys(map).length} Feiertage 2026)`);
}
if (failed) process.exit(1);
