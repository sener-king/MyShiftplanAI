const fs = require('fs');
const path = require('path');

const YEAR = 2027;
const GROUP = '3R6C 02';

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}

function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

const plan = {};
for (let m = 1; m <= 12; m++) {
  const dim = daysInMonth(YEAR, m);
  for (let d = 1; d <= dim; d++) {
    plan[`${YEAR}-${pad(m)}-${pad(d)}`] = 'FREE';
  }
}

function setRange(startIso, endIso, code) {
  const cur = new Date(`${startIso}T12:00:00Z`);
  const end = new Date(`${endIso}T12:00:00Z`);
  while (cur <= end) {
    const iso = cur.toISOString().slice(0, 10);
    if (iso in plan) plan[iso] = code;
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
}

function setDay(iso, code) {
  if (iso in plan) plan[iso] = code;
}

// Januar 2027
setDay('2027-01-01', 'N'); // Neujahr *N
setRange('2027-01-04', '2027-01-08', 'S');
setRange('2027-01-12', '2027-01-15', 'F');
setRange('2027-01-18', '2027-01-21', 'N');
setRange('2027-01-25', '2027-01-29', 'S');

// Februar 2027
setRange('2027-02-01', '2027-02-05', 'F');
setRange('2027-02-08', '2027-02-11', 'N');
setRange('2027-02-15', '2027-02-19', 'S');
setRange('2027-02-23', '2027-02-26', 'F');

// März 2027
setRange('2027-03-01', '2027-03-04', 'N');
setRange('2027-03-08', '2027-03-12', 'S');
setRange('2027-03-15', '2027-03-19', 'F');
setRange('2027-03-22', '2027-03-25', 'N');
setDay('2027-03-26', 'HOLIDAY'); // Karfreitag
setDay('2027-03-28', 'HOLIDAY'); // Ostersonntag
setRange('2027-03-29', '2027-03-31', 'S'); // 29.03. Ostermontag *S

// April 2027
setRange('2027-04-01', '2027-04-02', 'S');
setRange('2027-04-05', '2027-04-09', 'F');
setRange('2027-04-12', '2027-04-15', 'N');
setRange('2027-04-19', '2027-04-23', 'S');
setRange('2027-04-27', '2027-04-30', 'F');

// Mai 2027
setDay('2027-05-01', 'HOLIDAY'); // Tag der Arbeit
setRange('2027-05-03', '2027-05-06', 'N'); // 06.05. Christi Himmelfahrt *N
setRange('2027-05-10', '2027-05-14', 'S');
setDay('2027-05-16', 'HOLIDAY'); // Pfingstsonntag
setDay('2027-05-17', 'HOLIDAY'); // Pfingstmontag
setRange('2027-05-18', '2027-05-21', 'F');
setRange('2027-05-24', '2027-05-27', 'N'); // 27.05. Fronleichnam *N
setDay('2027-05-31', 'S');

// Juni 2027
setRange('2027-06-01', '2027-06-04', 'S');
setRange('2027-06-08', '2027-06-11', 'F');
setRange('2027-06-14', '2027-06-17', 'N');
setRange('2027-06-21', '2027-06-25', 'S');
setRange('2027-06-28', '2027-06-30', 'F');

// Juli 2027
setRange('2027-07-01', '2027-07-02', 'F');
setRange('2027-07-05', '2027-07-08', 'N');
setRange('2027-07-12', '2027-07-16', 'S');
setRange('2027-07-20', '2027-07-23', 'F');
setRange('2027-07-26', '2027-07-29', 'N');

// August 2027
setRange('2027-08-02', '2027-08-05', 'S');
setRange('2027-08-09', '2027-08-13', 'F');
setRange('2027-08-16', '2027-08-19', 'N');
setRange('2027-08-23', '2027-08-27', 'S');
setRange('2027-08-30', '2027-08-31', 'F');

// September 2027
setRange('2027-09-01', '2027-09-03', 'F');
setRange('2027-09-06', '2027-09-09', 'N');
setRange('2027-09-13', '2027-09-17', 'S');
setRange('2027-09-21', '2027-09-24', 'F');
setRange('2027-09-27', '2027-09-30', 'N');

// Oktober 2027
setDay('2027-10-03', 'HOLIDAY'); // Tag der Deutschen Einheit
setRange('2027-10-04', '2027-10-08', 'S');
setRange('2027-10-11', '2027-10-15', 'F');
setRange('2027-10-18', '2027-10-21', 'N');
setRange('2027-10-25', '2027-10-29', 'S');

// November 2027
setDay('2027-11-01', 'HOLIDAY'); // Allerheiligen
setRange('2027-11-02', '2027-11-05', 'F');
setRange('2027-11-08', '2027-11-11', 'N');
setRange('2027-11-15', '2027-11-19', 'S');
setRange('2027-11-23', '2027-11-26', 'F');
setRange('2027-11-29', '2027-11-30', 'N');

// Dezember 2027
setRange('2027-12-01', '2027-12-02', 'N');
setRange('2027-12-06', '2027-12-10', 'S');
setRange('2027-12-13', '2027-12-17', 'F');
setRange('2027-12-20', '2027-12-23', 'N');
setDay('2027-12-25', 'HOLIDAY'); // 1. Weihnachtstag
setDay('2027-12-26', 'HOLIDAY'); // 2. Weihnachtstag
setRange('2027-12-27', '2027-12-29', 'S');

const stats = { F: 0, S: 0, N: 0, FREE: 0, HOLIDAY: 0, total: 0 };
for (const code of Object.values(plan)) {
  stats[code] = (stats[code] || 0) + 1;
  stats.total++;
}
stats.work = stats.F + stats.S + stats.N;

const fixture = {
  group: GROUP,
  plan,
  meta: {
    source: 'Schichtplan 2027 (Januar–Dezember), Gruppe 3R6C 02',
    generatedAt: new Date().toISOString(),
    storageKeys: {
      plan: '@shift_plan',
      group: '@shift_group',
    },
    stats,
    holidayWithShift: {
      '2027-01-01': 'N',
      '2027-03-29': 'S',
      '2027-05-06': 'N',
      '2027-05-27': 'N',
    },
  },
};

const fixturePath = path.join(__dirname, '..', 'test-fixtures', '3r6c02-2027.json');
fs.writeFileSync(fixturePath, JSON.stringify(fixture, null, 2) + '\n', 'utf8');

const tsPath = path.join(__dirname, '..', 'lib', 'presetShiftPlan2027.ts');
const tsContent = `import AsyncStorage from '@react-native-async-storage/async-storage';
import { IS_STORE_RELEASE } from './appMode';
import {
  hasShiftPlanForYear,
  parseShiftPlanRaw,
  STORAGE_SHIFT_PLAN,
  STORAGE_SHIFT_PLAN_LAST_UPDATED,
  type ShiftPlanMap,
} from './shiftPlanStorage';

export const PRESET_GROUP_2027 = ${JSON.stringify(GROUP)};
export const STORAGE_SKIP_PRESET_2027 = '@skip_preset_2027';

export const PRESET_SHIFT_PLAN_2027: ShiftPlanMap = ${JSON.stringify(plan, null, 2)};

/** Lädt den kompletten Schichtplan 2026 & 2027 (3R6C 02) in AsyncStorage. */
export async function loadPreset2027Plan(): Promise<ShiftPlanMap> {
  const existing = parseShiftPlanRaw(await AsyncStorage.getItem(STORAGE_SHIFT_PLAN));
  const plan2026: ShiftPlanMap = {};
  const fixture2026 = require('../test-fixtures/3r6c02-gemini15-2026.json');
  for (const [k, v] of Object.entries((fixture2026?.plan || {}) as Record<string, string>)) {
    if (k.startsWith('2026-')) plan2026[k] = v;
  }
  const merged: ShiftPlanMap = { ...existing, ...plan2026, ...PRESET_SHIFT_PLAN_2027 };
  await AsyncStorage.setItem(STORAGE_SHIFT_PLAN, JSON.stringify(merged));
  await AsyncStorage.setItem('@shift_group', PRESET_GROUP_2027);
  await AsyncStorage.setItem(STORAGE_SHIFT_PLAN_LAST_UPDATED, new Date().toISOString());
  await AsyncStorage.removeItem(STORAGE_SKIP_PRESET_2027);
  return merged;
}

/** Lädt 2026 & 2027 automatisch einmalig (nur im persönlichen Modus, nicht im Store-Release). */
export async function ensurePreset2027Loaded(): Promise<{ plan: ShiftPlanMap; seeded: boolean }> {
  const existing = parseShiftPlanRaw(await AsyncStorage.getItem(STORAGE_SHIFT_PLAN));
  if (
    IS_STORE_RELEASE ||
    (hasShiftPlanForYear(existing, 2026) && hasShiftPlanForYear(existing, 2027))
  ) {
    return { plan: existing, seeded: false };
  }
  const skip = await AsyncStorage.getItem(STORAGE_SKIP_PRESET_2027);
  if (skip === '1') {
    return { plan: existing, seeded: false };
  }
  const merged = await loadPreset2027Plan();
  return { plan: merged, seeded: true };
}
`;
fs.writeFileSync(tsPath, tsContent, 'utf8');

console.log('Generated:', fixturePath);
console.log('Generated:', tsPath);
console.log('Stats:', stats);
