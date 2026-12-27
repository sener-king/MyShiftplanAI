/**
 * Builds test-fixtures/3r6c02-gemini15-2026.json from Gemini 1.5 Flash chat extraction.
 * Source: parent transcript user paste (full year 2026, group 3R6C 02).
 *
 * Load into app (Node, writes AsyncStorage-shaped JSON for manual import / tests):
 *   node scripts/load-test-plan.js
 */
const fs = require('fs');
const path = require('path');

const YEAR = 2026;
const GROUP = '3R6C 02';

/** [startDay, endDay, shift] per month (1-based). shift: F|S|N|FREE */
const MONTH_BLOCKS = {
  1: [
    [1, 2, 'FREE'],
    [3, 7, 'N'],
    [8, 10, 'FREE'],
    [11, 15, 'S'],
    [16, 18, 'FREE'],
    [19, 23, 'F'],
    [24, 25, 'FREE'],
    [26, 30, 'N'],
    [31, 31, 'FREE'],
  ],
  2: [
    [1, 1, 'FREE'],
    [2, 6, 'S'],
    [7, 8, 'FREE'],
    [9, 13, 'F'],
    [14, 15, 'FREE'],
    [16, 20, 'N'],
    [21, 22, 'FREE'],
    [23, 27, 'S'],
    [28, 28, 'FREE'],
  ],
  3: [
    [1, 1, 'FREE'],
    [2, 6, 'F'],
    [7, 8, 'FREE'],
    [9, 13, 'N'],
    [14, 15, 'FREE'],
    [16, 20, 'S'],
    [21, 22, 'FREE'],
    [23, 27, 'F'],
    [28, 29, 'FREE'],
    [30, 31, 'N'],
  ],
  4: [
    [1, 3, 'N'],
    [4, 5, 'FREE'],
    [6, 10, 'S'],
    [11, 12, 'FREE'],
    [13, 17, 'F'],
    [18, 19, 'FREE'],
    [20, 24, 'N'],
    [25, 26, 'FREE'],
    [27, 30, 'S'],
  ],
  5: [
    [1, 1, 'S'],
    [2, 3, 'FREE'],
    [4, 8, 'F'],
    [9, 10, 'FREE'],
    [11, 15, 'N'],
    [16, 17, 'FREE'],
    [18, 22, 'S'],
    [23, 24, 'FREE'],
    [25, 29, 'F'],
    [30, 31, 'FREE'],
  ],
  6: [
    [1, 5, 'N'],
    [6, 7, 'FREE'],
    [8, 12, 'S'],
    [13, 14, 'FREE'],
    [15, 19, 'F'],
    [20, 21, 'FREE'],
    [22, 26, 'N'],
    [27, 28, 'FREE'],
    [29, 30, 'S'],
  ],
  7: [
    [1, 3, 'S'],
    [4, 5, 'FREE'],
    [6, 10, 'F'],
    [11, 12, 'FREE'],
    [13, 17, 'N'],
    [18, 19, 'FREE'],
    [20, 24, 'S'],
    [25, 26, 'FREE'],
    [27, 31, 'F'],
  ],
  8: [
    [1, 2, 'FREE'],
    [3, 7, 'N'],
    [8, 9, 'FREE'],
    [10, 14, 'S'],
    [15, 16, 'FREE'],
    [17, 21, 'F'],
    [22, 23, 'FREE'],
    [24, 28, 'N'],
    [29, 30, 'FREE'],
    [31, 31, 'S'],
  ],
  9: [
    [1, 4, 'S'],
    [5, 6, 'FREE'],
    [7, 11, 'F'],
    [12, 13, 'FREE'],
    [14, 18, 'N'],
    [19, 20, 'FREE'],
    [21, 25, 'S'],
    [26, 27, 'FREE'],
    [28, 30, 'F'],
  ],
  10: [
    [1, 2, 'F'],
    [3, 4, 'FREE'],
    [5, 9, 'N'],
    [10, 11, 'FREE'],
    [12, 16, 'S'],
    [17, 18, 'FREE'],
    [19, 23, 'F'],
    [24, 25, 'FREE'],
    [26, 30, 'N'],
    [31, 31, 'FREE'],
  ],
  11: [
    [1, 1, 'FREE'],
    [2, 6, 'S'],
    [7, 8, 'FREE'],
    [9, 13, 'F'],
    [14, 15, 'FREE'],
    [16, 20, 'N'],
    [21, 22, 'FREE'],
    [23, 27, 'S'],
    [28, 29, 'FREE'],
    [30, 30, 'F'],
  ],
  12: [
    [1, 5, 'F'],
    [6, 6, 'FREE'],
    [7, 11, 'N'],
    [12, 13, 'FREE'],
    [14, 18, 'S'],
    [19, 20, 'FREE'],
    [21, 23, 'F'],
    [24, 27, 'FREE'],
    [28, 30, 'N'],
    [31, 31, 'FREE'],
  ],
};

