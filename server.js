/**
 * Schichtplan & Lohncheck API
 * Schichtplan: Gemini Vision (detect/extract/full) — Claude optional als Fallback.
 * Lohncheck: Claude Haiku.
 * Kompatibel mit ImportPlanModal: phase legend | detect | anchor | extract | full | personal + Legacy ohne phase.
 */

const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const Anthropic = require('@anthropic-ai/sdk');
const { GoogleGenerativeAI } = require('@google/generative-ai');
require('dotenv').config();

const PORT = process.env.PORT || 3001;
const HOST = '0.0.0.0';
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

/** Komma-getrennte Modellkette — 2.5-flash zuerst; bei 404/429/503 nächstes aktuelles Flash-Modell. */
const GEMINI_SCHICHTPLAN_MODELS = (
  process.env.GEMINI_SCHICHTPLAN_MODELS ||
  'gemini-2.5-flash,gemini-flash-latest,gemini-3.5-flash,gemini-3.1-flash-lite'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/** Nach erschöpfter Gemini-Kette: Claude Haiku Vision (Standard: an). */
const GEMINI_SCHICHTPLAN_USE_CLAUDE_FALLBACK =
  String(process.env.GEMINI_SCHICHTPLAN_USE_CLAUDE_FALLBACK ?? 'true').toLowerCase() !== 'false';

/** true: phase=legend ohne API — DEFAULT_MGB_LEGEND (spart 1 Gemini-Aufruf pro Import). */
const GEMINI_SCHICHTPLAN_SKIP_LEGEND =
  String(process.env.GEMINI_SCHICHTPLAN_SKIP_LEGEND || '').toLowerCase() === 'true';

const GEMINI_QUOTA_EXHAUSTED_MSG =
  'Gemini-Kontingent erschöpft. Bitte später erneut versuchen oder Schichtplan manuell unter Einstellungen → Grundplan einrichten (ohne Foto).';

/** Detect: Metadaten + Gruppenliste. Extract: kompaktes monate-JSON (kann groß werden). */
const GEMINI_DETECT_MAX_TOKENS = Math.max(8192, parseInt(process.env.GEMINI_DETECT_MAX_TOKENS || '8192', 10) || 8192);
const GEMINI_EXTRACT_MAX_TOKENS = Math.max(
  16384,
  parseInt(process.env.GEMINI_EXTRACT_MAX_TOKENS || '32768', 10) || 32768,
);

// Lohncheck + Schichtplan-Haiku-Fallback
const MODEL_LOHNCHECK = 'claude-haiku-4-5-20251001';

/** Schichtplan-Vision-Fallback (gleiches Haiku wie Lohncheck, überschreibbar). */
const ANTHROPIC_SCHICHTPLAN_MODEL =
  String(process.env.ANTHROPIC_SCHICHTPLAN_MODEL || '').trim() || MODEL_LOHNCHECK;

const SCHICHTPLAN_ALL_PROVIDERS_FAILED_MSG =
  'Schichtplan: Gemini und Claude Haiku fehlgeschlagen. Bitte Schichtplan manuell unter Einstellungen → Grundplan einrichten (ohne Foto).';

if (!GEMINI_API_KEY) {
  console.error('Fehlt: GEMINI_API_KEY in .env (Schichtplan detect/extract)');
  process.exit(1);
}

if (!ANTHROPIC_API_KEY) {
  console.warn('Hinweis: ANTHROPIC_API_KEY fehlt — Lohncheck und Claude-Schichtplan-Fallback nicht verfügbar.');
}

const gemini = new GoogleGenerativeAI(GEMINI_API_KEY);
const anthropic = ANTHROPIC_API_KEY ? new Anthropic.default({ apiKey: ANTHROPIC_API_KEY }) : null;
const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// ============================================
// KONSTANTEN
// ============================================

const MONTH_DE = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

/** Mindestanzahl ausgelesener Schicht-Tage (Zellen mit Kürzel, nicht FREI) bei ~halbem Jahr+ — Plausibilität nach KI-Parse. */
const MIN_SCHICHTPLAN_SHIFT_DAYS = 28;

/**
 * phase=extract: Ein Monatsfoto liefert oft weniger als 28 Kürzel-Zellen — dann wäre 28 zu streng.
 * Ab ca. 6 Monaten im Ergebnis wieder volle Schwelle.
 */
function minRequiredShiftCellsForExtract(monthCount) {
  const n = Math.max(0, Math.min(12, Math.floor(Number(monthCount) || 0)));
  if (n <= 0) return MIN_SCHICHTPLAN_SHIFT_DAYS;
  if (n >= 6) return MIN_SCHICHTPLAN_SHIFT_DAYS;
  return Math.max(10, Math.round((MIN_SCHICHTPLAN_SHIFT_DAYS * n) / 12));
}

/** Eine Person / Gruppenzeile: typisch ~20–22 F/S/N pro Monat, max. ca. 300/Jahr — darüber meist falsche Zeile oder KI füllt jeden Tag. */
const MAX_GROUP_YEAR_WORK_SHIFTS = 300;
const MAX_GROUP_MONTH_WORK_SHIFTS = 28;
const DENSITY_FAIL_MIN_WORK_SHIFTS = 250;
const DENSITY_FAIL_MIN_RATIO = 0.92;
const WEEKEND_BLOCK_MIN_WORK_SHIFTS = 280;
const WEEKEND_BLOCK_MIN_RATIO = 0.35;
/** KI füllt oft jeden Kalendertag — typisch ~12–18 F/S/N pro Monat, nicht 25+. */
const HALLUCINATION_MONTH_WORK_MAX = 25;
const FULL_YEAR_FILL_WORK_MIN = 340;
const FULL_MONTH_FILL_WORK_MIN = 29;
const CONSECUTIVE_FILL_MIN_DAYS = 28;

function isWorkShiftToken(shiftRaw) {
  const u = String(shiftRaw ?? '').trim().toUpperCase();
  return u === 'F' || u === 'S' || u === 'N';
}

function countWorkShiftCells(monate) {
  if (!monate || typeof monate !== 'object') return 0;
  let n = 0;
  for (const monthVal of Object.values(monate)) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    const dayMaps = isDayKeyedRecord(monthVal) ? [monthVal] : Object.values(monthVal);
    for (const days of dayMaps) {
      if (!days || typeof days !== 'object') continue;
      for (const sh of Object.values(days)) {
        if (isWorkShiftToken(sh)) n++;
      }
    }
  }
  return n;
}

/** Detect halluziniert oft Schichtkürzel am Zeilenkopf („3R6C 02 F“ → „3R6C 02“). */
function sanitizeGroupName(name) {
  let s = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return s;
  let prev;
  do {
    prev = s;
    s = s.replace(/\s+([FSNT])$/i, '').trim();
  } while (s !== prev && s.length > 0);
  return s;
}

function dedupeSanitizedGroups(names) {
  const seen = new Set();
  const out = [];
  for (const raw of names || []) {
    const g = sanitizeGroupName(raw);
    if (!g) continue;
    const norm = normalizeGroupForMatch(g);
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(g);
  }
  return out;
}

function countMonthWorkShifts(days) {
  if (!days || typeof days !== 'object') return 0;
  let n = 0;
  for (const sh of Object.values(days)) {
    if (isWorkShiftToken(sh)) n++;
  }
  return n;
}

function hasConsecutiveCalendarFill(days) {
  const workDays = Object.entries(days || {})
    .filter(([, sh]) => isWorkShiftToken(sh))
    .map(([d]) => parseInt(String(d), 10))
    .filter((n) => Number.isFinite(n) && n >= 1)
    .sort((a, b) => a - b);
  if (workDays.length < CONSECUTIVE_FILL_MIN_DAYS) return false;
  if (workDays[0] !== 1) return false;
  let run = 1;
  for (let i = 1; i < workDays.length; i++) {
    if (workDays[i] === workDays[i - 1] + 1) run++;
    else if (workDays[i] > workDays[i - 1] + 1) break;
  }
  return run >= CONSECUTIVE_FILL_MIN_DAYS;
}

function assertMonateNotHallucinated(monate) {
  const work = countWorkShiftCells(monate);
  if (work >= FULL_YEAR_FILL_WORK_MIN) {
    throw new Error('KI hat alle Tage befüllt — nur sichtbare Kürzel');
  }
  for (const [monthName, monthVal] of Object.entries(monate || {})) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    const dayMaps = isDayKeyedRecord(monthVal) ? [monthVal] : Object.values(monthVal);
    for (const days of dayMaps) {
      if (!days || typeof days !== 'object') continue;
      const monthWork = countMonthWorkShifts(days);
      if (monthWork >= FULL_MONTH_FILL_WORK_MIN) {
        throw new Error('KI hat alle Tage befüllt — nur sichtbare Kürzel');
      }
      if (monthWork > HALLUCINATION_MONTH_WORK_MAX || hasConsecutiveCalendarFill(days)) {
        throw new Error(
          `KI hat in ${monthName} vermutlich jeden Kalendertag befüllt (${monthWork} F/S/N) — nur Zellen mit sichtbarem Kürzel (typisch 12–18 pro Monat).`,
        );
      }
    }
  }
}

function assertReasonableGroupExtract(monate, jahr) {
  assertMonateNotHallucinated(monate);
  const work = countWorkShiftCells(monate);
  const total = countMonateNestedCells(monate);
  if (work > MAX_GROUP_YEAR_WORK_SHIFTS) {
    throw new Error(
      `Extraktion unrealistisch: ${work} Arbeitsschichten (F/S/N) für ein Jahr — höchstens ca. ${MAX_GROUP_YEAR_WORK_SHIFTS} plausibel. ` +
        'Die KI hat vermutlich zu viele Tage befüllt (leere/freie Zellen mitlesen). Plan schärfer abfotografieren oder Gruppe prüfen.',
    );
  }
  for (const [monthName, monthVal] of Object.entries(monate || {})) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    const dayMaps = isDayKeyedRecord(monthVal) ? [monthVal] : Object.values(monthVal);
    for (const days of dayMaps) {
      if (!days || typeof days !== 'object') continue;
      let monthWork = 0;
      for (const sh of Object.values(days)) {
        if (isWorkShiftToken(sh)) monthWork++;
      }
      if (monthWork > MAX_GROUP_MONTH_WORK_SHIFTS) {
        throw new Error(
          `Extraktion unrealistisch in ${monthName}: ${monthWork} F/S/N-Tage (max. ca. ${MAX_GROUP_MONTH_WORK_SHIFTS}/Monat). ` +
            'Vermutlich falsche Zeile oder leere Rasterzellen als Schicht gelesen.',
        );
      }
    }
  }
  if (total > 0 && work > DENSITY_FAIL_MIN_WORK_SHIFTS && work / total > DENSITY_FAIL_MIN_RATIO) {
    throw new Error(
      `Extraktion unrealistisch: ${work} von ${total} Zellen sind F/S/N — zwischen Schichtblöcken müssen freie Tage fehlen. Bitte erneut importieren.`,
    );
  }
  const { workWeekend } = countWeekendWorkShifts(monate, jahr);
  if (
    work > WEEKEND_BLOCK_MIN_WORK_SHIFTS &&
    work > 0 &&
    workWeekend / work > WEEKEND_BLOCK_MIN_RATIO
  ) {
    throw new Error(
      `Extraktion unrealistisch: ${workWeekend} von ${work} F/S/N auf Sa/So (>35 %) — Wochentagszeile im Raster prüfen.`,
    );
  }
}

const TOP_LEVEL_NON_MONTH_KEYS = new Set([
  'jahr', 'werk', 'plan_nr', 'legende', 'schichten', 'markierte_gruppe', 'gruppen', 'monate',
  'success', 'gruppe', 'plan_typ', 'urlaube', 'sichtbare_monate',
]);

// ============================================
// PROMPTS
// ============================================

const SCHICHTPLAN_PROMPT = `Du bist ein universeller OCR-Experte für deutsche Industrieschichtpläne.
Deine Aufgabe ist es, die Struktur JEDES Schichtplans unabhängig vom Layout zu verstehen.

### ANALYSE-REGELN:
1. IDENTIFIKATION: Suche im Dokument nach dem Werksnamen, der Plan-ID und dem Kalenderjahr.
2. DYNAMISCHE GRUPPEN — ZEILENNAMEN LESEN: Identifiziere alle horizontalen Datenzeilen mit Gruppen-/Teamnamen (z. B. "3R6C 01", "Gruppe A"). Nutze die im Plan gedruckten Bezeichnungen exakt; die linke Textspalte bzw. Zeilenkopf ist die Quelle der Wahrheit, nicht die Spaltenposition.
3. FARBERKENNUNG: Prüfe, welche Zeile farblich (oft gelb oder hellblau) markiert ist. Dies ist die 'markierte_gruppe' des Nutzers.
4. LEGENDE (optional): Wenn eine Farb-/Symbol-Legende oder Kürzelerklärung sichtbar ist, mappe jedes Kürzel (F, S, N, G, T, …) auf die dort definierte Bedeutung. Fehlt eine Legende, nutze übliche Schichtkürzel (F/S/N) konsistent zum Raster.
5. VOLLSTÄNDIGKEIT & MEHRERE MONATE / JAHRWECHSEL: Extrahiere jeden sichtbaren Kalendertag im Dokument für jede gefundene Gruppe (ISO-Datum im Feld "jahr" des Plans). Wenn mehrere Monate oder Randtage eines Nachbarjahrs im Raster stehen, ordne jedes Kürzel dem echten Kalenderdatum zu — nicht nur nach Monatsüberschrift raten. Tage aus dem Vormonat/Nachmonat im Raster gehören zum korrekten ISO-Datum (Jahresgrenze beachten). Keine erfundenen Tage außerhalb des sichtbaren Rasters.
6. RASTER — WOCHENTAGSZEILE IST PFLICHT (Mo Di Mi Do Fr Sa So):
   Jeder Monatsblock hat eine Kopfzeile Mo Di Mi Do Fr Sa So. Diese Zeile legt fest, welche Spalte welcher Wochentag ist — NIEMALS nur nach Spaltenindex (Spalte 3 ≠ Tag 3).
   Kreuzprüfung: Gedruckte Tagesnummer (1–31) + Wochentagsspalte → ISO-Datum. Stimmt die Kombination nicht mit dem Kalenderjahr überein, Zelle weglassen.
   Sa/So-Spalten: Nur importieren wenn in der Zelle ein explizites Schichtkürzel steht (F/S/N/T/G …). Leer, grau, schwarz, ■, ☑, Schraffur, „Arbeitsfrei“, „Werktage“ = kein Eintrag.
   Dunkelgraue / schwarze Wochenendfelder = arbeitsfrei, nicht F/S/N erfinden.
7. JAHRGRENZE: Randtage aus Vormonat/Nachmonat im Raster dem korrekten ISO-Datum zuordnen (Dez/Jan), nicht dem Monatsnamen über der Spalte raten.
8. DATUMSFORMAT: Jedes "date" als String exakt YYYY-MM-DD (z. B. 2026-05-14). Kein DD.MM.YYYY im JSON-Feld.

### AUSGABE (STRIKTES JSON — nur echte Werte aus dem Dokument, keine Platzhalter):
{
  "werk": "",
  "plan_nr": "",
  "jahr": 2026,
  "legende": { "Kürzel": "Bedeutung" },
  "markierte_gruppe": "Name der markierten Zeile",
  "gruppen": ["Liste aller Gruppen"],
  "schichten": [
    { "date": "YYYY-MM-DD", "gruppe": "Gruppenname", "shift": "Kürzel" }
  ]
}

Antworte ausschließlich mit genau einem gültigen JSON-Objekt (kein Markdown, kein Text davor oder danach).`;

