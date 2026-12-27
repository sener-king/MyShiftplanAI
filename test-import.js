/**
 * Schichtplan Import-Tester
 *
 * Aufruf:
 *   node test-import.js <bildpfad> [gruppe]
 *
 * Beispiele:
 *   node test-import.js C:\Users\ecevi\Downloads\schichtplan.jpg
 *   node test-import.js C:\Users\ecevi\Downloads\schichtplan.jpg "3R6C 02"
 *   node test-import.js foto.jpg "3R6C 02" anchor
 *
 * Ohne Gruppe: nur detect (zeigt gefundene Gruppen)
 * Mit Gruppe:  detect + extract (Beta) oder detect + anchor (Hybrid)
 */

const fs   = require('fs');
const path = require('path');
const http = require('http');

const SERVER = 'http://localhost:3001';
const JAHR   = 2026;

// ── Hilfe ─────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
if (args.length === 0 || args[0] === '--help') {
  console.log(`
Verwendung:
  node test-import.js <bildpfad> [gruppe]

Beispiele:
  node test-import.js foto.jpg
  node test-import.js foto.jpg "3R6C 02"
  node test-import.js foto.jpg "3R6C 02" anchor
`);
  process.exit(0);
}

const bildPfad  = args[0];
const gruppeArg = args[1] || null;
const modeArg   = (args[2] || 'extract').toLowerCase();

if (!fs.existsSync(bildPfad)) {
  console.error(`❌ Datei nicht gefunden: ${bildPfad}`);
  process.exit(1);
}

// ── Datei einlesen ─────────────────────────────────────────────────────────
const ext = path.extname(bildPfad).toLowerCase();
const mimeMap = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png',  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};
const mime   = mimeMap[ext] || 'image/jpeg';
const b64    = fs.readFileSync(bildPfad).toString('base64');

console.log(`\n📂 Datei:  ${bildPfad}`);
console.log(`📏 Größe:  ${(b64.length * 0.75 / 1024).toFixed(0)} KB`);
console.log(`🖼  MIME:   ${mime}`);
console.log(`🌐 Server: ${SERVER}\n`);

