/**
 * Hybrid calculateYearPlan (clockwork) — Anker 2026-01-05 N, explizite Blockliste (4+3/4+2/4+3).
 * Erwartung Jan: 01 HOLIDAY, 02–04 FREE, 05–08 N, 09–11 FREE, 12–15 S, …
 */
const fs = require('fs');
const path = require('path');

const HOLIDAYS_NR_2026 = {
  '2026-01-01': 'Neujahr',
  '2026-04-03': 'Karfreitag',
  '2026-04-06': 'Ostermontag',
  '2026-05-01': 'Tag der Arbeit',
  '2026-05-14': 'Christi Himmelfahrt',
  '2026-05-25': 'Pfingstmontag',
  '2026-06-04': 'Fronleichnam',
  '2026-10-03': 'Tag der Einheit',
  '2026-11-01': 'Allerheiligen',
  '2026-12-25': '1. Weihnachtstag',
  '2026-12-26': '2. Weihnachtstag',
};

/** Explizite KI-Blockfolge — Legacy-Format (arbeitstage + freitage). */
const TEST_ORDERED_BLOCKS_LEGACY = [
  { schicht: 'N', arbeitstage: 4, freitage: 3 },
  { schicht: 'S', arbeitstage: 4, freitage: 2 },
  { schicht: 'F', arbeitstage: 4, freitage: 3 },
];

/** Neues KI-Format: chronologisch Arbeit/Frei mit tage. */
const TEST_ORDERED_BLOCKS_NEW = [
  { schicht: 'N', tage: 4 },
  { schicht: 'Frei', tage: 3 },
  { schicht: 'S', tage: 4 },
  { schicht: 'Frei', tage: 2 },
  { schicht: 'F', tage: 4 },
  { schicht: 'Frei', tage: 3 },
];

function isFreeSegmentLabel(schicht) {
  const u = String(schicht ?? '')
    .trim()
    .toUpperCase();
  return u === 'FREI' || u === 'FREE' || u === 'PAUSE' || u === 'R';
}

function isChronologicalTageFormat(raw) {
  return raw.some((item) => {
    if (!item || typeof item !== 'object') return false;
    const hasTage = item.tage != null || item.days != null;
    const hasLegacy =
      item.arbeitstage != null ||
      item.freitage != null ||
      item.count != null ||
      item.free_after != null;
    return hasTage && !hasLegacy;
  });
}

function segmentsToOrderedBlocks(segments) {
  const blocks = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.schicht === 'FREE') {
      if (blocks.length) blocks[blocks.length - 1].freitage += seg.tage;
      continue;
    }
    let freitage = 0;
    const next = segments[i + 1];
    if (next && next.schicht === 'FREE') {
      freitage = next.tage;
      i++;
    }
    blocks.push({ schicht: seg.schicht, arbeitstage: seg.tage, freitage });
  }
  return blocks;
}

function parseOrderedRotationBlocks(detected) {
  if (!Array.isArray(detected) || detected.length === 0) return null;
  if (isChronologicalTageFormat(detected)) {
    const segments = [];
    for (const item of detected) {
      if (!item || typeof item !== 'object') continue;
      const rawSchicht = String(item.schicht ?? item.shift ?? '').trim();
      const tage = Math.max(0, parseInt(String(item.tage ?? item.days ?? ''), 10) || 0);
      if (tage <= 0) continue;
      if (isFreeSegmentLabel(rawSchicht)) {
        segments.push({ schicht: 'FREE', tage });
        continue;
      }
      const su = rawSchicht.toUpperCase();
      if (su !== 'N' && su !== 'S' && su !== 'F') continue;
      segments.push({ schicht: su, tage });
    }
    const blocks = segmentsToOrderedBlocks(segments);
    return blocks.length > 0 ? blocks : null;
  }
  const blocks = [];
  for (const item of detected) {
    if (!item || typeof item !== 'object') continue;
    const schicht = String(item.schicht ?? item.shift ?? '')
      .trim()
      .toUpperCase();
    if (schicht !== 'N' && schicht !== 'S' && schicht !== 'F') continue;
    const arbeitstage = Math.max(
      0,
      parseInt(String(item.arbeitstage ?? item.count ?? ''), 10) || 0,
    );
    const freitage = Math.max(
      0,
      parseInt(String(item.freitage ?? item.free_after ?? ''), 10) || 0,
    );
    if (arbeitstage <= 0 && freitage <= 0) continue;
    blocks.push({ schicht, arbeitstage, freitage });
  }
  return blocks.length > 0 ? blocks : null;
}