/** Nur Metadaten + Gruppenliste (schneller); schichten leer — ImportPlanModal phase=detect */
const SCHICHTPLAN_DETECT_PROMPT = `Du siehst einen deutschen Industrieschichtplan (Bild oder PDF).

AUFGABE — NUR Metadaten scannen, KEINE Tageszellen auslesen:
1. Werk / Standort, Plan-Nr., Kalenderjahr.
2. GRUPPEN ZÄHLEN: Zähle die DATENZELLEN-Zeilen und lies die GRUPPEN-/ZEILENNAMEN aus der linken Beschriftungsspalte oder dem Zeilenkopf (oft fett/hervorgehoben) — nicht aus Spaltenpositionen ableiten (z. B. „Zeile 01“, „Team A“, „Gruppe B“).
   Gruppenname = nur die Zeilenbeschriftung (z. B. „3R6C 02“). NIEMALS ein Schichtkürzel aus einer Rasterzelle an den Namen hängen (falsch: „3R6C 02 F“ — das F gehört nur in die Tageszelle).
   ╔══════════════════════════════════════════════════════════════════╗
   ║ NIEMALS Gruppen erfinden oder ergänzen, die im Bild NICHT       ║
   ║ explizit als Zeilenbezeichnung lesbar sind!                     ║
   ║ Wenn du z. B. nur „Zeile 01“, „Zeile 02“, „Team A“ siehst →    ║
   ║ gib genau diese zurück. NICHT eine weitere Zeile ergänzen!      ║
   ║ Lieber eine zu wenig als eine erfundene.                        ║
   ╚══════════════════════════════════════════════════════════════════╝
3. Welche Zeile ist mit Textmarker farbig markiert (gelb/grün/pink)?
   → Das ist die markierte_gruppe (nur Vorauswahl in der App, keine automatische Extraktion). Wenn keine Markierung sichtbar: null.
4. EINZEL-PERSONEN-KALENDER: Wenn das Dokument nur einen persönlichen Jahres-/Monatskalender zeigt (eine Schichtspur, „meine Schichten“, keine mehreren beschrifteten Gruppen-/Team-Zeilen wie z. B. „Zeile 01/02“ oder „Team A/B“), dann "plan_typ": "persoenlich", "gruppen": [] (leeres Array), "markierte_gruppe": null. Keine Gruppennamen erfinden.
5. TABELLARISCHER GRUPPEN-JAHRESPLAN (z. B. MGB mit Mo–So-Kopfzeile pro Monat, mehrere Gruppenzeilen wie „3R6C 01“): "plan_typ": "gruppen_raster". Erkennbar an Wochentagszeile Mo Di Mi Do Fr Sa So über den Tageszellen und mehreren horizontalen Schichtzeilen. Legende mit „Arbeitsfrei“ / „Werktage“ oder dunkelgraue Sa/So-Spalten → typisch gruppen_raster.
6. LEGENDE (optional): Nur wenn im Bild lesbar. Max. 12 Einträge. Schlüssel = ein Buchstabe/Kürzel (F, S, N, G, T). Werte kurz, ASCII, ohne Anführungszeichen/Zeilenumbrüche (z. B. "F": "Frueh", "S": "Spaet"). Keine langen Sätze — bricht JSON.
7. SICHTBARE MONATE: Welche Monatsblöcke (Überschrift „Januar", „Februar", …) sind im Bild tatsächlich lesbar?
   Ein Foto mit nur „Januar 2026" → "sichtbare_monate": ["Januar"].
   Zwei Monate sichtbar → genau diese beiden. NIEMALS Monate auflisten, deren Raster nicht im Bild ist.

AUSGABE — strikt ein JSON-Objekt, "schichten" immer leer, kein Markdown:
{
  "werk": "",
  "plan_nr": "",
  "plan_typ": "",
  "jahr": 2026,
  "markierte_gruppe": null,
  "sichtbare_monate": ["Januar"],
  "gruppen": ["Zeile 01", "Zeile 02", "Team A"],
  "legende": { "F": "Frueh", "S": "Spaet" },
  "schichten": []
}`;

/** MGB-Standard-Legende, wenn phase=legend unvollstaendig liefert. */
const DEFAULT_MGB_LEGEND = {
  unternehmen_kontext: 'MGB / Gruppen-Schichtplan',
  schicht_mapping: {
    F: 'Fruehschicht',
    S: 'Spaetschicht',
    N: 'Nachtschicht',
    T: 'Tagschicht',
  },
  sonderzeichen_mapping: {
    '*': 'Gesetzlicher Feiertag',
    '★F': 'Feiertag Stern-F — IMMER arbeitsfrei',
    '0': 'Freischicht fuer regelmaessige Nachtarbeit',
    '>': 'Freischicht gemaess MTV (nur Jahresende, z. B. 31.12.)',
    '*F': 'Feiertag Fruehschicht — IMMER arbeitsfrei',
    G: 'AZV / Gleitzeit',
  },
  hintergrund_mapping: {
    dunkelgrau_schwarz: 'Arbeitsfreie Werktage (Freischicht)',
    weiss_wochenende: 'Sonntagsruhe / Frei',
  },
  visuelle_regeln: [
    'dunkelgrau_schwarz ohne Buchstabe = Frei',
    'weiss am Wochenende = Frei',
  ],
};

/** Experten-Rahmen — Legend-, Anchor- und Extract-Phasen (einmal, unten referenziert). */
const SCHICHTPLAN_EXPERT_PREAMBLE = `
DU BIST EINE EXPERTEN-KI FÜR RASTER- UND SCHICHTPLAN-ANALYSE:
- Der Plan ist eine TABELLE: Zeilen = Schichtgruppen, Spalten = Kalendertage 01–31 pro Monatsblock.
- Vollständig DUNKELGRAU/SCHWARZ ohne Buchstabe = arbeitsfreier Werktag / Freischicht — NIEMALS ignorieren, als FREI zählen.
- ★F / Stern-F (*F): gesetzlicher Feiertag, IMMER arbeitsfrei — nicht als Schichtstart werten.
- Tage vom Jahresanfang bis VOR der ersten gedruckten Schicht-Zelle = FREI (nicht als Arbeitsstart werten).
- Startanker (start_datum, erster_schicht_typ) immer aus der ERSTEN gedruckten Schicht-Zelle der markierten Gruppe ableiten — kein festes Datum annehmen.
- BLOCK-ANALYSE: Rhythmus tageweise mitzählen; Rotation (Arbeit/Frei-Kette, Schichtfolge N/S/F o. ä.) aus dem Bild ableiten, nicht vorgeben.`;

/** Durchgehende visuelle Regeln — ergänzt den Experten-Rahmen (keine Doppelung der Tabellenstruktur). */
const SCHICHTPLAN_VISUAL_ANALYSIS_RULES = `
${SCHICHTPLAN_EXPERT_PREAMBLE}
DURCHEHENDE REGELN FÜR DIE VISUELLE ANALYSE:
- WEISS am Wochenende (Sa/So) ohne Kürzel = Sonntagsruhe / Frei.
- Kontinuität der Tage: dunkles Kästchen = freier Tag in der Zählung, kein „fehlender“ Tag.
- Weiße/helle Zelle mit gedrucktem F, S oder N = Schichtkürzel — NICHT mit arbeitsfrei verwechseln.
- Rhythmus NICHT durch graue/schwarze Frei-Zellen hindurch fortsetzen — nach FREI beginnt der nächste Block neu.
- Sa/So mit gedrucktem F/S/N = echte Schicht; leere dunkle Sa/So ohne Kürzel = FREI.
- Feiertag-Stern (*) / ★F / *F — IMMER arbeitsfrei; Schicht in derselben Zelle kann bleiben → FT oder *F.`;

/** Block-Rhythmus — baut auf Experten-Rahmen + visuelle Regeln auf. */
const SCHICHTPLAN_BLOCK_ANALYSIS_RULES = `
BLOCK- UND RHYTHMUS-ANALYSE (markierte Gruppe, sichtbare Monate):
SCHRITT-FUER-SCHRITT — jeden Kalendertag LAUT mitzählen (auch FREI-Tage):
- Arbeit = Zellen mit gedrucktem N, S oder F (Frühschicht).
- Frei = dunkelgrau/schwarz OHNE Buchstabe + leere Wochenenden (Sa/So ohne Kürzel) in der Pause nach einem Block.
- Nach FREI beginnt der nächste Block — Rhythmus nicht durch graue Zellen „durchrechnen“.
- Pflichtfeld detected_rotation_blocks — chronologisch in Bild-Reihenfolge, abwechselnd Arbeit und Frei:
  NEUES Format (bevorzugt): [ { "schicht": "N"|"S"|"F"|"Frei", "tage": <Anzahl> }, ... ]
  Alternativ ALT (Kompatibilität): { "schicht": "N"|"S"|"F", "arbeitstage": <Anzahl>, "freitage": <Anzahl> } pro Arbeitsblock.
- Längen (tage / arbeitstage / freitage) ausschließlich aus dem gezählten Raster — keine Standardlänge annehmen oder aus Beispielen übernehmen.
- S- und F-Blöcke können länger oder kürzer als N-Blöcke sein; jeden Block einzeln zählen, nicht auf dieselbe Länge setzen.`;

/** Nur Legende am Bildfuss — phase=legend (Symbole/Farben; kein Rotations-Rhythmus). */
const SCHICHTPLAN_LEGEND_PROMPT = `Analysiere NUR die Legende dieses Schichtplans (Planfuss/-kopf).
HINWEIS: Gesetzliche Feiertage berechnet die App nach Land/Region — KI erfindet keine Feiertage und zaehlt ★F/*F NICHT fuer den Rotations-Rhythmus (nur Symbole dokumentieren).
REGELN:
1. Ignoriere Gruppennamen, Tageszahlen und Schichtzellen im Raster — nur den Legenden-Block.
2. schicht_mapping: Buchstaben → Bedeutung (z. B. F=Frueh, S=Spaet, N=Nacht).
3. sonderzeichen_mapping wenn sichtbar: "0", ">", "*", "★F", "*F" (Feiertag = arbeitsfrei).
4. hintergrund_mapping: dunkelgrau_schwarz, weiss_wochenende.
5. visuelle_regeln: kurze Farb-/Symbol-Hinweise.
6. KEIN detected_rotation_blocks — Rhythmus liefert nur phase=anchor.
JSON:
{
  "schicht_mapping": {},
  "sonderzeichen_mapping": {},
  "hintergrund_mapping": {},
  "visuelle_regeln": []
}
Antworte NUR mit JSON. Keine Erklaerungen.`;

function sanitizeLegendMap(raw, maxEntries = 16, maxKeyLen = 12, maxValLen = 48) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= maxEntries) break;
    const key = String(k ?? '').trim().slice(0, maxKeyLen);
    if (!key) continue;
    const val = String(v ?? '').trim()
      .replace(/[\r\n\t"]/g, ' ')
      .replace(/\s+/g, ' ')
      .slice(0, maxValLen);
    if (!val) continue;
    out[key] = val;
  }
  return out;
}

function sanitizeVisuelleRegeln(raw, maxItems = 8, maxLen = 80) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    const s = String(item ?? '')
      .trim()
      .replace(/[\r\n\t"]/g, ' ')
      .replace(/\s+/g, ' ')
      .slice(0, maxLen);
    if (s) out.push(s);
  }
  return out;
}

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

function parseDetectedRotationBlocks(raw) {
  if (!Array.isArray(raw)) return null;
  const partial = {};
  let blocks = [];

  if (isChronologicalTageFormat(raw)) {
    const segments = [];
    for (const item of raw) {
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
    blocks = segmentsToOrderedBlocks(segments);
  } else {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const schicht = String(item.schicht ?? item.shift ?? '')
        .trim()
        .toUpperCase();
      if (schicht !== 'N' && schicht !== 'S' && schicht !== 'F') continue;
      const count = Math.max(
        0,
        parseInt(String(item.arbeitstage ?? item.count ?? ''), 10) || 0,
      );
      const free = Math.max(
        0,
        parseInt(String(item.freitage ?? item.free_after ?? ''), 10) || 0,
      );
      if (count <= 0 && free <= 0) continue;
      partial[schicht] = { count: count > 0 ? count : 0, free_after: free };
      blocks.push({ schicht, arbeitstage: count, freitage: free });
    }
  }

  for (const b of blocks) {
    partial[b.schicht] = {
      count: b.arbeitstage > 0 ? b.arbeitstage : 0,
      free_after: b.freitage,
    };
  }
  if (!blocks.length) return { pattern: null, detected_rotation_blocks: null };
  return { pattern: partial, detected_rotation_blocks: blocks };
}

function mergeLegendWithDefaults(partial) {
  const p = partial && typeof partial === 'object' ? partial : {};
  const sm = sanitizeLegendMap(p.schicht_mapping, 16, 8, 48);
  const sz = sanitizeLegendMap(p.sonderzeichen_mapping, 16, 8, 48);
  const hm = sanitizeLegendMap(p.hintergrund_mapping, 12, 24, 48);
  const vr = sanitizeVisuelleRegeln(p.visuelle_regeln);
  const hasCustom =
    Object.keys(sm).length > 0 ||
    Object.keys(sz).length > 0 ||
    Object.keys(hm).length > 0 ||
    vr.length > 0;
  const parsedBlocks = parseDetectedRotationBlocks(p.detected_rotation_blocks);
  const out = {
    unternehmen_kontext:
      String(p.unternehmen_kontext ?? '').trim().slice(0, 120) ||
      DEFAULT_MGB_LEGEND.unternehmen_kontext,
    schicht_mapping: { ...DEFAULT_MGB_LEGEND.schicht_mapping, ...sm },
    sonderzeichen_mapping: { ...DEFAULT_MGB_LEGEND.sonderzeichen_mapping, ...sz },
    hintergrund_mapping: { ...DEFAULT_MGB_LEGEND.hintergrund_mapping, ...hm },
    visuelle_regeln: vr.length > 0 ? vr : [...DEFAULT_MGB_LEGEND.visuelle_regeln],
    legend_erkannt: hasCustom || !!String(p.unternehmen_kontext ?? '').trim(),
  };
  return out;
}

/** KI-Antwort { legende, visuelle_regeln } → schicht_mapping / sonderzeichen_mapping / hintergrund_mapping. */
function legendPhaseRawToPartial(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  if (raw.schicht_mapping || raw.sonderzeichen_mapping || raw.hintergrund_mapping) {
    return raw;
  }
  const partial = {
    visuelle_regeln: raw.visuelle_regeln,
    unternehmen_kontext: raw.unternehmen_kontext,
  };
  const lg = raw.legende;
  if (!lg || typeof lg !== 'object' || Array.isArray(lg)) return partial;
  const sm = {};
  const sz = {};
  const hm = {};
  const LEER_KEYS = new Set(['leer', 'grau', 'weiss', 'weiß', 'white', 'gray', 'grey']);
  const SHIFT_LETTERS = new Set(['F', 'S', 'N', 'T', 'G']);
  for (const [k, v] of Object.entries(lg)) {
    const key = String(k ?? '').trim();
    if (!key) continue;
    const val = String(v ?? '').trim();
    const keyUpper = key.toUpperCase();
    if (key === '*' || key === '★F' || keyUpper === '*F' || keyUpper === 'FEIERTAG') {
      if (key === '★F' || keyUpper === '*F') sz['★F'] = val || 'Feiertag IMMER frei';
      else sz['*'] = val || 'Feiertag';
    } else if (LEER_KEYS.has(key.toLowerCase())) {
      hm.leer = val || 'Frei';
    } else if (key.length <= 2 && SHIFT_LETTERS.has(keyUpper)) {
      sm[keyUpper] = val;
    } else if (key.length <= 2) {
      sz[key] = val;
    } else {
      sm[key] = val;
    }
  }
  if (Object.keys(sm).length) partial.schicht_mapping = sm;
  if (Object.keys(sz).length) partial.sonderzeichen_mapping = sz;
  if (Object.keys(hm).length) partial.hintergrund_mapping = hm;
  return partial;
}

