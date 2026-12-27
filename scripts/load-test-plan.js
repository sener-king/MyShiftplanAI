/**
 * Print / validate test fixture for @shift_plan comparison.
 *
 *   node scripts/build-gemini15-fixture.js   # regenerate fixture
 *   node scripts/load-test-plan.js           # show stats + sample keys
 *   node scripts/load-test-plan.js --json    # stdout plan only (for piping)
 *
 * To load in Expo app: paste plan into dev helper or merge via AsyncStorage in a
 * one-off dev screen — same shape as ImportPlanModal after buildPlanFromGroupResult.
 */
const fs = require('fs');
const path = require('path');

const fixturePath = path.join(__dirname, '..', 'test-fixtures', '3r6c02-gemini15-2026.json');
if (!fs.existsSync(fixturePath)) {
  console.error('Missing fixture. Run: node scripts/build-gemini15-fixture.js');
  process.exit(1);
}

const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const plan = fixture.plan || {};

if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify({ group: fixture.group, plan }, null, 2));
  process.exit(0);
}

const keys = Object.keys(plan).sort();
const sample = keys.slice(0, 10).map((k) => ({ [k]: plan[k] }));

console.log('Fixture:', fixturePath);
console.log('Group:', fixture.group, '(→ @shift_group)');
console.log('Days:', keys.length);
console.log('Meta stats:', fixture.meta?.stats);
console.log('Sample entries:', sample);
console.log('\nAsyncStorage import shape:');
console.log('  @shift_group =', JSON.stringify(fixture.group));
console.log('  @shift_plan   =', keys.length, 'keys');
