/**
 * Extrahiert die Schichtzeile für eine markierte Gruppe (z. B. gelb) aus Bild/PDF via Gemini Flash.
 * Ausgabe: striktes JSON-Array — hier zusätzlich per responseSchema erzwungen und nachgelagert validiert.
 *
 * Schichtplan-Import (ImportPlanModal) nutzt Gemini über server.js (phase detect | extract).
 * extractGruppeShiftRowWithGemini15Flash wird vom Import nicht aufgerufen — Legacy/optionaler Gemini-Pfad.
 */

import {
  GoogleGenerativeAI,
  GoogleGenerativeAIFetchError,
  SchemaType,
  type GenerationConfig,
  type Schema,
} from '@google/generative-ai';

import { getGeminiApiKey } from './geminiKey';
import { stripJsonFence } from './salaryGemini';

const GEMINI_GEN_LANG_CLIENT_PROJECT_ID = 'gen-lang-client-0046191691';

/** Aktuelles Gemini 2.5 Flash (konsistent mit server.js). */
export const SHIFT_PLAN_EXTRACT_MODEL = 'gemini-2.5-flash';

export type ShiftPlanDayEntry = {
  date: string;
  shift: 'F' | 'S' | 'N' | 'FREI';
};

const SHIFT_ENUM = ['F', 'S', 'N', 'FREI'] as const;

const shiftPlanArraySchema: Schema = {
  type: SchemaType.ARRAY,
  items: {
    type: SchemaType.OBJECT,
    properties: {
      date: { type: SchemaType.STRING, description: 'ISO-Datum YYYY-MM-DD, Jahr muss dem Plan entsprechen.' },
      shift: { type: SchemaType.STRING, format: 'enum', enum: [...SHIFT_ENUM] as string[] },
    },
    required: ['date', 'shift'],
  },
};

/** Mindestanzahl Einträge nach Parse — grobe Plausibilität (ein Aufruf, ganzjähriger Kontext). */
const MIN_SHIFT_EXTRACT_ENTRIES = 28;

function buildSystemInstruction(contextDateDe: string, groupLabel: string, expectedYear: number): string {
  return (
    'Du bist ein präziser Extraktions-Assistent für deutsche Schichtpläne.\n' +
    'Aktuelles Referenzdatum (Kontext): ' +
    contextDateDe +
    '.\n' +
    '╔══════════════════════════════════════════════════════════════════╗\n' +
    '║ ZIEL-ZEILE / GRUPPE (Zeilennamen aus dem Plan, nicht raten):    ║\n' +
    '║  ' +
    groupLabel +
    '\n' +
    '║ Nutze die gedruckte Beschriftung links/am Zeilenkopf — nicht     ║\n' +
    '║ die Spaltenposition als Gruppenname raten.                       ║\n' +
    '╚══════════════════════════════════════════════════════════════════╝\n' +
    'Kalenderjahr ' +
    expectedYear +
    ' — jedes "date" als YYYY-MM-DD; ordne Zellen über die im Raster sichtbaren KALENDERTAGSNUMMERN ' +
    '(1–31) und Wochentagsköpfe zu, nicht über "n-te Spalte von links".\n' +
    'Mehrere Monate: Randtage aus Vormonat/Nachmonat im Raster dem echten Kalenderdatum zuordnen; ' +
    'alle ausgegebenen "date"-Werte müssen zum Planjahr ' +
    expectedYear +
    ' passen (keine falsche Monatszuordnung nur wegen der Überschrift).\n' +
    'OPTIONAL: Wenn eine Farb-/Symbol-Legende sichtbar ist, Kürzel danach interpretieren.\n' +
    'Schicht-Mapping (ohne Legende): F = Frühschicht, S = Spätschicht, N = Nachtschicht, FREI = leer/Wochenende.\n' +
    'FEIERTAGS-REGEL (* / Punkt •): Ein alleinstehendes * oder Punkt • (z. B. am 01.01.) bedeutet Feiertag = FREI (NICHT in die nächste Schicht verschieben). ' +
    'Nur wenn direkt daneben ein Schichtbuchstabe steht (z. B. *N, *S, *F), gilt dieser Buchstabe als shift (N, S, F). ' +
    'Niemals den gesamten Monats-/Jahresanfang aus einer einzelnen Randzelle ableiten — jede Tageszelle einzeln ablesen!\n' +
    'Antwort: ausschließlich ein JSON-Array von Objekten mit Feldern date und shift — kein Markdown, kein Erklärungstext.'
  );
}

function isValidShift(s: string): s is ShiftPlanDayEntry['shift'] {
  return (SHIFT_ENUM as readonly string[]).includes(s);
}

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Entfernt typische KI-Artefakte und parst das JSON-Array.
 */
export function parseShiftPlanExtractResponse(raw: string): unknown {
  let t = stripJsonFence(raw.trim());
  const arrStart = t.indexOf('[');
  const arrEnd = t.lastIndexOf(']');
  if (arrStart >= 0 && arrEnd > arrStart) {
    t = t.slice(arrStart, arrEnd + 1);
  }
  return JSON.parse(t);
}