function normalizeLegendPhaseResult(raw) {
  return mergeLegendWithDefaults(legendPhaseRawToPartial(raw));
}

/** Textblock fuer Anchor/Extract-Prompts aus gespeicherter Legende. */
function formatLegendContextBlock(legend) {
  const lg = mergeLegendWithDefaults(legend);
  const lines = [];
  if (lg.unternehmen_kontext) lines.push(`Kontext: ${lg.unternehmen_kontext}`);
  const sm = Object.entries(lg.schicht_mapping || {});
  if (sm.length) {
    lines.push(`Schicht-Kuerzel: ${sm.map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  const sz = Object.entries(lg.sonderzeichen_mapping || {});
  if (sz.length) {
    lines.push(`Sonderzeichen: ${sz.map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  const hm = Object.entries(lg.hintergrund_mapping || {});
  if (hm.length) {
    lines.push(`Hintergruende: ${hm.map(([k, v]) => `${k}→${v}`).join('; ')}`);
  }
  const vr = lg.visuelle_regeln || [];
  if (vr.length) {
    lines.push(`Visuelle Regeln: ${vr.join('; ')}`);
  }
  if (!lines.length) return '';
  return `\nLEGENDE (Planfuss, fuer Kuerzel/Farben verbindlich):\n${lines.join('\n')}\n`;
}

const SCHICHTPLAN_ANCHOR_PROMPT_BASE = `Finde START-ANKER und ROTATIONS-BLOECKE fuer NUR die markierte Gruppe (visuelles Raster dieser Zeile).
HINWEIS: Gesetzliche Feiertage berechnet die App nach Land/Region — ★F/*F fuer den Rotations-Rhythmus IGNORIEREN (nicht mitzaehlen, nicht als Schichtstart), aber sichtbare ★F-Tage separat melden.
FOKUS: Rotierendes Block-Raster der markierten Gruppe — chronologisch Arbeit/Frei mitzaehlen.
EXPLIZIT IM BILD SUCHEN:
a) Erste regulaere Schicht-Zelle (gedrucktes N, S oder F) — z. B. N am 2026-01-05; NICHT ★F und NICHT dunkelgrau ohne Buchstabe.
b) Arbeit/Frei-Ketten: jeden Kalendertag mitzaehlen — Arbeit = N/S/F-Zelle, Frei = dunkelgrau/leer; detected_rotation_blocks chronologisch {schicht, tage}.
c) Feiertags-Symbol-Tage ★F / *F: alle sichtbaren Zellen mit Stern-F im Raster erfassen (feiertage_erkannt und/oder overlay_days).
REGELN:
1. Zeile der markierten Gruppe (hervorgehoben oder vom Nutzer genannt).
2. ERSTE Schicht-Zelle mit gedrucktem F, S oder N — NICHT ★F/*F und NICHT dunkelgrau ohne Buchstabe.
3. Dunkelgrau/schwarz ohne Buchstabe = FREI (Kalendertag mitzaehlen, Rhythmus bricht danach neu an).
4. Tage VOR der ersten Schicht-Zelle = FREI.
5. startDatum / start_datum = Spalten-Datum (YYYY-MM-DD) ueber der ersten Schicht-Zelle.
6. initialSchicht / erster_schicht_typ = N, S oder F dieser Zelle.
7. Pflicht detected_rotation_blocks — chronologisch, abwechselnd Arbeit und Frei (Format mit tage bevorzugt).
8. SONDERZEICHEN fuer Rhythmus IGNORIEREN (★F, *, >, <, 0 zaehlen NICHT als Schichtstart) — App mappt sie separat.
9. symbol_mapping (optional): {"★F":"HOLIDAY","*":"HOLIDAY",">":"MTV","<":"AZV","0":"FN"} — aus Legende/Bild.
10. feiertage_erkannt (optional): sichtbare ★F-Tage — [{ "datum": "YYYY-MM-DD", "symbol": "★F", "typ": "Feiertag" }, ...].
11. overlay_days (optional): weitere Sonderzellen ★F/*/>/< /0 — [{ "datum": "YYYY-MM-DD", "code": "HOLIDAY"|"MTV"|"AZV"|"FN" }]. Leer [] wenn unsicher.
Beispiel (nur JSON-Struktur — alle Werte aus dem Bild lesen): startDatum "YYYY-MM-DD", initialSchicht "N|S|F", detected_rotation_blocks mit tage aus dem Raster.
${SCHICHTPLAN_VISUAL_ANALYSIS_RULES}
${SCHICHTPLAN_BLOCK_ANALYSIS_RULES}
JSON (Werte nur aus dem Bild — keine festen Daten/Muster):
{
  "startDatum": "YYYY-MM-DD",
  "initialSchicht": "N",
  "gruppe": "Gruppenname",
  "symbol_mapping": { "★F": "HOLIDAY", "*": "HOLIDAY", ">": "MTV", "<": "AZV", "0": "FN" },
  "feiertage_erkannt": [{ "datum": "2026-01-01", "symbol": "★F", "typ": "Feiertag" }],
  "overlay_days": [],
  "detected_rotation_blocks": [
    { "schicht": "N", "tage": "<Anzahl aus dem Raster>" },
    { "schicht": "Frei", "tage": "<Anzahl aus dem Raster>" }
  ]
}
Antworte NUR mit JSON.`;

/** Hybrid-Import: nur Startanker — keine festen Kalenderdaten im Code (nur KI + Legende). */
function buildSchichtplanAnchorPrompt(gruppe, jahr, legend) {
  const legendBlock = formatLegendContextBlock(legend);
  return `${SCHICHTPLAN_ANCHOR_PROMPT_BASE}
Markierte Gruppe (exakt): "${gruppe}"
Kalenderjahr-Kontext: ${jahr}
${legendBlock}`;
}

function normalizeAnchorPhaseResult(raw, gruppeRequested, jahr) {
  const gruppe = sanitizeGroupName(raw?.gruppe) || sanitizeGroupName(gruppeRequested);
  if (!gruppe) throw new Error('Anchor: gruppe fehlt in der KI-Antwort.');
  const typ = String(
    raw?.erster_schicht_typ ??
      raw?.initialSchicht ??
      raw?.initial_schicht ??
      raw?.start_shift ??
      raw?.anchor_shift ??
      '',
  )
    .trim()
    .toUpperCase();
  const erster_schicht_typ = typ === 'S' || typ === 'F' ? typ : typ === 'N' ? 'N' : null;
  if (!erster_schicht_typ) {
    throw new Error('Anchor: erster_schicht_typ (N/S/F) konnte nicht gelesen werden.');
  }
  const start_datum = String(
    raw?.start_datum ?? raw?.startDatum ?? raw?.start_date ?? raw?.anchor_date ?? '',
  ).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start_datum)) {
    throw new Error('Anchor: start_datum (YYYY-MM-DD) fehlt oder ungültig.');
  }
  const y = parseInt(start_datum.slice(0, 4), 10);
  if (Number.isFinite(y) && y !== jahr) {
    console.warn(`Anchor: start_datum Jahr ${y} weicht von ${jahr} ab — übernehme ${start_datum}.`);
  }
  let pattern = null;
  let detected_rotation_blocks = null;
  const rawPat = raw?.pattern;
  if (rawPat && typeof rawPat === 'object' && !Array.isArray(rawPat)) {
    const partial = {};
    for (const key of ['N', 'S', 'F']) {
      const blk = rawPat[key];
      if (!blk || typeof blk !== 'object') continue;
      const countRaw = blk.count;
      const freeRaw = blk.free_after;
      if (countRaw == null && freeRaw == null) continue;
      partial[key] = {
        count: Math.max(0, parseInt(String(countRaw ?? ''), 10) || 0),
        free_after: Math.max(0, parseInt(String(freeRaw ?? ''), 10) || 0),
      };
    }
    if (Object.keys(partial).length > 0) pattern = partial;
  }
  const fromDetected = parseDetectedRotationBlocks(raw?.detected_rotation_blocks);
  if (fromDetected?.detected_rotation_blocks?.length) {
    detected_rotation_blocks = fromDetected.detected_rotation_blocks;
    if (!pattern && fromDetected.pattern) pattern = fromDetected.pattern;
  }
  const symbolRaw =
    raw?.symbol_mapping ?? raw?.sonderzeichen_regeln ?? raw?.sonderzeichen_mapping;
  const symbol_mapping = sanitizeSymbolMapping(symbolRaw);
  const feiertage_erkannt = sanitizeFeiertageErkannt(raw?.feiertage_erkannt);
  const overlayFromFeiertage = feiertageErkanntToOverlayDays(feiertage_erkannt);
  const overlay_days = mergeOverlayDayLists(
    overlayFromFeiertage,
    sanitizeOverlayDays(raw?.overlay_days),
  );
  const specialFromOverlay = overlayDaysToSpecialDays(overlay_days);
  const rawSpecial =
    raw?.special_days ?? raw?.sondertage ?? raw?.sondertage_override;
  const special_days =
    rawSpecial && typeof rawSpecial === 'object' && !Array.isArray(rawSpecial)
      ? { ...specialFromOverlay, ...rawSpecial }
      : specialFromOverlay;

  const out = {
    gruppe,
    erster_schicht_typ,
    start_datum,
    pattern,
    symbol_mapping,
    overlay_days,
    sonderzeichen_regeln: symbol_mapping,
  };
  if (detected_rotation_blocks) out.detected_rotation_blocks = detected_rotation_blocks;
  if (feiertage_erkannt.length > 0) out.feiertage_erkannt = feiertage_erkannt;
  if (Object.keys(special_days).length > 0) out.special_days = special_days;
  return out;
}

/** Rhythmus nur aus Anchor-Phase — Legenden-Blocks werden nicht mehr gemischt. */
const DEFAULT_ANCHOR_SYMBOL_MAPPING = {
  '★F': 'HOLIDAY',
  '*': 'HOLIDAY',
  '>': 'MTV',
  '<': 'AZV',
  '0': 'FN',
};

function sanitizeSymbolMapping(raw) {
  const base = { ...DEFAULT_ANCHOR_SYMBOL_MAPPING };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const allowed = new Set(['HOLIDAY', 'FT', 'MTV', 'AZV', 'FN', 'FREE', 'FREI']);
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k ?? '').trim().slice(0, 8);
    if (!key) continue;
    const code = String(v ?? '')
      .trim()
      .toUpperCase();
    if (allowed.has(code)) base[key] = code === 'FREI' ? 'FREE' : code;
  }
  return base;
}

function sanitizeOverlayDays(raw, maxItems = 64) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const allowed = new Set(['HOLIDAY', 'FT', 'MTV', 'AZV', 'FN', 'FREE']);
  for (const item of raw) {
    if (out.length >= maxItems) break;
    if (!item || typeof item !== 'object') continue;
    const datum = String(item.datum ?? item.date ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) continue;
    const code = String(item.code ?? item.symbol ?? '')
      .trim()
      .toUpperCase();
    const mapped = code === 'FREI' ? 'FREE' : code;
    if (!allowed.has(mapped)) continue;
    out.push({ datum, code: mapped });
  }
  return out;
}

/** KI: sichtbare ★F-Zellen im Scan — wird in overlay_days / special_days gemergt. */
function sanitizeFeiertageErkannt(raw, maxItems = 64) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (out.length >= maxItems) break;
    if (!item || typeof item !== 'object') continue;
    const datum = String(item.datum ?? item.date ?? '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datum) || seen.has(datum)) continue;
    seen.add(datum);
    const symbol = String(item.symbol ?? '★F').trim().slice(0, 8) || '★F';
    const typ = String(item.typ ?? item.type ?? 'Feiertag')
      .trim()
      .slice(0, 32);
    out.push({ datum, symbol, typ: typ || 'Feiertag' });
  }
  return out;
}

function feiertageErkanntToOverlayDays(feiertage) {
  return feiertage.map((f) => ({ datum: f.datum, code: 'HOLIDAY' }));
}

function mergeOverlayDayLists(primary, secondary, maxItems = 64) {
  const out = [];
  const seen = new Set();
  for (const list of [primary, secondary]) {
    for (const item of list) {
      if (out.length >= maxItems) break;
      if (!item?.datum || seen.has(item.datum)) continue;
      seen.add(item.datum);
      out.push(item);
    }
  }
  return out;
}

function overlayDaysToSpecialDays(overlayDays) {
  const out = {};
  for (const { datum, code } of overlayDays) {
    out[datum] = code;
  }
  return out;
}

function mergeAnchorWithLegendBlocks(anchor, legendCtx) {
  if (!anchor || typeof anchor !== 'object') return anchor;
  const merged = { ...anchor };
  const anchorParsed = parseDetectedRotationBlocks(anchor.detected_rotation_blocks);
  const legendParsed = legendCtx
    ? parseDetectedRotationBlocks(legendCtx.detected_rotation_blocks)
    : null;
  if (
    !anchorParsed?.detected_rotation_blocks?.length &&
    legendParsed?.detected_rotation_blocks?.length
  ) {
    merged.detected_rotation_blocks = legendParsed.detected_rotation_blocks;
    if (!merged.pattern && legendParsed.pattern) merged.pattern = legendParsed.pattern;
  }
  return merged;
}

/** Persönlicher Jahresplan: Monate als Zeilen, Tage 1–31 als Spalten — phase=personal|full */
const SCHICHTPLAN_PERSONAL_PROMPT = `Du analysierst einen persönlichen deutschen JAHRESPLAN (Jahresplan einer Person).

LAYOUT (typisch MGB):
- Kopf: Name der Person im Plan-Kopf, MGB-Nr., GRUPPE, JAHR — GRUPPE aus Kopf lesen (kein fester Name im Prompt)
- Raster: JEDE ZEILE = Monat, SPALTEN = Tage 1–31 (eine Zelle = ein Datum)
- Rechts Summenspalten / Bilanz — nicht als Tageszellen lesen

STRENG — NUR MARKIERTE ZELLEN (kein Gruppen-Schichtraster):
- Leere weiße Zellen OHNE Buchstabe = normaler Arbeitstag → NICHT exportieren, Feld weglassen.
- Schwarze Wochenend-Zellen ohne Kürzel (Sa/So) → NICHT exportieren.
- NUR Zellen mit lesbarem Kürzel im Raster exportieren (typisch 80–150 Einträge/Jahr, NIEMALS alle 365 Tage).

LEGENDE Persönlicher Plan (F ≠ Frühschicht):
- F = Arbeitsfrei (grüne Zelle) — NICHT Frühschicht, NICHT „Früh“
- T / TU = Tarifurlaub, TV = Zusatzurlaub, * = Feiertag, Z/G = AZV, K = Krank, O/FN = Nachtfrei, NS = Ausfall
- Dieser Plan enthält KEIN Früh/Spät/Nacht-Raster — NIEMALS N, S oder F als Schichtrotation erfinden oder für leere Arbeitstage setzen.
- Wenn du N oder S ausgibst, obwohl sie im Bild nicht in der Zelle stehen → Antwort ungültig.

VERBOTEN:
- Jeden Kalendertag befüllen, Muster N-S-F-N erfinden, leere Zellen mit Schichtkürzeln füllen.
- Frühschicht/Spätschicht/Nacht (F/S/N als Dienst) — das ist ein ANDERER Plantyp (Gruppenplan).

BILANZ (falls sichtbar, z. B. „TU Genommen“ / „TU Anspruch“):
Optional "validierung": { "tu_genommen": 17, "tu_anspruch": 30 } — Zahlen aus Bilanz/Summenzeile.

Antwort: reines JSON, kein Markdown.

Format A (bevorzugt):
{
  "jahr": 2026,
  "gruppe": "3R6C 02",
  "plan_typ": "persoenlich",
  "tage": [
    { "datum": "2026-01-01", "typ": "Feiertag", "symbol": "*" },
    { "datum": "2026-06-01", "typ": "Tarifurlaub", "symbol": "T", "code": "T" }
  ],
  "validierung": { "tu_genommen": 17, "tu_anspruch": 30 }
}

Format B (alternativ kompakt):
{
  "jahr": 2026,
  "gruppe": "3R6C 02",
  "plan_typ": "persoenlich",
  "monate": { "Januar": { "1": "*" }, "Juni": { "1": "T", "19": "F" } },
  "urlaube": [{ "startDate": "2026-06-01", "endDate": "2026-06-14", "title": "Urlaub" }]
}
Bei "tage": datum YYYY-MM-DD; code/symbol/typ konsistent (symbol z. B. T, TV, F, *). Monatsnamen Deutsch, Tage "1".."31".`;