const DEFAULT_MGB_FALLBACK = {
  N: { count: 4, free_after: 3 },
  S: { count: 4, free_after: 2 },
  F: { count: 4, free_after: 3 },
};

const MS_PER_DAY = 86400000;

function parseLocalIsoDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso).trim());
  if (!m) return new Date(iso);
  return new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function getDateKey(date) {
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

function fillPreAnchorFreeDays(plan, year, startDate) {
  const yearStart = new Date(year, 0, 1);
  if (startDate.getFullYear() !== year || startDate <= yearStart) return;
  for (let d = new Date(yearStart); d < startDate; d = addDays(d, 1)) {
    plan[getDateKey(d)] = 'FREE';
  }
}

function expandOrderedBlocksToCycle(blocks, startShift) {
  const expanded = [];
  for (const b of blocks) {
    for (let i = 0; i < b.arbeitstage; i++) expanded.push(b.schicht);
    for (let i = 0; i < b.freitage; i++) expanded.push('FREE');
  }
  if (expanded.length === 0) return ['FREE'];

  let offset = 0;
  let pos = 0;
  for (const b of blocks) {
    if (b.schicht === startShift) {
      offset = pos;
      break;
    }
    pos += b.arbeitstage + b.freitage;
  }
  if (offset <= 0 || offset >= expanded.length) return expanded;
  return [...expanded.slice(offset), ...expanded.slice(0, offset)];
}

function patternToOrderedBlocks(pattern) {
  return ['N', 'S', 'F'].map((schicht) => ({
    schicht,
    arbeitstage: Math.max(0, Number(pattern[schicht]?.count || 0)),
    freitage: Math.max(0, Number(pattern[schicht]?.free_after || 0)),
  }));
}

function buildClockworkCycle(pattern, orderedBlocks) {
  const blocks =
    orderedBlocks && orderedBlocks.length > 0
      ? orderedBlocks
      : patternToOrderedBlocks(pattern);
  return expandOrderedBlocksToCycle(blocks, pattern.start_shift);
}

function calendarDaysSinceAnchor(anchor, date) {
  return Math.floor((date.getTime() - anchor.getTime()) / MS_PER_DAY);
}

function computeRotationYearPlanClockwork(pattern, year, orderedBlocks) {
  const plan = {};
  const cycle = buildClockworkCycle(pattern, orderedBlocks);
  const cycleLength = Math.max(1, cycle.length);
  const anchor = parseLocalIsoDate(pattern.start_date);
  const yearStart = new Date(year, 0, 1);
  const yearEnd = new Date(year, 11, 31);

  fillPreAnchorFreeDays(plan, year, anchor);

  for (let d = new Date(yearStart); d <= yearEnd && d.getFullYear() === year; d = addDays(d, 1)) {
    if (d < anchor) continue;
    const dayIndex = calendarDaysSinceAnchor(anchor, d);
    const slot = ((dayIndex % cycleLength) + cycleLength) % cycleLength;
    plan[getDateKey(d)] = cycle[slot];
  }
  return plan;
}

function applyDisplayOverlays(displayPlan, year) {
  const out = { ...displayPlan };
  for (const dateKey of Object.keys(HOLIDAYS_NR_2026)) {
    if (!dateKey.startsWith(`${year}-`)) continue;
    if (!(dateKey in out)) continue;
    const code = out[dateKey];
    if (code === 'N' || code === 'S' || code === 'F') out[dateKey] = 'FT';
    else if (!code || code === 'FREE') out[dateKey] = 'FT';
  }
  return out;
}

function resolveRotationPattern(anchor, pattern) {
  const blocks = pattern || DEFAULT_MGB_FALLBACK;
  return {
    start_date: anchor.start_date,
    start_shift: anchor.start_shift,
    N: blocks.N || DEFAULT_MGB_FALLBACK.N,
    S: blocks.S || DEFAULT_MGB_FALLBACK.S,
    F: blocks.F || DEFAULT_MGB_FALLBACK.F,
  };
}

function computeRotationYearPlan(pattern, year, orderedBlocks) {
  const base = computeRotationYearPlanClockwork(pattern, year, orderedBlocks);
  return applyDisplayOverlays(base, year);
}

function calculateYearPlan(anchor, year, _legend, pattern, orderedBlocks) {
  return computeRotationYearPlan(resolveRotationPattern(anchor, pattern), year, orderedBlocks);
}

function dayCodePlanToStorage(plan) {
  const out = {};
  for (const [key, code] of Object.entries(plan)) {
    out[key] = code === 'FT' ? 'HOLIDAY' : code;
  }
  return out;
}

const anchor = { start_date: '2026-01-05', start_shift: 'N' };
const year = 2026;
let exitCode = 0;

const TEST_ORDERED_BLOCKS = parseOrderedRotationBlocks(TEST_ORDERED_BLOCKS_LEGACY);
const TEST_ORDERED_BLOCKS_FROM_NEW = parseOrderedRotationBlocks(TEST_ORDERED_BLOCKS_NEW);

const calendarPlan = dayCodePlanToStorage(
  calculateYearPlan(anchor, year, null, DEFAULT_MGB_FALLBACK, TEST_ORDERED_BLOCKS),
);
const calendarPlanNewFormat = dayCodePlanToStorage(
  calculateYearPlan(anchor, year, null, DEFAULT_MGB_FALLBACK, TEST_ORDERED_BLOCKS_FROM_NEW),
);
const fixturePath = path.join(__dirname, '..', 'test-fixtures', '3r6c02-gemini15-2026.json');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));