/**
 * Prüft Struktur, Datumsformat und erwartetes Jahr; normalisiert shift-Großschreibung.
 */
export function validateAndNormalizeShiftEntries(
  parsed: unknown,
  expectedYear: number
): ShiftPlanDayEntry[] {
  if (!Array.isArray(parsed)) {
    throw new Error('Gemini-Antwort ist kein JSON-Array.');
  }
  const out: ShiftPlanDayEntry[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const row = parsed[i];
    if (!row || typeof row !== 'object') {
      throw new Error('Ungültiges Array-Element bei Index ' + i);
    }
    const date = (row as { date?: unknown }).date;
    const shiftRaw = (row as { shift?: unknown }).shift;
    if (typeof date !== 'string' || typeof shiftRaw !== 'string') {
      throw new Error('Eintrag ' + i + ': date und shift müssen Strings sein.');
    }
    const m = DATE_KEY_RE.exec(date.trim());
    if (!m) {
      throw new Error('Eintrag ' + i + ': Datum muss YYYY-MM-DD sein, erhalten: ' + date);
    }
    const y = Number(m[1]);
    if (y !== expectedYear) {
      throw new Error(
        'Eintrag ' + i + ': Jahr ist ' + y + ', erwartet ' + expectedYear + ' — Kalenderzuordnung prüfen.'
      );
    }
    const shiftUp = shiftRaw.trim().toUpperCase();
    const shift = shiftUp === 'FREE' ? 'FREI' : shiftUp;
    if (!isValidShift(shift)) {
      throw new Error('Eintrag ' + i + ': shift muss F, S, N oder FREI sein, erhalten: ' + shiftRaw);
    }
    out.push({ date: date.trim(), shift });
  }
  return out;
}

export type GeminiShiftExtractMedia = {
  /** Raw Base64 ohne data:-Prefix */
  base64: string;
  /** z. B. image/jpeg, image/png, application/pdf */
  mimeType: string;
};

export type ExtractGruppeShiftRowOptions = {
  media: GeminiShiftExtractMedia;
  /** z. B. "09.05.2026" — für den System-Kontext */
  contextDateDe: string;
  /** z. B. "Team A" oder "Zeile 01" — exakt wie im Plan gedruckt */
  groupLabel?: string;
  expectedYear?: number;
  maxOutputTokens?: number;
};

/**
 * Sendet Bild oder PDF an Gemini Flash und liefert validierte Schichtliste.
 */
export async function extractGruppeShiftRowWithGemini15Flash(
  options: ExtractGruppeShiftRowOptions
): Promise<ShiftPlanDayEntry[]> {
  const apiKey = await getGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY fehlt');
  }

  const expectedYear = options.expectedYear ?? 2026;
  const groupLabel = options.groupLabel ?? 'Team A';
  const maxOut = options.maxOutputTokens ?? 8192;

  const genAI = new GoogleGenerativeAI(apiKey);
  const generationConfig: GenerationConfig = {
    temperature: 0.1,
    maxOutputTokens: maxOut,
    responseMimeType: 'application/json',
    responseSchema: shiftPlanArraySchema,
  };

  const model = genAI.getGenerativeModel(
    {
      model: SHIFT_PLAN_EXTRACT_MODEL,
      systemInstruction: buildSystemInstruction(options.contextDateDe, groupLabel, expectedYear),
      generationConfig,
    },
    { apiClient: GEMINI_GEN_LANG_CLIENT_PROJECT_ID }
  );

  try {
    const result = await model.generateContent({
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: options.media.mimeType,
                data: options.media.base64,
              },
            },
            {
              text:
                'Extrahiere die komplette sichtbare Periode für die Zeile "' +
                groupLabel +
                '" als JSON-Array (date + shift). Ein Aufruf mit ganzjährigem Kontext: ' +
                'Tagesnummern im Raster ablesen, keine Spaltenoffsets. Jahr ' +
                expectedYear +
                ' strikt einhalten.',
            },
          ],
        },
      ],
    });

    const text = result.response.text().trim();
    const parsed = parseShiftPlanExtractResponse(text);
    const entries = validateAndNormalizeShiftEntries(parsed, expectedYear);
    if (entries.length < MIN_SHIFT_EXTRACT_ENTRIES) {
      throw new Error(
        'Extraktion unvollständig: nur ' +
          entries.length +
          ' Tage (mindestens ' +
          MIN_SHIFT_EXTRACT_ENTRIES +
          ' erwartet). Plan schärfer abfotografieren oder Gruppe prüfen.'
      );
    }
    return entries;
  } catch (e) {
    if (e instanceof GoogleGenerativeAIFetchError && e.status === 404) {
      throw new Error('Modell ' + SHIFT_PLAN_EXTRACT_MODEL + ' nicht verfügbar (404). API/Region prüfen.');
    }
    throw e;
  }
}