function buildPersonalSchichtplanPrompt(gruppeHint) {
  const g = gruppeHint ? sanitizeGroupName(String(gruppeHint).trim()) : '';
  if (!g) return SCHICHTPLAN_PERSONAL_PROMPT;
  return `${SCHICHTPLAN_PERSONAL_PROMPT}\n\nHinweis Anfrage: Ziel-GRUPPE „${g}" — mit Plan-Kopf abgleichen.`;
}

/**
 * Erzeugt eine Textdarstellung des Monatskalenders (Mo–So) als Orientierungshilfe für die KI.
 * Gibt { monatName, daysInMonth, calendarText } zurück.
 */
function buildCalendarReference(jahr, monatNr) {
  const monatName = MONTH_DE[monatNr - 1];
  // Erster Wochentag: 0=So,1=Mo,...,6=Sa → umrechnen auf Mo-Basis 0=Mo..6=So
  const firstDay = new Date(jahr, monatNr - 1, 1).getDay();
  const firstDayMon = (firstDay + 6) % 7;
  const daysInMonth = new Date(jahr, monatNr, 0).getDate();

  let cal = `${monatName} ${jahr} (${daysInMonth} Tage)\n`;
  cal += 'Mo  Di  Mi  Do  Fr  Sa  So\n';

  let day = 1;
  let row = '    '.repeat(firstDayMon);
  let col = firstDayMon;

  while (day <= daysInMonth) {
    row += String(day).padStart(2, ' ') + '  ';
    col++;
    if (col === 7) {
      cal += row.trimEnd() + '\n';
      row = '';
      col = 0;
    }
    day++;
  }
  if (row.trim()) cal += row.trimEnd() + '\n';

  return { monatName, daysInMonth, calendarText: cal };
}

function normalizeGroupForMatch(s) {
  return String(s || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function canonicalGermanMonthName(raw) {
  const low = String(raw || '').trim().toLowerCase();
  if (!low) return null;
  if (low === 'märz' || low === 'maerz' || low === 'mrz') return 'März';
  for (const name of MONTH_DE) {
    if (name.toLowerCase() === low) return name;
  }
  return null;
}

function isDayKeyedRecord(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const keys = Object.keys(obj);
  if (keys.length === 0) return false;
  return keys.every((k) => /^\d{1,2}$/.test(k));
}

function daysInMonthForGermanName(jahr, monatName) {
  const idx = MONTH_DE.indexOf(monatName);
  if (idx < 0) return 31;
  return new Date(jahr, idx + 1, 0).getDate();
}

/** Normalisiert Zellenwert aus KI: F/S/N, FREI (grau/schwarz), FT/* (Feiertag). */
function normalizeExtractedDayShift(shiftRaw) {
  let sh = String(shiftRaw ?? '').trim();
  if (!sh) return null;
  const u = sh.toUpperCase().replace(/\s+/g, '');
  if (u === 'FREE' || u === 'FREI' || u === '-' || u === '■' || u === 'ARBEITSFREI') return 'FREI';
  if (u === '*' || u === 'FT' || u === '*F' || u === 'F*' || u === '★F' || u === 'FEIERTAG' || u === 'HOLIDAY') return 'FT';
  if (u.startsWith('*') && (u.endsWith('F') || u.length <= 3)) return 'FT';
  if (u.includes('★') && u.includes('F')) return 'FT';
  return sh;
}

function filterDayShiftsForMonth(daysMap, jahr, monatName) {
  const dim = daysInMonthForGermanName(jahr, monatName);
  const out = {};
  for (const [dayK, shiftRaw] of Object.entries(daysMap)) {
    const d = parseInt(String(dayK), 10);
    if (!Number.isFinite(d) || d < 1 || d > dim) continue;
    const sh = normalizeExtractedDayShift(shiftRaw);
    if (!sh) continue;
    out[String(d)] = sh;
  }
  return out;
}

function parseSichtbareMonate(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const name = canonicalGermanMonthName(item);
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

/** Entfernt Monate außerhalb detect-Liste; wirft wenn KI zu viele Monate lieferte. */
function restrictMonateToVisibleMonths(monate, sichtbareMonate, requestId) {
  if (!sichtbareMonate || sichtbareMonate.length === 0) return monate;
  const allowed = new Set(sichtbareMonate);
  const out = {};
  const dropped = [];
  for (const [monthName, monthVal] of Object.entries(monate || {})) {
    if (allowed.has(monthName)) out[monthName] = monthVal;
    else dropped.push(monthName);
  }
  if (dropped.length > 0) {
    console.warn(
      `[${requestId}] Monate außerhalb sichtbare_monate entfernt: ${dropped.join(', ')} (erlaubt: ${sichtbareMonate.join(', ')})`,
    );
  }
  const extractedCount = Object.keys(monate || {}).length;
  if (sichtbareMonate.length <= 2 && extractedCount > sichtbareMonate.length + 1) {
    throw new Error(
      `KI hat ${extractedCount} Monate extrahiert, im Bild sind nur ${sichtbareMonate.join(', ')} sichtbar — bitte nur den sichtbaren Ausschnitt fotografieren.`,
    );
  }
  return out;
}

function isoDateFromGermanMonthDay(jahr, monatName, day) {
  const idx = MONTH_DE.indexOf(monatName);
  if (idx < 0) return null;
  const d = parseInt(String(day), 10);
  if (!Number.isFinite(d) || d < 1) return null;
  const dim = daysInMonthForGermanName(jahr, monatName);
  if (d > dim) return null;
  return `${jahr}-${pad2(idx + 1)}-${pad2(d)}`;
}

/** 0=So, 6=Sa (JavaScript getDay) */
const WEEKDAY_DE_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function weekdayFromIsoDate(dateStr) {
  const d = new Date(`${dateStr}T12:00:00`);
  return Number.isNaN(d.getTime()) ? -1 : d.getDay();
}

function isoWeekdayDeShort(dateStr) {
  const w = weekdayFromIsoDate(dateStr);
  return w >= 0 ? WEEKDAY_DE_SHORT[w] : null;
}

function isSaturdayOrSundayIso(dateStr) {
  const w = weekdayFromIsoDate(dateStr);
  return w === 0 || w === 6;
}

function normalizePrintedWeekdayToken(raw) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/\./g, '');
  if (!s) return null;
  const map = {
    so: 'So', sonntag: 'So',
    mo: 'Mo', montag: 'Mo',
    di: 'Di', dienstag: 'Di',
    mi: 'Mi', mittwoch: 'Mi',
    do: 'Do', donnerstag: 'Do',
    fr: 'Fr', freitag: 'Fr',
    sa: 'Sa', samstag: 'Sa',
  };
  return map[s] || map[s.slice(0, 2)] || null;
}

/** Zählt F/S/N auf Sa/So (nur Statistik/Warnung — nicht löschen). */
function countWeekendWorkShifts(monate, jahr) {
  let workTotal = 0;
  let workWeekend = 0;
  for (const [monatName, monthVal] of Object.entries(monate || {})) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    const dayMaps = isDayKeyedRecord(monthVal) ? [monthVal] : Object.values(monthVal);
    for (const days of dayMaps) {
      if (!days || typeof days !== 'object') continue;
      for (const [dayK, shiftRaw] of Object.entries(days)) {
        if (!isWorkShiftToken(shiftRaw)) continue;
        workTotal++;
        const iso = isoDateFromGermanMonthDay(jahr, monatName, dayK);
        if (iso && isSaturdayOrSundayIso(iso)) workWeekend++;
      }
    }
  }
  return { workTotal, workWeekend };
}

/**
 * Soft-Check: Wenn die KI optional „wochentag"/„weekday" pro Schicht liefert,
 * Abgleich mit ISO-Kalenderdatum. Keine Daten verwerfen.
 */
function validateImportedWeekdayAlignment(parsed, monate, jahr, requestId) {
  const schichten = Array.isArray(parsed?.schichten) ? parsed.schichten : [];
  let checked = 0;
  let mismatches = 0;
  for (const row of schichten) {
    if (!row || typeof row !== 'object') continue;
    const printed = normalizePrintedWeekdayToken(row.wochentag ?? row.weekday ?? row.Wochentag);
    if (!printed) continue;
    const dateStr = coerceDateKey(row.date ?? row.datum ?? row.Datum);
    if (!dateStr) continue;
    const y = parseInt(dateStr.slice(0, 4), 10);
    if (y !== jahr) continue;
    checked++;
    const isoWd = isoWeekdayDeShort(dateStr);
    if (isoWd && isoWd !== printed) {
      mismatches++;
      console.warn(
        `[${requestId}] Wochentag-Abweichung: ${dateStr} Kalender=${isoWd}, Raster meldete „${printed}" (Spaltenzuordnung prüfen).`,
      );
    }
  }
  if (checked > 0 && mismatches === 0) {
    console.log(`[${requestId}] Wochentags-Kreuzcheck: ${checked} Schichten mit Raster-Wochentag, alle konsistent.`);
  }

  for (const [monatName, monthVal] of Object.entries(monate || {})) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    const dayMaps = isDayKeyedRecord(monthVal) ? [monthVal] : Object.values(monthVal);
    for (const days of dayMaps) {
      if (!days || typeof days !== 'object') continue;
      for (const [dayK] of Object.entries(days)) {
        const iso = isoDateFromGermanMonthDay(jahr, monatName, dayK);
        if (!iso) {
          console.warn(
            `[${requestId}] Ungültiges Datum: ${monatName} Tag ${dayK} in ${jahr} — Zelle verworfen.`,
          );
        }
      }
    }
  }
}

/**
 * Kein pauschales Entfernen von Sa/So-F/S/N: echte MGB-Pläne haben Samstagsarbeit
 * (z. B. 17.01. und 24.01. Sa mit S/F). Leere/graue Zellen werden per Prompt ausgeschlossen.
 */
function stripWeekendWorkShiftsFromMonate(monate, jahr, _planTyp) {
  const { workTotal, workWeekend } = countWeekendWorkShifts(monate, jahr);
  return { monate, dropped: 0, workTotal, workWeekend };
}

function logWeekendWorkShiftSanity(requestId, workCells, workWeekendAfterFilter) {
  if (workCells <= 0) return;
  if (workWeekendAfterFilter > 0 && workWeekendAfterFilter / workCells > 0.15) {
    console.warn(
      `[${requestId}] Nach Filter noch ${workWeekendAfterFilter}/${workCells} F/S/N auf Sa/So (>15 %) — Zuordnung vermutlich fehlerhaft.`,
    );
  }
}

function countMonateNestedCells(monate) {
  if (!monate || typeof monate !== 'object') return 0;
  return Object.values(monate).reduce(
    (s, m) => s + (m && typeof m === 'object'
      ? Object.values(m).reduce((s2, g0) => s2 + (g0 && typeof g0 === 'object' ? Object.keys(g0).length : 0), 0)
      : 0),
    0,
  );
}

/**
 * KI-JSON (ein Aufruf, ganzes sichtbares Jahr / alle Monate) → App-Format:
 * { "Januar": { "<gruppe>": { "1": "F", ... } }, ... }
 */
function groupYearExtractJsonToMonate(parsed, gruppe, jahr, planTyp) {
  const results = {};
  const g = sanitizeGroupName(gruppe);
  const gNorm = normalizeGroupForMatch(g);

  const pushMonth = (monatName, daysSource) => {
    const filtered = filterDayShiftsForMonth(daysSource, jahr, monatName);
    if (Object.keys(filtered).length > 0) {
      results[monatName] = { [g]: filtered };
    }
  };

  const ingestMonateBlock = (block) => {
    if (!block || typeof block !== 'object' || Array.isArray(block)) return;
    for (const [monthKeyRaw, monthVal] of Object.entries(block)) {
      if (!monthVal || typeof monthVal !== 'object' || Array.isArray(monthVal)) continue;
      const lk = String(monthKeyRaw).trim().toLowerCase();
      if (TOP_LEVEL_NON_MONTH_KEYS.has(lk)) continue;
      const monatName = canonicalGermanMonthName(monthKeyRaw);
      if (!monatName) continue;
      if (isDayKeyedRecord(monthVal)) {
        pushMonth(monatName, monthVal);
        continue;
      }
      const matchEntry = Object.entries(monthVal).find(
        ([k]) => normalizeGroupForMatch(sanitizeGroupName(k)) === gNorm,
      );
      if (matchEntry && isDayKeyedRecord(matchEntry[1])) {
        pushMonth(monatName, matchEntry[1]);
      }
    }
  };

  if (parsed?.monate && typeof parsed.monate === 'object') {
    ingestMonateBlock(parsed.monate);
  }
  if (countMonateNestedCells(results) < 1) {
    ingestMonateBlock(parsed);
  }

  if (countMonateNestedCells(results) < 1 && Array.isArray(parsed?.schichten)) {
    let droppedOtherYear = 0;
    for (const row of parsed.schichten) {
      if (!row || typeof row !== 'object') continue;
      const rg = sanitizeGroupName(row.gruppe ?? row.group ?? row.Gruppe ?? '');
      if (rg && normalizeGroupForMatch(rg) !== gNorm) continue;
      const dateStr = coerceDateKey(row.date ?? row.datum ?? row.Datum);
      if (!dateStr) continue;
      const y = parseInt(dateStr.slice(0, 4), 10);
      if (y !== jahr) {
        droppedOtherYear++;
        continue;
      }
      const mo = parseInt(dateStr.slice(5, 7), 10);
      const d = parseInt(dateStr.slice(8, 10), 10);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
      const monthName = MONTH_DE[mo - 1];
      let shift = normalizeExtractedDayShift(row.shift ?? row.schicht ?? row.Shift);
      if (!shift) continue;
      if (!results[monthName]) results[monthName] = { [g]: {} };
      results[monthName][g][String(d)] = shift;
    }
    for (const k of Object.keys(results)) {
      if (!results[k][g] || Object.keys(results[k][g]).length === 0) delete results[k];
    }
    if (droppedOtherYear > 0) {
      console.warn(
        `[groupYearExtract] schichten: ${droppedOtherYear} Zeilen mit Jahr ≠ ${jahr} verworfen (Jahresfilter; Randmonate ggf. nur über "monate"-Format).`,
      );
    }
  }

  const stripResult = stripWeekendWorkShiftsFromMonate(results, jahr, planTyp);
  if (
    stripResult.workTotal > 0 &&
    stripResult.workWeekend / stripResult.workTotal > 0.35
  ) {
    console.warn(
      `[groupYearExtract] ${stripResult.workWeekend}/${stripResult.workTotal} F/S/N auf Sa/So (>35 %) — Datum-/Wochentagszeile im Raster prüfen.`,
    );
  }
  return stripResult.monate;
}