/** NRW free-only days in Gemini text → HOLIDAY (app key after import). */
const HOLIDAY_FREE_ONLY = new Set([
  '2026-01-01',
  '2026-10-03',
  '2026-11-01',
  '2026-12-25',
  '2026-12-26',
]);

/** Work on statutory holiday (* in plan) — keep F/S/N; listed for meta. */
const HOLIDAY_WITH_SHIFT = {
  '2026-04-06': 'S',
  '2026-05-01': 'S',
  '2026-05-25': 'F',
};

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

function dateKey(y, m, d) {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function daysInMonth(y, m) {
  return new Date(y, m, 0).getDate();
}

function isWeekendKey(key) {
  const d = new Date(key + 'T12:00:00');
  const w = d.getDay();
  return w === 0 || w === 6;
}

function buildPlan() {
  const plan = {};
  for (let m = 1; m <= 12; m++) {
    const dim = daysInMonth(YEAR, m);
    const blocks = MONTH_BLOCKS[m];
    for (const [start, end, shift] of blocks) {
      for (let d = start; d <= end; d++) {
        if (d < 1 || d > dim) {
          throw new Error(`Invalid day ${d} in month ${m}`);
        }
        const key = dateKey(YEAR, m, d);
        if (plan[key] && plan[key] !== shift) {
          throw new Error(`Overlap ${key}: ${plan[key]} vs ${shift}`);
        }
        plan[key] = shift;
      }
    }
    for (let d = 1; d <= dim; d++) {
      const key = dateKey(YEAR, m, d);
      if (!plan[key]) throw new Error(`Missing ${key}`);
    }
  }

  for (const key of HOLIDAY_FREE_ONLY) {
    if (plan[key] === 'FREE') plan[key] = 'HOLIDAY';
  }

  return plan;
}

function countStats(plan) {
  const stats = { F: 0, S: 0, N: 0, FREE: 0, HOLIDAY: 0, WE: 0, other: 0, weekendFree: 0 };
  for (const [key, v] of Object.entries(plan)) {
    if (v === 'F' || v === 'S' || v === 'N') stats[v]++;
    else if (v === 'FREE') {
      stats.FREE++;
      if (isWeekendKey(key)) stats.weekendFree++;
    } else if (v === 'HOLIDAY') stats.HOLIDAY++;
    else if (v === 'WE') stats.WE++;
    else stats.other++;
  }
  stats.work = stats.F + stats.S + stats.N;
  stats.total = Object.keys(plan).length;
  return stats;
}

function checkRhythm(plan) {
  const work = [];
  const keys = Object.keys(plan).sort();
  for (const k of keys) {
    const v = plan[k];
    if (v === 'F' || v === 'S' || v === 'N') work.push({ k, v });
  }
  let nsfRuns = 0;
  let nsfOk = 0;
  for (let i = 1; i < work.length; i++) {
    const prev = work[i - 1].v;
    const cur = work[i].v;
    const order = { N: 0, S: 1, F: 2 };
    if (order[cur] === (order[prev] + 1) % 3) nsfOk++;
    if (prev !== cur) nsfRuns++;
  }
  return {
    workDays: work.length,
    transitions: nsfRuns,
    nToSToFSteps: nsfOk,
    note: 'Blocks ~5 work days + weekends FREE; sequence N→S→F between blocks',
  };
}

function spotChecks(plan) {
  return {
    '2026-01-17': { expected: 'FREE', actual: plan['2026-01-17'], note: 'Sa in Frei-block 16–18 (not 11–15 S)' },
    '2026-05-01': { expected: 'S', actual: plan['2026-05-01'], note: 'Tag der Arbeit, Spät *' },
    '2026-05-17': { expected: 'FREE', actual: plan['2026-05-17'], note: 'So Frei 16–17' },
    '2026-04-06': { expected: 'S', actual: plan['2026-04-06'], note: 'Ostermontag * in S-block' },
    '2026-12-25': { expected: 'HOLIDAY', actual: plan['2026-12-25'], note: 'Weihnachten' },
  };
}

const plan = buildPlan();
const stats = countStats(plan);
const fixture = {
  group: GROUP,
  plan,
  meta: {
    source: 'Gemini 1.5 Flash manual chat extraction (user paste, group 3R6C 02, Jahr 2026)',
    generatedAt: new Date().toISOString(),
    storageKeys: { plan: '@shift_plan', group: '@shift_group' },
    stats,
    rhythm: checkRhythm(plan),
    holidayWithShift: HOLIDAY_WITH_SHIFT,
    spotChecks: spotChecks(plan),
  },
};

const outDir = path.join(__dirname, '..', 'test-fixtures');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, '3r6c02-gemini15-2026.json');
fs.writeFileSync(outPath, JSON.stringify(fixture, null, 2), 'utf8');

console.log('Wrote', outPath);
console.log('Stats:', stats);
console.log('Spot checks:', fixture.meta.spotChecks);