// ── HTTP POST Helper ───────────────────────────────────────────────────────
function post(endpoint, body) {
  return new Promise((resolve, reject) => {
    const data  = JSON.stringify(body);
    const url   = new URL(endpoint, SERVER);
    const opts  = {
      hostname: url.hostname,
      port:     url.port || 80,
      path:     url.pathname,
      method:   'POST',
      headers:  {
        'Content-Type':   'application/json',
        'Content-Length': Buffer.byteLength(data),
      },
    };
    const req = http.request(opts, (res) => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); }
        catch (e) { reject(new Error('Ungültige JSON-Antwort: ' + raw.slice(0, 200))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(180000, () => { req.destroy(new Error('Timeout nach 3 Min.')); });
    req.write(data);
    req.end();
  });
}

// ── Monats-Reihenfolge ─────────────────────────────────────────────────────
const MONATE = [
  'Januar','Februar','März','April','Mai','Juni',
  'Juli','August','September','Oktober','November','Dezember',
];

// ── Schichten ausgeben ─────────────────────────────────────────────────────
function printSchichten(monate, gruppe) {
  const SHIFT_ICONS = { F: '🔵', S: '🟠', N: '🟣', T: '🟢', FREI: '⬜', FREE: '⬜' };

  let total = 0;
  let byType = {};

  for (const monatName of MONATE) {
    // Schicht-Daten finden (flach oder gruppiert)
    let tage = null;
    const raw = monate[monatName];
    if (!raw) continue;

    // Flach: { "1": "F", "2": "S" }
    const keys = Object.keys(raw);
    const firstVal = raw[keys[0]];
    if (typeof firstVal === 'string') {
      tage = raw; // flach
    } else if (firstVal && typeof firstVal === 'object') {
      // Gruppiert: { "3R6C 02": { "1": "F" }, ... }
      const normGruppe = String(gruppe || '').trim().toLowerCase();
      const found = Object.entries(raw).find(([k]) =>
        k.trim().toLowerCase() === normGruppe
      );
      tage = found ? found[1] : null;
    }

    if (!tage || Object.keys(tage).length === 0) continue;

    // Nach Tagnummer sortieren
    const sorted = Object.entries(tage)
      .map(([d, s]) => ({ day: parseInt(d, 10), shift: String(s).trim() }))
      .filter(e => !isNaN(e.day))
      .sort((a, b) => a.day - b.day);

    total += sorted.length;
    for (const { shift } of sorted) {
      byType[shift] = (byType[shift] || 0) + 1;
    }

    // Monatszeile aufbauen
    const line = sorted
      .map(({ day, shift }) => {
        const icon = SHIFT_ICONS[shift] || '❓';
        return `${String(day).padStart(2,' ')}:${icon}${shift}`;
      })
      .join('  ');

    console.log(`  ${monatName.padEnd(10)} │ ${line}`);
  }

  console.log('\n  ────────────────────────────────────────────────');
  console.log(`  Gesamt: ${total} Einträge`);
  for (const [k, v] of Object.entries(byType).sort((a,b) => b[1]-a[1])) {
    const icon = SHIFT_ICONS[k] || '❓';
    console.log(`    ${icon} ${k.padEnd(8)}: ${v} Tage`);
  }
}

// ── Hauptprogramm ──────────────────────────────────────────────────────────
async function main() {
  // ── PHASE 1: DETECT ────────────────────────────────────────────────────
  console.log('━'.repeat(60));
  console.log('📡 PHASE 1: Gruppen erkennen (detect)…');
  console.log('━'.repeat(60));

  let detectResult;
  try {
    const resp = await post('/api/analyze/schichtplan', {
      image: b64, mime_type: mime, phase: 'detect',
    });
    detectResult = resp.result || resp;
  } catch (e) {
    console.error('❌ Detect fehlgeschlagen:', e.message);
    console.error('   → Läuft der Server? (npm run server)');
    process.exit(1);
  }

  console.log(`\n✅ Detect OK`);
  console.log(`   Werk:      ${detectResult.werk || '—'}`);
  console.log(`   Plan-Nr.:  ${detectResult.plan_nr || '—'}`);
  console.log(`   Jahr:      ${detectResult.jahr || '—'}`);
  console.log(`   Markiert:  ${detectResult.markierte_gruppe || '—'}`);
  console.log(`   Gruppen:   ${(detectResult.gruppen || []).join(', ') || '—'}`);

  const gruppen = detectResult.gruppen || [];
  if (gruppen.length === 0) {
    console.log('\n⚠️  Keine Gruppen erkannt. Bild zu unscharf oder falscher Plan-Typ.');
    process.exit(0);
  }

  // Gruppe auswählen
  const gruppe = gruppeArg || detectResult.markierte_gruppe || gruppen[0];
  if (!gruppe) {
    console.log('\nTipp: Gib eine Gruppe als 2. Argument an:');
    console.log(`  node test-import.js ${bildPfad} "${gruppen[0]}"`);
    process.exit(0);
  }

  if (!gruppeArg) {
    console.log(`\n💡 Keine Gruppe angegeben → nehme markierte/erste: "${gruppe}"`);
    console.log(`   (Andere verfügbar: ${gruppen.join(', ')})`);
  }

  if (modeArg === 'anchor') {
    console.log('\n' + '━'.repeat(60));
    console.log(`📡 PHASE 2: Anchor (Hybrid) für "${gruppe}"…`);
    console.log('━'.repeat(60));
    let anchorResult;
    try {
      const resp = await post('/api/analyze/schichtplan', {
        image: b64, mime_type: mime, phase: 'anchor',
        gruppe, jahr: JAHR,
      });
      anchorResult = resp.result || resp;
    } catch (e) {
      console.error('❌ Anchor fehlgeschlagen:', e.message);
      process.exit(1);
    }
    console.log('\n✅ Anchor OK');
    console.log(JSON.stringify(anchorResult, null, 2));
    const outFile = `anchor-${gruppe.replace(/\s+/g, '_')}-${Date.now()}.json`;
    fs.writeFileSync(outFile, JSON.stringify(anchorResult, null, 2), 'utf8');
    console.log(`\n💾 Anchor gespeichert: ${outFile}\n`);
    return;
  }

  // ── PHASE 2: EXTRACT ───────────────────────────────────────────────────
  console.log('\n' + '━'.repeat(60));
  console.log(`📡 PHASE 2: Schichten extrahieren für "${gruppe}"…`);
  console.log('━'.repeat(60));
  console.log('   (Dauer: 20–60 Sekunden)');

  let extractResult;
  try {
    const resp = await post('/api/analyze/schichtplan', {
      image: b64, mime_type: mime, phase: 'extract',
      gruppe, jahr: JAHR,
    });
    extractResult = resp.result || resp;
  } catch (e) {
    console.error('❌ Extract fehlgeschlagen:', e.message);
    process.exit(1);
  }

  console.log(`\n✅ Extract OK`);
  const monate = extractResult.monate || {};
  const anzahlMonate = Object.keys(monate).length;
  console.log(`   Monate mit Einträgen: ${anzahlMonate}\n`);

  if (anzahlMonate === 0) {
    console.log('⚠️  Keine Schichten gefunden.');
    console.log('   → Rohdaten:');
    console.log(JSON.stringify(extractResult, null, 2).slice(0, 1000));
    process.exit(0);
  }

  console.log('━'.repeat(60));
  console.log(`📅 SCHICHTEN für "${gruppe}":`);
  console.log('━'.repeat(60));
  printSchichten(monate, gruppe);

  const outFile = `schichten-${gruppe.replace(/\s+/g,'_')}-${Date.now()}.json`;
  fs.writeFileSync(outFile, JSON.stringify(extractResult, null, 2), 'utf8');
  console.log(`\n💾 Rohdaten gespeichert: ${outFile}`);
  console.log('\n   Prüfe oben ob die Schichten korrekt sind.');
  console.log('   Wenn nicht → sende die JSON-Datei zur Analyse.\n');
}

main().catch(e => {
  console.error('\n💥 Unerwarteter Fehler:', e.message);
  process.exit(1);
});