function buildFullYearCalendarDigest(jahr) {
  return MONTH_DE.map((_, i) => {
    const { monatName, calendarText } = buildCalendarReference(jahr, i + 1);
    return `${calendarText.trimEnd()}`;
  }).join('\n');
}

/**
 * Ein KI-Aufruf pro Gruppe: gesamter sichtbarer Plan / Jahreskontext (keine 12 parallelen Monats-Calls).
 */
function buildFullYearGroupExtractionPrompt(gruppe, jahr, planTyp, mode = 'default', sichtbareMonate = [], legend) {
  const digest = buildFullYearCalendarDigest(jahr);
  const legendBlock = formatLegendContextBlock(legend);
  const typHint = String(planTyp || '').trim();
  const typLine = typHint
    ? `Plantyp-Hinweis: „${typHint}“ — tabellarisches Gruppenraster (MGB o. ä.).`
    : 'Plantyp: tabellarisches Gruppenraster (z. B. MGB 3R6C), mehrere Monatsblöcke.';

  const visibleMonths = parseSichtbareMonate(sichtbareMonate);
  const visibleLine =
    visibleMonths.length > 0
      ? `\nSICHTBARE MONATE (Pflicht — NUR diese im JSON "monate", keine anderen Monate erfinden):\n${visibleMonths.map((m) => `• ${m}`).join('\n')}\n`
      : '\nSICHTBARER AUSSCHNITT: Nur Monatsblöcke extrahieren, die im Bild lesbar sind — kein volles Jahr halluzinieren.\n';

  const retryBanner = mode === 'retry_compact'
    ? `\n⚠ RETRY — Antwort war abgeschnitten: NUR Monate extrahieren, die im Bild klar lesbar sind (typisch 1–3 Monatsblöcke). Kein "schichten"-Array. So wenig Tokens wie möglich.\n`
    : '';

  return `${retryBanner}Du analysierst einen deutschen Schichtplan (Bild oder PDF).

ZIEL: NUR die Zeile mit der Beschriftung exakt „${gruppe}“ (linker Zeilenkopf / Gruppenname im Raster). Keine andere Zeile.

AUFGABE: Alle sichtbaren Schicht-Kürzel dieser einen Zeile auslesen — nur Monate/Tage, die im Bild wirklich sichtbar sind (kein volles Jahr erfinden).

${typLine}

KALENDERREFERENZ ${jahr} — Pflicht-Kreuzcheck Tag+Wochentag → ISO-Datum:
${digest}

═══ DREI-ZEILEN-KOPF PRO MONATSBLOCK (PFLICHT, in dieser Reihenfolge scannen) ═══
Zeile A (optional): Kalenderwoche(n) „KW …“ — nur Orientierung, nicht für Tag→Datum nutzen.
Zeile B (PFLICHT): Wochentage pro Spalte, z. B. „Mo Di Mi Do Fr Sa So“ ODER abweichende Druckfolge wie „Do Fr Sa So Mo Di Mi“.
  → Diese Zeile legt fest: Spalte X = welcher Wochentag. NIEMALS Spaltenindex = Kalendertag.
Zeile C (PFLICHT): Tageszahlen 01–31, spaltenweise unter Zeile B ausgerichtet.
  → Jede Spalte mit gültiger Tageszahl = ein Kalendertag; leere Spalten ohne Zahl ignorieren.

Für JEDE Zelle in der Zielgruppenzeile „${gruppe}":
1. Spalte → Wochentag aus Zeile B lesen.
2. Tageszahl aus Zeile C in derselben Spalte lesen (nur wenn Zahl 01–31 und zum Monatsblock passt).
3. Kombination (Monatsname aus Blocküberschrift + Tageszahl + Spalten-Wochentag) → ISO-Datum in ${jahr}.
4. Stimmt Tag+Wochentag NICHT mit der KALENDERREFERENZ oben → Zelle WEGLASSEN (Spaltenversatz).
5. Schicht-Kürzel NUR übernehmen, wenn in der Zelle ein gedrucktes Kürzel/Symbol steht (laut Legende).
${legendBlock}${SCHICHTPLAN_VISUAL_ANALYSIS_RULES}
6. Dunkelgrau/schwarz ohne Buchstabe → als "FREI" eintragen (Pflicht, niemals weglassen).
7. Feiertag mit Stern (*) / ★F / *F in der Zelle → als "FT" eintragen (IMMER arbeitsfrei; * kann mit F/S/N kombiniert sein).
8. Sonderzeichen 0, > laut Legende als FREI/Freischicht werten (> typisch nur 31.12.).
9. Rhythmus nicht durch Frei-Zellen „durchrechnen“ — nur sichtbare Kürzel pro Zelle.
${visibleLine}
- Randtage aus Vormonat/Nachmonat im Raster: dem Monatsblock zuordnen, in dem die Zelle steht.

ZUORDNUNG:
- Keine Spaltenindizes („Spalte 5“) verwenden.
- Nur Einträge mit Datum im Jahr ${jahr}; andere Jahre weglassen.
- Gedruckte Legende (falls vorhanden) für Kürzel nutzen; sonst das sichtbare Kürzel in der Zelle.
- Pro Monat typisch ~12–18 F/S/N-Tage plus optionale FREI-Marker — NIEMALS alle Tage 1–31 mit F/S/N befüllen.
- NIEMALS 12 Monate erfinden, wenn nur ein Monatsblock im Bild ist.

AUSGABE — strikt ein JSON-Objekt. PFLICHT: kompaktes "monate"-Format (spart Tokens, verhindert Abschneiden).
KEIN "schichten"-Array, keine ISO-Datum-Listen, kein "wochentag"-Feld.
Tag als String-Zahl "1".."31"; Werte: F, S, N, FREI, FT.

{
  "jahr": ${jahr},
  "monate": {
    "Januar": { "1": "FT", "2": "FREI", "6": "N", "13": "S" }
  }
}

Monatsnamen auf Deutsch. Kein Markdown, kein Text außerhalb des JSON.`;
}

/**
 * Eine batched Anfrage pro Gruppe — gleiche App-Struktur wie zuvor (monate → Gruppe → Tag → Kürzel).
 */
async function extractFullYearForGroupOnce(imageB64, mimeType, gruppe, jahr, requestId, planTyp, sichtbareMonate = [], legend) {
  const effectivePlanTyp = String(planTyp || '').trim() || 'gruppen_raster';
  const visibleMonths = parseSichtbareMonate(sichtbareMonate);
  const extractModes = ['default', 'retry_compact'];
  let parsed;
  let modelUsed;
  let lastParseErr;

  for (let attempt = 0; attempt < extractModes.length; attempt++) {
    const mode = extractModes[attempt];
    const prompt = buildFullYearGroupExtractionPrompt(gruppe, jahr, effectivePlanTyp, mode, visibleMonths, legend);
    console.log(
      `[${requestId}] → Extraktion ${jahr} für "${gruppe}" (Versuch ${attempt + 1}/${extractModes.length}, mode=${mode})`,
    );
    const vision = await callSchichtplanVision(
      prompt,
      imageB64,
      mimeType,
      GEMINI_EXTRACT_MAX_TOKENS,
      `${requestId}-extract`,
    );
    modelUsed = vision.modelUsed;
    console.log(
      `[${requestId}] Extraktion Modell: ${modelUsed} | len=${vision.text.length} | truncated=${vision.truncated} | finish=${vision.finishReason || '—'}`,
    );

    try {
      parsed = extractJsonObject(vision.text, `${requestId}-extract`);
      break;
    } catch (e) {
      lastParseErr = e;
      const isTrunc = vision.truncated || looksLikeTruncatedJson(vision.text);
      console.warn(
        `[${requestId}] JSON-Fehler (Versuch ${attempt + 1}, truncated=${isTrunc}):`,
        e.message,
      );
      if (isTrunc && attempt < extractModes.length - 1) continue;
      console.warn(`[${requestId}] JSON-Fehler:`, e.message);
      throw new Error('Extraktion: Kein gültiges JSON in der KI-Antwort.');
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Extraktion: Ungültiges JSON-Format.');
  }
  if (lastParseErr && !parsed) {
    throw new Error('Extraktion: Kein gültiges JSON in der KI-Antwort.');
  }

  let monate = groupYearExtractJsonToMonate(parsed, gruppe, jahr, effectivePlanTyp);
  monate = restrictMonateToVisibleMonths(monate, visibleMonths, requestId);
  validateImportedWeekdayAlignment(parsed, monate, jahr, requestId);
  const cellCount = countMonateNestedCells(monate);
  const workCells = countWorkShiftCells(monate);
  const monthCount = Object.keys(monate).length;
  const minRequired = minRequiredShiftCellsForExtract(
    visibleMonths.length > 0 ? visibleMonths.length : monthCount,
  );

  let workWeekend = 0;
  for (const [monatName, monthVal] of Object.entries(monate)) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    const dayMaps = isDayKeyedRecord(monthVal) ? [monthVal] : Object.values(monthVal);
    for (const days of dayMaps) {
      if (!days || typeof days !== 'object') continue;
      for (const [dayK, sh] of Object.entries(days)) {
        if (!isWorkShiftToken(sh)) continue;
        const iso = isoDateFromGermanMonthDay(jahr, monatName, dayK);
        if (iso && isSaturdayOrSundayIso(iso)) workWeekend++;
      }
    }
  }
  logWeekendWorkShiftSanity(requestId, workCells, workWeekend);

  console.log(
    `[${requestId}] RAW_AI_CELLS extract | Monate=${monthCount} | Schicht-Zellen=${cellCount} | F/S/N=${workCells} | Sa/So-F/S/N=${workWeekend} | minRequired=${minRequired}`,
  );

  assertReasonableGroupExtract(monate, jahr);

  if (workCells < minRequired) {
    throw new Error(
      `Extraktion unvollständig: nur ${workCells} F/S/N-Tage (bei ${monthCount} Monat(en) mindestens ${minRequired} erwartet). Plan schärfer abfotografieren oder Gruppe prüfen.`,
    );
  }

  return { monate, modelUsed, sichtbare_monate: visibleMonths };
}

const LOHNCHECK_PROMPT = `Du bist Experte für deutsche Entgeltnachweise (Lohnabrechnungen, Gehaltsabrechnungen).
Du erhältst eine Lohnabrechnung als Bild oder PDF.

AUFGABE: Lies NUR Werte die tatsächlich im Dokument stehen — nichts schätzen.

═══════════ FELDER & WO SIE STEHEN ═══════════

monat
  → Abrechnungsmonat/-jahr z.B. "Januar 2026".
  → Steht oben auf dem Dokument, oft bei "Abrechnung für" oder "Entgeltabrechnung".

grundlohn
  → Monatliches Grundgehalt / Basislohn in EUR.
  → Kennzahlen: 0401, 0100 | Bezeichnungen: "Grundgehalt", "Grundlohn", "Monatsentgelt", "Tarifentgelt".
  → NICHT die Summe aller Positionen — nur der Basisbetrag.

stunden / stunden_gesamt
  → Tatsächlich geleistete / abgerechnete Stunden des Monats.
  → Steht oft in der Spalte "Menge", "Std.", "Anzahl" neben dem Grundlohn.
  → Typisch: 160–176h. Falls nicht explizit angegeben: null.

stundensatz
  → Stundenlohn in EUR/h.
  → Direkt als "Stundenlohn", "Entgelt/Std.", oder ableitbar: grundlohn ÷ stunden.
  → Typisch: 15–60 €/h.

zulagen_12_5
  → Schichtzulage Früh/Mittag: ca. 12,5%.
  → Kennzahlen: KZ 1205, 1200 | Bezeichnungen: "Zuschl. 12,5 %", "Frühzuschlag", "Schichtzuschlag Früh".
  → Steht als Geldbetrag (EUR) in der Betragspalte — NICHT der Prozentsatz.

zulagen_20
  → Schichtzulage Spät/Nacht: ca. 20%.
  → Kennzahlen: KZ 1215, 1210 | Bezeichnungen: "Zuschl. 20 %", "Nachtzuschlag", "Spätschichtzulage".
  → Steht als Geldbetrag (EUR) in der Betragspalte.

zulagen_feiertag
  → Feiertagszuschlag.
  → Kennzahlen: KZ 1220, 1225 | Bezeichnungen: "Feiertagszulage", "FT-Zuschlag".

zulagen_urlaub
  → Urlaubsentgelt / Urlaubsgeld / Urlaubsbezug in EUR.
  → Nur angeben wenn tatsächlich eine Urlaubsvergütung ausgewiesen ist, sonst: 0.

bruttolohn
  → "Steuerbrutto", "Gesamtbrutto", "Bruttoentgelt gesamt".
  → Die Summe VOR Steuer- und Sozialabzügen.

nettolohn
  → "Nettoverdienst", "Nettoentgelt".
  → Der Betrag NACH Steuern und Sozialabzügen, VOR eventuellen Abzügen (Pfändung, VB etc.).

auszahlungsbetrag  ← WICHTIGSTER WERT
  → "Zahlbetrag", "Überweisungsbetrag", "Auszahlung", der Betrag der tatsächlich aufs Konto geht.
  → Steht meist ganz unten rechts auf dem Lohnzettel.
  → Kann KLEINER als Netto sein (durch Pfändung, Vorschuss, Sachbezüge).
  → NICHT mit Netto verwechseln!

══════════════════════════════════════════════

Antworte AUSSCHLIESSLICH mit einem JSON-Objekt (kein Markdown, kein Text außen):
{
  "monat": "Januar 2026",
  "grundlohn": 3500.00,
  "stunden": 168,
  "stunden_gesamt": 168,
  "stundensatz": 20.83,
  "zulagen_12_5": 88.40,
  "zulagen_20": 113.28,
  "zulagen_urlaub": 0,
  "zulagen_feiertag": 13.68,
  "bruttolohn": 3800.00,
  "nettolohn": 2900.00,
  "auszahlungsbetrag": 2862.95
}
Dezimalzahlen mit Punkt (kein Komma). Fehlende Felder: null.`;

// ============================================
// HILFSFUNKTIONEN
// ============================================

function generateRequestId() {
  return crypto.randomUUID();
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function stripDataUrlBase64(s) {
  return String(s || '').replace(/^data:[^;]+;base64,/i, '').trim();
}

function normalizeAnthropicMime(mimeType) {
  let m = String(mimeType || '').trim().toLowerCase();
  if (m === 'application/x-pdf' || m === 'binary/octet-stream') m = 'application/pdf';
  if (m === 'image/jpg') m = 'image/jpeg';
  // Anthropic unterstützt: image/jpeg, image/png, image/gif, image/webp, application/pdf
  if (!m || m === 'application/octet-stream') m = 'image/jpeg';
  return m;
}

function coerceDateKey(raw) {
  const s = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const mDe = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (mDe) {
    const d = parseInt(mDe[1], 10), mo = parseInt(mDe[2], 10), y = parseInt(mDe[3], 10);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100)
      return `${y}-${pad2(mo)}-${pad2(d)}`;
  }
  return null;
}