const expectedJanStart = {
  '2026-01-01': 'HOLIDAY',
  '2026-01-02': 'FREE',
  '2026-01-03': 'FREE',
  '2026-01-04': 'FREE',
  '2026-01-05': 'N',
  '2026-01-06': 'N',
  '2026-01-07': 'N',
  '2026-01-08': 'N',
  '2026-01-09': 'FREE',
  '2026-01-10': 'FREE',
  '2026-01-11': 'FREE',
  '2026-01-12': 'S',
  '2026-01-13': 'S',
  '2026-01-14': 'S',
  '2026-01-15': 'S',
};

console.log('=== Jan 01–15 (clockwork, Anker 2026-01-05 N, explizite Bloecke) ===');
for (const [key, exp] of Object.entries(expectedJanStart)) {
  const got = calendarPlan[key];
  if (got !== exp) {
    console.log(`FAIL ${key}: expected ${exp}, got ${got}`);
    exitCode = 1;
  }
}
if (exitCode === 0) console.log('OK — 01 HOLIDAY, 02–04 FREE, 05–08 N, 09–11 FREE, 12–15 S');

console.log('\n=== Neues tage-Format vs Legacy (Jan 01–15) ===');
for (const [key, exp] of Object.entries(expectedJanStart)) {
  const got = calendarPlanNewFormat[key];
  if (got !== exp) {
    console.log(`FAIL new-format ${key}: expected ${exp}, got ${got}`);
    exitCode = 1;
  }
}
if (exitCode === 0) console.log('OK — chronologisches tage-Format liefert gleichen Jan-Rhythmus');

const calendarMismatches = [];
for (let d = 1; d <= 31; d++) {
  const key = `2026-01-${String(d).padStart(2, '0')}`;
  const exp = fixture.plan[key];
  const got = calendarPlan[key];
  if (exp !== got) calendarMismatches.push({ key, expected: exp, got });
}

console.log('\n=== Clockwork vs fixture (January) ===');
if (calendarMismatches.length === 0) {
  console.log('OK — all 31 January days match fixture');
} else {
  console.log(`FAIL — ${calendarMismatches.length} mismatch(es):`);
  calendarMismatches.forEach((m) => console.log(`  ${m.key}: expected ${m.expected}, got ${m.got}`));
  exitCode = 1;
}

process.exit(exitCode);