function stripMarkdownFences(s) {
  return String(s ?? '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
}

/** Heuristik: Antwort endet mitten in JSON (häufig bei MAX_TOKENS). */
function looksLikeTruncatedJson(text) {
  const t = stripMarkdownFences(text).trim();
  if (!t) return true;
  if (t.endsWith('}') || t.endsWith(']')) {
    const opens = (t.match(/{/g) || []).length;
    const closes = (t.match(/}/g) || []).length;
    if (opens > closes) return true;
    return false;
  }
  if (/"20\d{2}-\d{2}-\d{0,2}$/.test(t)) return true;
  if (/"[^"]*$/.test(t) && (t.match(/(?<!\\)"/g) || []).length % 2 === 1) return true;
  if (/[:,]\s*$/.test(t)) return true;
  return true;
}

function logJsonParseFailure(cleaned, logLabel) {
  const label = logLabel ? `[${logLabel}] ` : '';
  const tail = cleaned.length > 320 ? cleaned.slice(-320) : cleaned;
  const head = cleaned.length > 200 ? cleaned.slice(0, 200) : '';
  console.warn(
    `${label}JSON parse failed | len=${cleaned.length} | head: ${JSON.stringify(head)} | tail: ${JSON.stringify(tail)}`,
  );
}

function extractJsonObject(text, logLabel) {
  let cleaned = stripMarkdownFences(text);
  try {
    const once = JSON.parse(cleaned);
    if (typeof once === 'string') cleaned = stripMarkdownFences(once);
  } catch (_) { /* weiter */ }

  try { return JSON.parse(cleaned); } catch (e1) { /* weiter */ }
  try { return JSON.parse(cleaned.replace(/,\s*([}\]])/g, '$1')); } catch (e2) { /* weiter */ }

  const start = cleaned.indexOf('{');
  if (start !== -1) {
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inStr) { if (esc) { esc = false; } else if (ch === '\\') { esc = true; } else if (ch === '"') { inStr = false; } continue; }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { try { return JSON.parse(cleaned.slice(start, i + 1)); } catch (_) { break; } } }
    }
  }

  logJsonParseFailure(cleaned, logLabel);
  if (looksLikeTruncatedJson(cleaned)) {
    throw new Error('Kein gültiges JSON in der KI-Antwort gefunden (Antwort vermutlich abgeschnitten)');
  }
  throw new Error('Kein gültiges JSON in der KI-Antwort gefunden');
}

/** Detect-Legende: kurze ASCII-Werte, max. 12 Einträge — verhindert kaputtes JSON. */
function sanitizeDetectLegende(legende) {
  if (!legende || typeof legende !== 'object' || Array.isArray(legende)) return {};
  const out = {};
  for (const [k, v] of Object.entries(legende)) {
    if (Object.keys(out).length >= 12) break;
    const key = String(k ?? '').trim().slice(0, 8);
    if (!key) continue;
    let val = String(v ?? '').trim()
      .replace(/[\r\n\t"]/g, ' ')
      .replace(/\s+/g, ' ')
      .slice(0, 40);
    if (!val) continue;
    out[key] = val;
  }
  return out;
}

/**
 * Schichtplan-Rohdaten → Format das ImportPlanModal erwartet.
 * monate: { "Januar": { "3R6C 02": { "1": "F", "5": "S" } } }
 */
function normalizeSchichtplanResult(raw) {
  const jahrMeta = parseInt(String(raw?.jahr ?? '2026'), 10);
  const effectiveJahr = isFinite(jahrMeta) ? jahrMeta : 2026;

  const gruppen = dedupeSanitizedGroups(
    Array.isArray(raw?.gruppen) ? raw.gruppen.map((g) => String(g)) : [],
  );
  const markierteRaw = raw?.markierte_gruppe ? sanitizeGroupName(raw.markierte_gruppe) : null;
  const markierte_gruppe = markierteRaw || (gruppen[0] || null);

  const schichten = Array.isArray(raw?.schichten) ? raw.schichten : [];
  const monate = {};
  const seenGroups = new Set(gruppen);

  for (const row of schichten) {
    if (!row || typeof row !== 'object') continue;
    const dateStr = coerceDateKey(row.date || row.datum || row.Datum);
    if (!dateStr) continue;
    const y = parseInt(dateStr.slice(0, 4), 10);
    if (y !== effectiveJahr) continue;
    const mo = parseInt(dateStr.slice(5, 7), 10);
    const d = parseInt(dateStr.slice(8, 10), 10);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;

    const g = sanitizeGroupName(row.gruppe || row.group || row.Gruppe || '');
    if (!g) continue;
    seenGroups.add(g);

    let shift = String(row.shift || row.schicht || row.Shift || '').trim();
    if (!shift || shift.toUpperCase() === 'FREE') shift = 'FREI';

    const monthName = MONTH_DE[mo - 1];
    if (!monate[monthName]) monate[monthName] = {};
    if (!monate[monthName][g]) monate[monthName][g] = {};
    monate[monthName][g][String(d)] = shift;
  }

  let finalGruppen =
    gruppen.length > 0 ? gruppen : dedupeSanitizedGroups(Array.from(seenGroups));
  finalGruppen = dedupeSanitizedGroups(finalGruppen);

  // Wenn alle Gruppen dasselbe Präfix + fortlaufende Nummer haben (z.B. "3R6C 01"…"3R6C 04"),
  // erkennen wir mögliche Halluzinationen: mehr als 5 Gruppen oder Sprung in der Nummerierung → auf 5 kappen
  if (finalGruppen.length > 5) {
    finalGruppen = finalGruppen.slice(0, 5);
  }

  const markierteResolved = markierte_gruppe
    ? finalGruppen.find((x) => normalizeGroupForMatch(x) === normalizeGroupForMatch(markierte_gruppe)) ||
      markierte_gruppe
    : null;

  if (markierteResolved && finalGruppen.length > 1) {
    finalGruppen = [
      markierteResolved,
      ...finalGruppen.filter((x) => normalizeGroupForMatch(x) !== normalizeGroupForMatch(markierteResolved)),
    ];
  }

  return {
    success: true,
    werk: raw?.werk ? String(raw.werk) : '',
    plan_nr: raw?.plan_nr ? String(raw.plan_nr) : '',
    jahr: effectiveJahr,
    legende: (raw?.legende && typeof raw.legende === 'object' && !Array.isArray(raw.legende)) ? raw.legende : {},
    markierte_gruppe: markierteResolved,
    gruppen: finalGruppen,
    sichtbare_monate: parseSichtbareMonate(raw?.sichtbare_monate),
    monate,
    plan_typ: raw?.plan_typ ? String(raw.plan_typ).trim() : '',
  };
}

const MAX_PERSONAL_PLAN_CELLS = 200;
const MAX_PERSONAL_ROTATION_CODES = 30;
const MAX_PERSONAL_YEAR_FILL_RATIO = 0.5;
const PERSONAL_PLAN_REJECT_HINT =
  'Persönlicher Plan: nur markierte Tage (F, T, Urlaub, Feiertag). Leere Zellen = Arbeit — nicht eintragen.';

function countPersonalCells(monate) {
  let n = 0;
  for (const monthVal of Object.values(monate || {})) {
    if (monthVal && typeof monthVal === 'object') n += Object.keys(monthVal).length;
  }
  return n;
}

function mapPersonalCodeForServer(codeRaw) {
  const sh = String(codeRaw ?? '').trim();
  if (!sh) return null;
  const u = sh.toUpperCase().replace(/\s+/g, '');
  if (u === 'N' || u === 'S') return null;
  if (u === 'FREE' || u === 'FREI' || u === 'ARBEITSFREI' || u === '-') return 'FREI';
  if (u === 'F') return 'FREI';
  if (u === '*' || u === 'FT' || u === '*F' || u === 'F*' || u === 'FEIERTAG' || u === 'HOLIDAY') return '*';
  if (u === 'T' || u === 'TU') return 'T';
  if (u === 'TV') return 'TV';
  if (u === 'VACATION' || u === 'URLAUB' || u === 'U') return 'T';
  return sh;
}

function countPersonalPlanRotationCodes(monate) {
  let n = 0;
  for (const monthVal of Object.values(monate || {})) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    for (const code of Object.values(monthVal)) {
      const u = String(code ?? '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '');
      if (u === 'N' || u === 'S') n++;
    }
  }
  return n;
}

function mapPersonalTypToCode(typRaw) {
  const typ = String(typRaw ?? '').trim().toLowerCase();
  if (!typ) return null;
  if (typ.includes('feiertag') || typ === 'holiday') return '*';
  if (typ.includes('zusatz')) return 'TV';
  if (typ.includes('tarif') || typ === 'urlaub') return 'T';
  if (typ.includes('arbeitsfrei') || typ === 'frei') return 'FREI';
  return mapPersonalCodeForServer(typRaw);
}

function codeFromPersonalTageRow(row) {
  if (!row || typeof row !== 'object') return null;
  const direct = row.code ?? row.shift ?? row.kuerzel ?? row.symbol;
  if (direct != null && String(direct).trim()) return mapPersonalCodeForServer(direct);
  return mapPersonalTypToCode(row.typ ?? row.status);
}

function countPersonalTuDays(monate) {
  let n = 0;
  for (const monthVal of Object.values(monate || {})) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    for (const code of Object.values(monthVal)) {
      const u = String(code ?? '').toUpperCase().replace(/\s+/g, '');
      if (u === 'T' || u === 'TU') n++;
    }
  }
  return n;
}

function buildPersonalValidierungHinweis(monate, validierung) {
  if (!validierung || typeof validierung !== 'object') return null;
  const expected = parseInt(String(validierung.tu_genommen ?? ''), 10);
  if (!Number.isFinite(expected)) return null;
  const counted = countPersonalTuDays(monate);
  const diff = Math.abs(counted - expected);
  if (diff <= 2) return null;
  return `TU im Raster: ${counted} Tage mit T/TU, Bilanz „TU Genommen“: ${expected} (Abweichung ${diff}). Bitte Stichprobe prüfen.`;
}

function personalMonateFromTageArray(tageArr, jahr) {
  const monate = {};
  if (!Array.isArray(tageArr)) return monate;
  for (const row of tageArr) {
    if (!row || typeof row !== 'object') continue;
    const iso = String(row.datum ?? row.date ?? '').trim();
    const code = codeFromPersonalTageRow(row);
    if (!iso || !code) continue;
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) continue;
    const y = parseInt(m[1], 10);
    const mo = parseInt(m[2], 10);
    const d = parseInt(m[3], 10);
    if (y !== jahr || mo < 1 || mo > 12 || d < 1) continue;
    const monthName = MONTH_DE[mo - 1];
    if (!monate[monthName]) monate[monthName] = {};
    monate[monthName][String(d)] = code;
  }
  return monate;
}

function validatePersonalPlanExtract(monate, jahr, requestId) {
  let total = 0;
  let invalidDays = 0;
  for (const [monthNameRaw, monthVal] of Object.entries(monate || {})) {
    const monthName = canonicalGermanMonthName(monthNameRaw) || String(monthNameRaw).trim();
    const dim = daysInMonthForGermanName(jahr, monthName);
    if (!monthVal || typeof monthVal !== 'object') continue;
    for (const [dayK] of Object.entries(monthVal)) {
      total++;
      const d = parseInt(String(dayK), 10);
      if (!Number.isFinite(d) || d < 1 || d > dim) invalidDays++;
    }
  }
  if (total === 0) {
    throw new Error(
      'Keine lesbaren Einträge im persönlichen Plan — Foto schärfer oder näher am Jahresraster aufnehmen.',
    );
  }
  if (total > MAX_PERSONAL_PLAN_CELLS) {
    throw new Error(
      `Zu viele Einträge (${total}) — vermutlich hat die KI jeden Tag befüllt. Max. ${MAX_PERSONAL_PLAN_CELLS}. ${PERSONAL_PLAN_REJECT_HINT}`,
    );
  }
  if (total > 365 * MAX_PERSONAL_YEAR_FILL_RATIO) {
    throw new Error(
      `KI hat zu viele Kalendertage befüllt (${total} von 365). ${PERSONAL_PLAN_REJECT_HINT}`,
    );
  }
  const rot = countPersonalPlanRotationCodes(monate);
  if (rot > MAX_PERSONAL_ROTATION_CODES) {
    throw new Error(
      `Zu viele Früh/Spät/Nacht-Kürzel (N/S: ${rot}) — vermutlich Gruppenplan oder Halluzination. ${PERSONAL_PLAN_REJECT_HINT}`,
    );
  }
  if (invalidDays > 40) {
    throw new Error(
      `Zu viele ungültige Tagesnummern (${invalidDays}) — Raster falsch gelesen. Bitte Foto schärfer/neuer Versuch.`,
    );
  }
  console.log(`[${requestId}] personal validate OK | Zellen=${total} | N/S=${rot} | ungültige Tage=${invalidDays}`);
}

/** Persönlicher Plan: flache monate { "Januar": { "1": "FREI" } } + urlaube → mergePersonalPlan in der App */
function normalizePersonalFlat(raw, requestId = 'personal') {
  const jahrMeta = parseInt(String(raw?.jahr ?? '2026'), 10);
  const effectiveJahr = Number.isFinite(jahrMeta) ? jahrMeta : 2026;
  let monate = {};
  const src = raw?.monate && typeof raw.monate === 'object' ? raw.monate : {};
  if (Array.isArray(raw?.tage) && raw.tage.length > 0) {
    monate = personalMonateFromTageArray(raw.tage, effectiveJahr);
  }
  for (const [monthNameRaw, monthVal] of Object.entries(src)) {
    if (!monthVal || typeof monthVal !== 'object') continue;
    const monthKey = canonicalGermanMonthName(monthNameRaw) || String(monthNameRaw).trim();
    if (!monate[monthKey]) monate[monthKey] = {};
    for (const [dayK, shiftRaw] of Object.entries(monthVal)) {
      if (shiftRaw != null && typeof shiftRaw === 'object') continue;
      const d = parseInt(String(dayK), 10);
      if (!Number.isFinite(d) || d < 1 || d > 31) continue;
      const mapped = mapPersonalCodeForServer(shiftRaw);
      if (!mapped) continue;
      monate[monthKey][String(d)] = mapped;
    }
  }
  const gruppeRaw = raw?.gruppe ?? raw?.Gruppe ?? raw?.markierte_gruppe;
  const gruppe = gruppeRaw != null ? sanitizeGroupName(String(gruppeRaw)) : '';
  validatePersonalPlanExtract(monate, effectiveJahr, requestId);
  const validierung_hinweis = buildPersonalValidierungHinweis(monate, raw?.validierung);

  // Urlaubsblöcke aus der KI-Antwort übernehmen oder aus T-Tagen ableiten
  let urlaube = [];
  if (Array.isArray(raw?.urlaube)) {
    urlaube = raw.urlaube
      .filter(u => u?.startDate && u?.endDate)
      .map(u => ({ startDate: String(u.startDate), endDate: String(u.endDate), title: u.title ? String(u.title) : 'Urlaub' }));
  }
  if (urlaube.length === 0) {
    // Aus T-Tagen Blöcke ableiten
    const MONTH_DE_LOCAL = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
    const tDays = [];
    for (const [mName, tage] of Object.entries(monate)) {
      const mi = MONTH_DE_LOCAL.indexOf(mName);
      if (mi < 0) continue;
      for (const [d, s] of Object.entries(tage)) {
        if (String(s).toUpperCase() === 'T' || String(s).toUpperCase() === 'VACATION') {
          tDays.push(`${effectiveJahr}-${pad2(mi + 1)}-${pad2(parseInt(d, 10))}`);
        }
      }
    }
    tDays.sort();
    let start = null, prev = null;
    for (const day of tDays) {
      if (!start) { start = day; prev = day; continue; }
      const diff = Math.round((new Date(day + 'T12:00:00') - new Date(prev + 'T12:00:00')) / 86400000);
      if (diff <= 3) { prev = day; }
      else { urlaube.push({ startDate: start, endDate: prev, title: 'Urlaub' }); start = day; prev = day; }
    }
    if (start) urlaube.push({ startDate: start, endDate: prev, title: 'Urlaub' });
  }
  return {
    success: true,
    werk: raw?.werk ? String(raw.werk) : '',
    plan_nr: raw?.plan_nr ? String(raw.plan_nr) : '',
    jahr: effectiveJahr,
    gruppe: gruppe || null,
    legende: {},
    markierte_gruppe: gruppe || null,
    gruppen: gruppe ? [gruppe] : [],
    monate,
    urlaube,
    plan_typ: 'persoenlich',
    ki_hinweis:
      'Persönlicher Jahresplan (Gemini Flash): kostengünstig, aber nicht zu 100 % genau — Stichprobe im Kalender prüfen; Urlaub ggf. unter Urlaub vergleichen.',
    ...(validierung_hinweis ? { validierung_hinweis } : {}),
  };
}

// ============================================
// GEMINI / CLAUDE API WRAPPER
// ============================================

function normalizeGeminiMime(mimeType) {
  let m = String(mimeType || '').trim().toLowerCase();
  if (m === 'application/x-pdf' || m === 'binary/octet-stream') m = 'application/pdf';
  if (m === 'image/jpg') m = 'image/jpeg';
  if (!m || m === 'application/octet-stream') m = 'image/jpeg';
  return m;
}

function getProviderHttpStatus(err) {
  const direct = err?.status ?? err?.statusCode ?? err?.error?.code ?? err?.error?.status;
  if (typeof direct === 'number' && direct >= 400 && direct <= 599) return direct;
  const msg = String(err?.message ?? err);
  const m = msg.match(/\[(\d{3})\s+[^\]]+\]/) || msg.match(/\b(401|403|404|429|500|502|503|504)\b/);
  return m ? parseInt(m[1], 10) : null;
}

function redactProviderError(err) {
  return String(err?.message ?? err)
    .replace(/sk-ant-[A-Za-z0-9_\-]+/g, '[REDACTED]')
    .replace(/AIza[A-Za-z0-9_\-]+/g, '[REDACTED]')
    .replace(/key=[^&\s]+/gi, 'key=[REDACTED]')
    .slice(0, 400);
}

function isGeminiModelUnavailableError(err) {
  const msg = String(err?.message ?? err);
  const status = getProviderHttpStatus(err);
  return status === 404 || /404|not found|not supported|no longer available/i.test(msg);
}

function isGeminiQuotaError(err) {
  const msg = String(err?.message ?? err);
  const status = getProviderHttpStatus(err);
  return (
    status === 429 ||
    /429|too many requests|quota|rate limit|resource exhausted|exceeded your current quota/i.test(msg)
  );
}

function isGeminiTransientError(err) {
  const msg = String(err?.message ?? err);
  const status = getProviderHttpStatus(err);
  return (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /high demand|overloaded|service unavailable|try again later|internal error|ECONNRESET|ETIMEDOUT/i.test(msg)
  );
}

function summarizeProviderFailure(providerLabel, err) {
  const msg = String(err?.message ?? err);
  const status = getProviderHttpStatus(err);
  if (/API_KEY fehlt|fehlt — Claude nicht verfügbar/i.test(msg)) {
    return `${providerLabel}: Schlüssel fehlt`;
  }
  if (
    status === 401 ||
    status === 403 ||
    /invalid x-api-key|authentication_error|API_KEY_INVALID|invalid api key|permission denied/i.test(msg)
  ) {
    return `${providerLabel}: Schlüssel ungültig`;
  }
  if (isGeminiQuotaError(err) || /credit|billing|insufficient/i.test(msg)) {
    return `${providerLabel}: Kontingent erschöpft`;
  }
  if (isGeminiTransientError(err)) {
    return `${providerLabel}: Modell überlastet`;
  }
  if (isGeminiModelUnavailableError(err) || (/model:/i.test(msg) && /not_found/i.test(msg))) {
    return `${providerLabel}: Modell nicht verfügbar`;
  }
  if (/timeout|timed out|DEADLINE|abort/i.test(msg)) {
    return `${providerLabel}: Zeitüberschreitung`;
  }
  if (/could not process (image|pdf)|pdf|mime|unsupported.*document|invalid.*document/i.test(msg)) {
    return `${providerLabel}: PDF abgelehnt`;
  }
  return `${providerLabel}: Anbieterfehler`;
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Nutzerfreundliche Fehlermeldung (Deutsch) für Schichtplan-API. */
function formatSchichtplanClientError(err, phaseHint = '') {
  const msg = String(err?.message ?? err);
  const ph = String(phaseHint || '').toLowerCase();
  if (
    msg === SCHICHTPLAN_ALL_PROVIDERS_FAILED_MSG ||
    /^Schichtplan: Gemini und Claude Haiku fehlgeschlagen/i.test(msg)
  ) {
    return msg;
  }
  if (
    /Gemini fehlgeschlagen und ANTHROPIC_API_KEY fehlt/i.test(msg) ||
    (/ANTHROPIC_API_KEY fehlt/i.test(msg) && /Schichtplan/i.test(msg))
  ) {
    return (
      `${msg}\n` +
      'Alternativ: Schichtplan manuell unter Einstellungen → Grundplan einrichten (ohne Foto).'
    );
  }
  if (msg === GEMINI_QUOTA_EXHAUSTED_MSG || isGeminiQuotaError(err)) {
    if (GEMINI_SCHICHTPLAN_USE_CLAUDE_FALLBACK && !anthropic) {
      return (
        `${GEMINI_QUOTA_EXHAUSTED_MSG}\n` +
        'Haiku-Fallback nicht möglich: ANTHROPIC_API_KEY in .env setzen — oder manuell unter Einstellungen → Grundplan einrichten.'
      );
    }
    return GEMINI_QUOTA_EXHAUSTED_MSG;
  }
  const isLongJob = ph === 'extract' || ph === '' || ph === 'legacy';
  if (
    /timeout|timed out|ETIMEDOUT|ECONNABORTED|DEADLINE|abort/i.test(msg) ||
    /zu lange|too long/i.test(msg)
  ) {
    if (isLongJob) {
      return (
        'Die Analyse hat zu lange gedauert (oft bei einem kompletten Jahresfoto).\n' +
        'Tipp: Schichtplan monatsweise fotografieren und importieren — pro Monat ein Foto, Hybrid-Modus wählen.'
      );
    }
    return 'Die Analyse hat zu lange gedauert. Bitte erneut versuchen oder ein kleineres Ausschnitt-Foto nutzen.';
  }
  if (/Kein Gemini-Schichtplan-Modell/i.test(msg)) {
    return (
      `${msg}\n` +
      'Prüfe GEMINI_SCHICHTPLAN_MODELS in .env (z. B. gemini-2.5-flash,gemini-flash-latest) und starte den Server neu.'
    );
  }
  return msg;
}

/**
 * Ein Gemini-Vision-Aufruf — liefert Rohtext (JSON im Prompt).
 * @param {{ jsonMode?: boolean }} options — responseMimeType application/json wenn true (Default)
 */
async function callGeminiVision(modelName, prompt, base64Data, mimeType, maxTokens = 16000, options = {}) {
  const mime = normalizeGeminiMime(mimeType);
  const b64 = stripDataUrlBase64(base64Data);
  const jsonMode = options.jsonMode !== false;
  const generationConfig = {
    temperature: 0.1,
    maxOutputTokens: maxTokens,
  };
  if (jsonMode) {
    generationConfig.responseMimeType = 'application/json';
  }

  const model = gemini.getGenerativeModel({
    model: modelName,
    generationConfig,
  });

  console.log(
    `[Gemini] Modell: ${modelName} | MIME: ${mime} | maxOutputTokens: ${maxTokens} | jsonMode: ${jsonMode}`,
  );

  let result;
  try {
    result = await model.generateContent({
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: mime, data: b64 } },
            { text: prompt },
          ],
        },
      ],
    });
  } catch (genErr) {
    const genMsg = String(genErr?.message ?? genErr);
    if (
      jsonMode &&
      /responseMimeType|response_mime_type|mime type|not supported|invalid/i.test(genMsg)
    ) {
      console.warn(`[Gemini] ${modelName}: JSON-Modus nicht unterstützt — erneut ohne responseMimeType`);
      return callGeminiVision(modelName, prompt, base64Data, mimeType, maxTokens, { ...options, jsonMode: false });
    }
    throw genErr;
  }

  const response = result.response;
  const text = response.text().trim();
  const candidate = response.candidates?.[0];
  const finishReason = String(candidate?.finishReason ?? '');
  const truncated = finishReason === 'MAX_TOKENS' || looksLikeTruncatedJson(text);

  console.log(`\n========== Gemini Antwort (${modelName}) ==========`);
  console.log(`len=${text.length} finishReason=${finishReason || '—'} truncated=${truncated}`);
  if (text.length > 2400) {
    console.log(`${text.slice(0, 900)}\n… [${text.length - 1300} Zeichen ausgelassen] …\n${text.slice(-400)}`);
  } else {
    console.log(text);
  }
  console.log(`=====================================================\n`);
  return { text, finishReason, truncated };
}

/**
 * Probiert GEMINI_SCHICHTPLAN_MODELS der Reihe nach; überspringt 404/ungültige Modelle.
 */
async function callGeminiVisionWithModelChain(prompt, base64Data, mimeType, maxTokens, logLabel, options = {}) {
  const errors = [];
  let quotaAttempts = 0;
  let totalAttempts = 0;
  for (const modelName of GEMINI_SCHICHTPLAN_MODELS) {
    try {
      console.log(`[${logLabel}] Gemini Versuch: ${modelName}`);
      const { text, finishReason, truncated } = await callGeminiVision(
        modelName,
        prompt,
        base64Data,
        mimeType,
        maxTokens,
        options,
      );
      console.log(`[${logLabel}] Gemini OK | Modell: ${modelName}`);
      return { text, modelUsed: modelName, finishReason, truncated };
    } catch (err) {
      totalAttempts++;
      const msg = redactProviderError(err);
      errors.push(`${modelName}: ${msg}`);
      console.warn(`[${logLabel}] Gemini ${modelName} fehlgeschlagen:`, msg);
      if (isGeminiQuotaError(err)) {
        quotaAttempts++;
        console.warn(`[${logLabel}] Gemini ${modelName}: Kontingent (429) — nächstes Modell`);
        continue;
      }
      if (isGeminiModelUnavailableError(err)) continue;
      if (isGeminiTransientError(err)) {
        console.warn(`[${logLabel}] Gemini ${modelName}: vorübergehend nicht verfügbar — Retry`);
        try {
          await sleepMs(1200);
          const retry = await callGeminiVision(
            modelName,
            prompt,
            base64Data,
            mimeType,
            maxTokens,
            options,
          );
          console.log(`[${logLabel}] Gemini OK nach Retry | Modell: ${modelName}`);
          return { text: retry.text, modelUsed: modelName, finishReason: retry.finishReason, truncated: retry.truncated };
        } catch (retryErr) {
          const retryMsg = redactProviderError(retryErr);
          errors.push(`${modelName} retry: ${retryMsg}`);
          console.warn(`[${logLabel}] Gemini ${modelName} Retry fehlgeschlagen:`, retryMsg);
          if (isGeminiQuotaError(retryErr)) quotaAttempts++;
          continue;
        }
      }
      throw err;
    }
  }
  if (totalAttempts > 0 && quotaAttempts === totalAttempts) {
    throw new Error(GEMINI_QUOTA_EXHAUSTED_MSG);
  }
  throw new Error(
    `Kein Gemini-Schichtplan-Modell verfügbar (${GEMINI_SCHICHTPLAN_MODELS.join(', ')}). ` +
      errors.join(' | '),
  );
}

/**
 * Schichtplan: Gemini-Kette, danach Claude Haiku Vision (GEMINI_SCHICHTPLAN_USE_CLAUDE_FALLBACK).
 */
async function callSchichtplanVision(
  prompt,
  base64Data,
  mimeType,
  maxTokens,
  logLabel,
  geminiOptions = {},
) {
  try {
    return await callGeminiVisionWithModelChain(
      prompt,
      base64Data,
      mimeType,
      maxTokens,
      logLabel,
      geminiOptions,
    );
  } catch (geminiErr) {
    if (!GEMINI_SCHICHTPLAN_USE_CLAUDE_FALLBACK) throw geminiErr;
    if (!anthropic) {
      throw new Error(
        'Schichtplan: Gemini fehlgeschlagen und ANTHROPIC_API_KEY fehlt (Haiku-Fallback nicht möglich). ' +
          'Bitte GEMINI_API_KEY und ANTHROPIC_API_KEY in .env prüfen oder manuell unter Einstellungen → Grundplan einrichten.',
      );
    }
    console.warn(`[${logLabel}] Schichtplan: Gemini fehlgeschlagen, Fallback Claude Haiku`);
    const imageB64 = stripDataUrlBase64(base64Data);
    try {
      const { text, truncated, finishReason } = await callClaude(
        ANTHROPIC_SCHICHTPLAN_MODEL,
        prompt,
        imageB64,
        mimeType,
        maxTokens,
      );
      return {
        text,
        modelUsed: `${ANTHROPIC_SCHICHTPLAN_MODEL} (haiku-fallback)`,
        truncated,
        finishReason,
      };
    } catch (claudeErr) {
      const geminiReason = summarizeProviderFailure('Gemini', geminiErr);
      const claudeReason = summarizeProviderFailure('Claude Haiku', claudeErr);
      console.error(`[${logLabel}] Claude Haiku Fallback fehlgeschlagen:`, redactProviderError(claudeErr));
      throw new Error(
        `${SCHICHTPLAN_ALL_PROVIDERS_FAILED_MSG} ${geminiReason}. ${claudeReason}. ` +
          'Bitte später erneut versuchen.',
      );
    }
  }
}

async function analyzeSchichtplanVision(
  base64Data,
  mimeType,
  prompt,
  logLabel,
  maxTokens,
  geminiOptions = { jsonMode: true },
) {
  const imageB64 = stripDataUrlBase64(base64Data);
  console.log(`[${logLabel}] Schichtplan-Analyse | max_tokens: ${maxTokens}`);
  const { text, modelUsed, truncated } = await callSchichtplanVision(
    prompt,
    imageB64,
    mimeType,
    maxTokens,
    logLabel,
    geminiOptions,
  );
  if (truncated) {
    console.warn(`[${logLabel}] KI-Antwort möglicherweise abgeschnitten (max_tokens)`);
  }
  const parsed = extractJsonObject(text, logLabel);
  return { parsed, modelUsed };
}

async function callClaude(modelName, prompt, base64Data, mimeType, maxTokens = 16000) {
  if (!anthropic) {
    throw new Error('ANTHROPIC_API_KEY fehlt — Claude nicht verfügbar.');
  }
  const mime = normalizeAnthropicMime(mimeType);

  // Anthropic unterscheidet image-source und document-source (für PDF)
  let contentSource;
  if (mime === 'application/pdf') {
    contentSource = {
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: base64Data },
    };
  } else {
    contentSource = {
      type: 'image',
      source: { type: 'base64', media_type: mime, data: base64Data },
    };
  }

  console.log(`[Claude] Modell: ${modelName} | MIME: ${mime}`);

  // SDK verbietet Non-Streaming, wenn max_tokens laut Heuristik >10-Min.-Antwortzeit impliziert
  // (z. B. phase=extract mit 32768). Streaming sammeln wie create()-Ergebnis.
  const stream = anthropic.messages.stream({
    model: modelName,
    max_tokens: maxTokens,
    messages: [
      {
        role: 'user',
        content: [contentSource, { type: 'text', text: prompt }],
      },
    ],
  });
  const message = await stream.finalMessage();

  const text = message.content
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('')
    .trim();

  const finishReason = message.stop_reason ?? '';
  const truncated = finishReason === 'max_tokens' || looksLikeTruncatedJson(text);

  console.log(`\n========== Claude Antwort (${modelName}) ==========`);
  console.log(`len=${text.length} stop_reason=${finishReason || '—'} truncated=${truncated}`);
  if (text.length > 2400) {
    console.log(`${text.slice(0, 900)}\n…\n${text.slice(-400)}`);
  } else {
    console.log(text);
  }
  console.log(`====================================================\n`);

  return { text, finishReason, truncated };
}

async function analyzeWithClaude(base64Data, mimeType, prompt, modelName, logLabel, maxTokens = 16000) {
  const imageB64 = stripDataUrlBase64(base64Data);
  console.log(`[${logLabel}] Starte Analyse | Modell: ${modelName} | max_tokens: ${maxTokens}`);

  const { text } = await callClaude(modelName, prompt, imageB64, mimeType, maxTokens);
  const parsed = extractJsonObject(text, logLabel);
  return { parsed, modelUsed: modelName };
}

// ============================================
// ENDPOINTS
// ============================================

function schichtplanHealthModels() {
  return {
    schichtplan_provider: 'gemini',
    schichtplan_phases: ['legend', 'detect', 'anchor', 'extract', 'full', 'personal'],
    schichtplan_gemini_models: GEMINI_SCHICHTPLAN_MODELS,
    schichtplan_skip_legend: GEMINI_SCHICHTPLAN_SKIP_LEGEND,
    schichtplan_claude_fallback: GEMINI_SCHICHTPLAN_USE_CLAUDE_FALLBACK,
    schichtplan_haiku_fallback_model: ANTHROPIC_SCHICHTPLAN_MODEL,
    lohncheck: MODEL_LOHNCHECK,
  };
}

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    models: schichtplanHealthModels(),
  });
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    models: schichtplanHealthModels(),
  });
});

/** Schichtplan-Import — body.phase: detect | anchor | extract | full | Legacy */
app.post('/api/analyze/schichtplan', async (req, res) => {
  const requestId = generateRequestId();
  try {
    const {
      image,
      mime_type,
      phase,
      gruppe,
      jahr: jahrBody,
      plan_typ: planTypBody,
      sichtbare_monate: sichtbareMonateBody,
      legend: legendBody,
    } = req.body || {};
    const legendCtx =
      legendBody && typeof legendBody === 'object' && !Array.isArray(legendBody)
        ? mergeLegendWithDefaults(legendBody)
        : null;
    if (!image || typeof image !== 'string') {
      return res.status(400).json({ error: 'image (Base64) ist erforderlich', request_id: requestId });
    }

    const mimeType = typeof mime_type === 'string' && mime_type.trim() ? mime_type.trim() : 'image/jpeg';
    const ph = String(phase ?? '').toLowerCase().trim();

    if (ph === 'legend') {
      if (GEMINI_SCHICHTPLAN_SKIP_LEGEND) {
        const normalized = normalizeLegendPhaseResult(DEFAULT_MGB_LEGEND);
        console.log(`[${requestId}] legend übersprungen (GEMINI_SCHICHTPLAN_SKIP_LEGEND) — MGB-Standard`);
        return res.json({
          request_id: requestId,
          status: 'success',
          model: 'default-mgb-legend (skip)',
          result: normalized,
        });
      }
      console.log(`[${requestId}] Schichtplan phase=legend`);
      const { parsed, modelUsed } = await analyzeSchichtplanVision(
        image,
        mimeType,
        SCHICHTPLAN_LEGEND_PROMPT,
        `${requestId}-legend`,
        GEMINI_DETECT_MAX_TOKENS,
      );
      const normalized = normalizeLegendPhaseResult(parsed);
      console.log(
        `[${requestId}] legend OK | erkannt=${normalized.legend_erkannt} | schichten=${Object.keys(normalized.schicht_mapping).length}`,
      );
      return res.json({ request_id: requestId, status: 'success', model: modelUsed, result: normalized });
    }

    if (ph === 'detect') {
      console.log(`[${requestId}] Schichtplan phase=detect`);
      const { parsed, modelUsed } = await analyzeSchichtplanVision(
        image,
        mimeType,
        SCHICHTPLAN_DETECT_PROMPT,
        `${requestId}-detect`,
        GEMINI_DETECT_MAX_TOKENS,
      );
      const slim = {
        ...parsed,
        schichten: [],
        legende: sanitizeDetectLegende(parsed?.legende),
      };
      const normalized = normalizeSchichtplanResult(slim);
      console.log(
        `[${requestId}] detect OK | Gruppen: ${normalized.gruppen.length} | sichtbare_monate: ${(normalized.sichtbare_monate || []).join(', ') || '—'}`,
      );
      return res.json({ request_id: requestId, status: 'success', model: modelUsed, result: normalized });
    }

    if (ph === 'anchor') {
      const g = sanitizeGroupName(gruppe);
      if (!g) {
        return res.status(400).json({ error: 'gruppe ist für phase=anchor erforderlich', request_id: requestId });
      }
      const jNumAnchor = jahrBody == null || jahrBody === '' ? NaN : Number(jahrBody);
      const effectiveJahrAnchor = Number.isFinite(jNumAnchor) ? jNumAnchor : 2026;
      console.log(`[${requestId}] Schichtplan phase=anchor gruppe="${g}" jahr=${effectiveJahrAnchor}`);
      const { parsed, modelUsed } = await analyzeSchichtplanVision(
        image,
        mimeType,
        buildSchichtplanAnchorPrompt(g, effectiveJahrAnchor, legendCtx),
        `${requestId}-anchor`,
        GEMINI_DETECT_MAX_TOKENS,
      );
      let normalized = normalizeAnchorPhaseResult(parsed, g, effectiveJahrAnchor);
      normalized = mergeAnchorWithLegendBlocks(normalized, legendCtx);
      const blockHint = normalized.detected_rotation_blocks?.length
        ? ` | bloecke=${normalized.detected_rotation_blocks.map((b) => `${b.schicht}${b.arbeitstage}+${b.freitage}`).join(',')}`
        : '';
      console.log(
        `[${requestId}] anchor OK | ${normalized.gruppe} | ${normalized.erster_schicht_typ} ab ${normalized.start_datum}${blockHint}`,
      );
      return res.json({ request_id: requestId, status: 'success', model: modelUsed, result: normalized });
    }

    if (ph === 'extract') {
      const g = sanitizeGroupName(gruppe);
      if (!g) {
        return res.status(400).json({ error: 'gruppe ist für phase=extract erforderlich', request_id: requestId });
      }
      const jNum = jahrBody == null || jahrBody === '' ? NaN : Number(jahrBody);
      const effectiveJahr = Number.isFinite(jNum) ? jNum : 2026;
      const planTyp = String(planTypBody ?? '').trim() || 'gruppen_raster';
      console.log(
        `[${requestId}] Schichtplan phase=extract gruppe="${g}" jahr=${effectiveJahr} plan_typ=${planTyp} (1× ganzes Jahr)`,
      );

      const imageB64 = stripDataUrlBase64(image);
      const sichtbareFromBody = parseSichtbareMonate(sichtbareMonateBody);
      const { monate, modelUsed: extractModelUsed, sichtbare_monate: sichtbareResolved } =
        await extractFullYearForGroupOnce(
          imageB64,
          mimeType,
          g,
          effectiveJahr,
          requestId,
          planTyp,
          sichtbareFromBody,
          legendCtx,
        );

      const cellCount = Object.values(monate).reduce(
        (s, m) => s + Object.values(m).reduce((s2, g0) => s2 + Object.keys(g0).length, 0),
        0
      );
      console.log(`[${requestId}] extract OK | Monate: ${Object.keys(monate).length} | Zellen: ${cellCount}`);

      const result = {
        success: true,
        werk: '',
        plan_nr: '',
        jahr: effectiveJahr,
        gruppe: g,
        legende: {},
        markierte_gruppe: g,
        gruppen: [g],
        sichtbare_monate: sichtbareResolved,
        monate,
        plan_typ: planTyp,
      };
      return res.json({ request_id: requestId, status: 'success', model: extractModelUsed, result });
    }

    if (ph === 'full' || ph === 'personal') {
      console.log(`[${requestId}] Schichtplan phase=${ph} (persönlicher Jahresplan)`);
      const personalPrompt = buildPersonalSchichtplanPrompt(gruppe);
      const { parsed, modelUsed } = await analyzeSchichtplanVision(
        image,
        mimeType,
        personalPrompt,
        `${requestId}-personal`,
        GEMINI_EXTRACT_MAX_TOKENS,
      );
      const normalized = normalizePersonalFlat(parsed, requestId);
      console.log(
        `[${requestId}] personal OK | jahr=${normalized.jahr} | gruppe=${normalized.gruppe || '—'} | Zellen=${countPersonalCells(normalized.monate)}`,
      );
      return res.json({ request_id: requestId, status: 'success', model: modelUsed, result: normalized });
    }

    console.log(`[${requestId}] Schichtplan-Analyse (legacy, ohne phase)`);
    const { parsed, modelUsed } = await analyzeSchichtplanVision(
      image,
      mimeType,
      SCHICHTPLAN_PROMPT,
      requestId,
      16000,
    );
    const normalized = normalizeSchichtplanResult(parsed);

    const cellCount = Object.values(normalized.monate).reduce(
      (s, m) => s + Object.values(m).reduce((s2, g0) => s2 + Object.keys(g0).length, 0),
      0,
    );
    const legacyMonthCount = Object.keys(normalized.monate).length;
    const minRequiredLegacy = minRequiredShiftCellsForExtract(legacyMonthCount);
    if (cellCount < minRequiredLegacy) {
      const schLen = Array.isArray(parsed?.schichten) ? parsed.schichten.length : 0;
      console.warn(
        `[${requestId}] Legacy: Zellen=${cellCount}, Monate=${legacyMonthCount}, minRequired=${minRequiredLegacy}, schichten.length=${schLen}`,
      );
      return res.status(422).json({
        success: false,
        error: `Zu wenige Schicht-Tage erkannt (${cellCount}, bei ${legacyMonthCount} Monat(en) mindestens ${minRequiredLegacy} erwartet).`,
        request_id: requestId,
      });
    }

    console.log(`[${requestId}] OK | Modell: ${modelUsed} | Gruppen: ${normalized.gruppen.length} | Zellen: ${cellCount}`);

    res.json({ request_id: requestId, status: 'success', model: modelUsed, result: normalized });
  } catch (error) {
    const rawMsg = String(error?.message ?? error);
    const ph = String((req.body || {}).phase ?? '').toLowerCase().trim();
    const msg = formatSchichtplanClientError(error, ph);
    console.error(`[${requestId}] Fehler Schichtplan:`, rawMsg);
    const clientErr =
      rawMsg.startsWith('Extraktion unvollständig') ||
      rawMsg.startsWith('KI hat') ||
      rawMsg.startsWith('Extraktion unrealistisch');
    res.status(clientErr ? 422 : 500).json({ success: false, error: msg, request_id: requestId });
  }
});

/** Lohncheck — Einzelbild */
app.post('/api/analyze', async (req, res) => {
  const t0 = Date.now();
  try {
    if (!anthropic) {
      return res.status(503).json({ error: 'ANTHROPIC_API_KEY fehlt — Lohncheck nicht verfügbar.' });
    }
    const { image, type, mime_type } = req.body || {};
    if (!image || typeof image !== 'string') return res.status(400).json({ error: 'image (Base64) ist erforderlich' });
    if (type !== 'payslip') return res.status(400).json({ error: 'Nur type: "payslip" wird unterstützt' });

    const mimeType = typeof mime_type === 'string' && mime_type.trim() ? mime_type.trim() : 'image/jpeg';
    console.log('Lohncheck, MIME:', mimeType);

    const { parsed, modelUsed } = await analyzeWithClaude(image, mimeType, LOHNCHECK_PROMPT, MODEL_LOHNCHECK, 'Lohncheck');
    res.json({ result: parsed, model: modelUsed, processing_time_ms: Date.now() - t0 });
  } catch (error) {
    console.error('Fehler Lohncheck:', error.message);
    res.status(500).json({ success: false, error: error.message, processing_time_ms: Date.now() - t0 });
  }
});

/** Lohncheck — Mehrere Seiten (PDF) */
app.post('/api/analyze/lohncheck', async (req, res) => {
  const requestId = generateRequestId();
  const t0 = Date.now();
  try {
    if (!anthropic) {
      return res.status(503).json({ error: 'ANTHROPIC_API_KEY fehlt — Lohncheck nicht verfügbar.', request_id: requestId });
    }
    const { images, mime_type } = req.body || {};
    if (!Array.isArray(images) || images.length === 0) {
      return res.status(400).json({ error: 'Keine Dokumentendaten empfangen', request_id: requestId });
    }

    const mime = normalizeAnthropicMime(typeof mime_type === 'string' && mime_type.trim() ? mime_type.trim() : 'application/pdf');
    console.log(`[${requestId}] Lohncheck multi, Seiten: ${images.length}, MIME: ${mime}`);

    // Mehrere Seiten als einzelne Content-Blöcke
    const contentBlocks = [];
    for (const img of images) {
      const b64 = String(img).replace(/^data:.*;base64,/, '').trim();
      if (mime === 'application/pdf') {
        contentBlocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } });
      } else {
        contentBlocks.push({ type: 'image', source: { type: 'base64', media_type: mime, data: b64 } });
      }
    }
    contentBlocks.push({ type: 'text', text: LOHNCHECK_PROMPT });

    const stream = anthropic.messages.stream({
      model: MODEL_LOHNCHECK,
      max_tokens: 4096,
      messages: [{ role: 'user', content: contentBlocks }],
    });
    const message = await stream.finalMessage();

    const responseText = message.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
    const jsonData = extractJsonObject(responseText);

    res.json({ status: 'success', result: jsonData, request_id: requestId, processing_time_ms: Date.now() - t0 });
  } catch (error) {
    const msg = String(error?.message ?? error);
    console.error(`[${requestId}] Lohn-Fehler:`, msg);
    res.status(500).json({ error: msg, request_id: requestId });
  }
});

// ============================================
// SERVER START
// ============================================

const server = app.listen(PORT, HOST, () => {
  console.log('=================================');
  console.log(`API auf http://${HOST}:${PORT}`);
  const geminiChain = GEMINI_SCHICHTPLAN_MODELS.join(' → ');
  if (GEMINI_SCHICHTPLAN_USE_CLAUDE_FALLBACK) {
    console.log(`Schichtplan: ${geminiChain} → Haiku fallback (${ANTHROPIC_SCHICHTPLAN_MODEL})`);
  } else {
    console.log(`Schichtplan: ${geminiChain} (Haiku-Fallback aus)`);
  }
  if (GEMINI_SCHICHTPLAN_SKIP_LEGEND) {
    console.log('Schichtplan: Legenden-Phase übersprungen (GEMINI_SCHICHTPLAN_SKIP_LEGEND=true)');
  }
  console.log(`Lohncheck:   ${MODEL_LOHNCHECK}`);
  console.log('Endpoints:');
  console.log('  POST /api/analyze/schichtplan');
  console.log('  POST /api/analyze');
  console.log('  POST /api/analyze/lohncheck');
  console.log('  GET  /health');
  console.log('=================================');
});

server.timeout = 180000;

// Verhindert sofortiges Beenden (wichtig bei npm run dev / concurrently)
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err.message);
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason);
});
