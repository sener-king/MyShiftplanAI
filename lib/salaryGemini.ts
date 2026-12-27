/**
 * Gemini generateContent (Multimodal: Bilder, PDF, Text).
 * Akzeptiert dieselbe User-Content-Struktur wie zuvor Anthropic (setup/check).
 * Bilder werden vor dem Senden verkleinert (max. Breite, JPEG-Qualität) und bei 429 retried.
 */

import {
  GoogleGenerativeAI,
  GoogleGenerativeAIFetchError,
  SchemaType,
  type GenerationConfig,
  type Part,
  type Schema,
} from '@google/generative-ai';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';

import { parseEuroFloat } from './salaryUtils';
import { zuschlagRateProStunde, vormonat } from './salaryCore';
import { getGeminiApiKey } from './geminiKey';

/** Google AI Studio / Generative Language Client-Projekt (Attribution, x-goog-api-client). */
const GEMINI_GEN_LANG_CLIENT_PROJECT_ID = 'gen-lang-client-0046191691';

const FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro'] as const;

/**
 * `responseMimeType: "application/json"` und `responseSchema` nur setzen, wenn das Modell das unterstützt.
 * Standard: Aufruf ohne Schema (siehe {@link buildSalaryGeminiGenerationConfig}).
 */
export function modelSupportsResponseMimeTypeSchema(modelName: string): boolean {
  const id = modelName.toLowerCase().trim();
  return (
    id.includes('gemini-2.5') ||
    id.includes('gemini-2.0') ||
    id.includes('gemini-1.5-flash') ||
    id.includes('gemini-1.5-pro')
  );
}

/** Erst ohne Schema; JSON-Schema/MIME nur ergänzen, wenn explizit gewünscht und Modell fähig. */
export function buildSalaryGeminiGenerationConfig(
  maxOutputTokens: number,
  modelName: string,
  withJsonSchema?: GenerationConfig['responseSchema']
): GenerationConfig {
  const base: GenerationConfig = {
    temperature: 0.1,
    maxOutputTokens,
  };
  if (
    withJsonSchema != null &&
    modelSupportsResponseMimeTypeSchema(modelName)
  ) {
    base.responseMimeType = 'application/json';
    base.responseSchema = withJsonSchema;
  }
  return base;
}

export type GeminiUserContentBlock =
  | { type: 'text'; text: string }
  | {
      type: 'image';
      source: { type: 'base64'; media_type: string; data: string };
    }
  | {
      type: 'document';
      source: { type: 'base64'; media_type: string; data: string };
    };

export type GeminiMessagesBody = {
  model?: string;
  max_tokens?: number;
  /** Wenn gesetzt: JSON-Ausgabe per Schema (z. B. Rohdaten-Extraktion ohne KI-Mathematik). */
  responseSchema?: GenerationConfig['responseSchema'];
  messages: Array<{ role: string; content: GeminiUserContentBlock[] }>;
};

const GEMINI_MAX_IMAGE_WIDTH = 800;
const GEMINI_JPEG_QUALITY = 0.5;
const GEMINI_RETRY_ATTEMPTS = 3;
const GEMINI_RETRY_MS = 3000;

async function geminiGenerateWithModelFallback(
  parts: Part[],
  maxOutputTokens: number,
  responseSchema?: GenerationConfig['responseSchema']
): Promise<unknown> {
  const apiKey = await getGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY fehlt');
  }

  const genAI = new GoogleGenerativeAI(apiKey);

  for (let i = 0; i < FALLBACK_MODELS.length; i++) {
    const modelName = FALLBACK_MODELS[i];
    try {
      const model = genAI.getGenerativeModel(
        {
          model: modelName,
          generationConfig: buildSalaryGeminiGenerationConfig(
            maxOutputTokens,
            modelName,
            responseSchema
          ),
        },
        { apiClient: GEMINI_GEN_LANG_CLIENT_PROJECT_ID }
      );

      const result = await model.generateContent({
        contents: [{ role: 'user', parts }],
      });

      return result.response as unknown;
    } catch (e) {
      if (e instanceof GoogleGenerativeAIFetchError && e.status === 404) {
        continue;
      }
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('404') || /not\s*found/i.test(msg)) {
        continue;
      }
      throw e;
    }
  }
  throw new Error('Kein Gemini Modell verfügbar');
}

export function stripJsonFence(text: string): string {
  let t = text.trim();
  if (t.startsWith('```')) {
    t = t.replace(/^```(?:json)?\s*/i, '');
    t = t.replace(/\s*```\s*$/, '');
  }
  return t.trim();
}

function blockToGeminiSdkPart(block: GeminiUserContentBlock): Part {
  if (block.type === 'text') {
    return { text: block.text };
  }
  const mime = block.source.media_type;
  return {
    inlineData: {
      mimeType: mime,
      data: block.source.data,
    },
  };
}

export function extractTextFromGemini(data: unknown): string {
  const d = data as {
    error?: { message?: string };
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      finishReason?: string;
    }>;
    promptFeedback?: { blockReason?: string };
  };
  if (d.error?.message) {
    throw new Error(d.error.message);
  }
  if (d.promptFeedback?.blockReason) {
    throw new Error('Prompt blockiert: ' + d.promptFeedback.blockReason);
  }
  const cands = d.candidates;
  if (!cands?.length) return '';
  let out = '';
  for (let c = 0; c < cands.length; c++) {
    const parts = cands[c]?.content?.parts;
    if (!parts?.length) continue;
    for (let i = 0; i < parts.length; i++) {
      const t = parts[i]?.text;
      if (typeof t === 'string' && t.length > 0) out += t;
    }
  }
  return out;
}

/** SDK-`response.text()` nutzen, sonst Rohkandidaten (alle `candidates`, alle Text-Parts). */
export function getGeminiSdkResponseText(response: unknown): string {
  const r = response as { text?: () => string };
  if (typeof r?.text === 'function') {
    try {
      const t = r.text();
      if (typeof t === 'string' && t.trim().length > 0) return t;
    } catch {
      /* z. B. keine Text-Parts → extractTextFromGemini */
    }
  }
  return extractTextFromGemini(response);
}

export function getGeminiSdkFinishReason(response: unknown): string | undefined {
  const d = response as { candidates?: Array<{ finishReason?: string }> };
  return d.candidates?.[0]?.finishReason;
}

function sleep(ms: number): Promise<void> {
  return new Promise(function (r) {
    setTimeout(r, ms);
  });
}

function isRateLimitedError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return (
    msg.includes('429') ||
    msg.includes('TooManyRequests') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Quota exceeded')
  );
}

/** Vor dem API-Call: Bild-Base64 groß genug, sonst Erkennung meist sinnlos. */
export async function compressImage(base64: string): Promise<string> {
  const sizeKB = ((base64.length * 3) / 4) / 1024;
  console.log('Bildgröße:', sizeKB, 'KB');
  if (sizeKB < 50) {
    throw new Error('Bild zu klein/unscharf. Bitte höhere Auflösung nutzen!');
  }
  return base64;
}

/**
 * Bilder: max. Breite + JPEG-Kompression. PDF/Text unverändert.
 * Blöcke nacheinander verarbeiten (weniger Speicher-Spikes).
 */
async function prepareGeminiUserContent(blocks: GeminiUserContentBlock[]): Promise<GeminiUserContentBlock[]> {
  const out: GeminiUserContentBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.type !== 'image') {
      out.push(block);
      continue;
    }
    const mime = block.source.media_type;
    if (!mime.startsWith('image/')) {
      out.push(block);
      continue;
    }
    await compressImage(block.source.data);
    try {
      const ext = mime === 'image/png' ? 'png' : 'jpg';
      const inPath = `${FileSystem.cacheDirectory}gemini-in-${Date.now()}-${i}.${ext}`;
      await FileSystem.writeAsStringAsync(inPath, block.source.data, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const result = await ImageManipulator.manipulateAsync(
        inPath,
        [{ resize: { width: GEMINI_MAX_IMAGE_WIDTH } }],
        { compress: GEMINI_JPEG_QUALITY, format: ImageManipulator.SaveFormat.JPEG }
      );
      void FileSystem.deleteAsync(inPath, { idempotent: true }).catch(function () {});
      const outB64 = await FileSystem.readAsStringAsync(result.uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      void FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(function () {});
      out.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: 'image/jpeg',
          data: outB64,
        },
      });
    } catch {
      out.push(block);
    }
  }
  return out;
}

async function geminiGenerateOnce(body: GeminiMessagesBody): Promise<unknown> {
  if (!(await getGeminiApiKey())) {
    throw new Error('GEMINI_API_KEY fehlt');
  }

  const userIdx = body.messages.findIndex(function (m) {
    return m.role === 'user';
  });
  if (userIdx < 0 || !body.messages[userIdx]?.content?.length) {
    throw new Error('Keine User-Nachricht mit Inhalt.');
  }
  const prepared = await prepareGeminiUserContent(body.messages[userIdx].content);
  const parts = prepared.map(blockToGeminiSdkPart);
  const maxOut = body.max_tokens ?? 1000;

  return await geminiGenerateWithModelFallback(parts, maxOut, body.responseSchema);
}

/**
 * Entspricht dem früheren anthropicMessages-Aufruf: erste User-Message → ein Gemini-Turn.
 * Inkl. Bildkompression und Retry bei 429.
 */
export async function geminiMessages(body: GeminiMessagesBody): Promise<unknown> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < GEMINI_RETRY_ATTEMPTS; attempt++) {
    try {
      return await geminiGenerateOnce(body);
    } catch (e) {
      lastErr = e;
      if (isRateLimitedError(e) && attempt < GEMINI_RETRY_ATTEMPTS - 1) {
        await sleep(GEMINI_RETRY_MS);
        continue;
      }
      throw e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

const SETUP_JSON_SCHEMA =
  '{\n' +
  '  "stundensatz": 24.03,\n' +
  '  "monatsstunden": 152,\n' +
  '  "zuschl_12_5_satz": 2.25,\n' +
  '  "zuschl_20_satz": 3.60,\n' +
  '  "zuschl_urlaub_satz": 1.82,\n' +
  '  "zuschl_feiertag_satz": 1.82,\n' +
  '  "vb_ueberweisung": 40.00\n' +
  '}\n';

/** Rohextrakt aus einer Entgeltabrechnung (Setup), wie von der KI geliefert. */
export type PayslipSetupExtract = {
  monat?: string;
  jahr?: number;
  grundlohn?: number;
  stunden?: number;
  netto_betrag?: number;
  waehrung?: string;
  stundensatz?: number;
  /** €/h aus Spalte Betr./Einh. KZ 1205 (Mittag 25 %), nur App-Logik */
  zuschl_12_5_satz?: number;
  zuschl_12_5_stunden?: number;
  zuschl_12_5_betrag?: number;
  /** €/h aus Spalte Betr./Einh. KZ 1215 (Nacht/Spät 20 %), nur App-Logik */
  zuschl_20_satz?: number;
  zuschl_20_stunden?: number;
  zuschl_20_betrag?: number;
  zuschl_urlaub_stunden?: number;
  zuschl_urlaub_satz?: number;
  zuschl_urlaub_betrag?: number;
  zuschl_feiertag_stunden?: number;
  zuschl_feiertag_satz?: number;
  zuschl_feiertag_betrag?: number;
  zulagenGesamt?: number;
  bruttoEntgelt?: number;
  nettoEntgelt?: number;
  nachverrechnungVormonat?: number;
  vbUeberweisung?: number;
  vb_ueberweisung?: number;
  auszahlung?: number;
};

/** Für setup.tsx Ergebnisanzeige / Speichern. */
export type SetupAiJson = {
  stundensatz?: number;
  monatsstunden?: number;
  /** Std./Anz. KZ 0401 (für Audit Statistik vs. Plan) */
  zettel_std_0401?: number;
  zuschl_12_5_satz?: number;
  zuschl_20_satz?: number;
  zuschl_urlaub_satz?: number;
  zuschl_feiertag_satz?: number;
  vb_ueberweisung?: number;
  /** Zahlbetrag ÷ Brutto laut KI-Abrechnung → Lohncheck-Schätzung näher am Zettel */
  auszahlung_brutto_faktor?: number;
};

function numExtract(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return isNaN(n) ? fallback : n;
}

function vbFromExtract(p: PayslipSetupExtract): number {
  return numExtract(p.vbUeberweisung ?? p.vb_ueberweisung, NaN);
}

function mergedMonatsstunden(older: PayslipSetupExtract, newer: PayslipSetupExtract): number {
  const n = numExtract(newer.stunden, NaN);
  const o = numExtract(older.stunden, NaN);
  if (!isNaN(n) && n > 0) return n;
  if (!isNaN(o) && o > 0) return o;
  return 152;
}

function mergedBetragStd(
  older: PayslipSetupExtract,
  newer: PayslipSetupExtract,
  keys: { betrag: keyof PayslipSetupExtract; std: keyof PayslipSetupExtract }
): { betrag: number; std: number } {
  const bN = numExtract(newer[keys.betrag], NaN);
  const bO = numExtract(older[keys.betrag], NaN);
  const sN = numExtract(newer[keys.std], NaN);
  const sO = numExtract(older[keys.std], NaN);
  const betrag = !isNaN(bN) && bN !== 0 ? bN : !isNaN(bO) ? bO : 0;
  const std = !isNaN(sN) && sN > 0 ? sN : !isNaN(sO) && sO > 0 ? sO : 0;
  return { betrag, std };
}

/** Expliziter €/h aus älterem KI-JSON (unter 100), falls kein Betrag extrahiert wurde. */
function legacySatzEuroProH(
  older: PayslipSetupExtract,
  newer: PayslipSetupExtract,
  key: keyof PayslipSetupExtract
): number {
  const a = numExtract(newer[key], NaN);
  const b = numExtract(older[key], NaN);
  if (!isNaN(a) && a > 0 && a < 100) return a;
  if (!isNaN(b) && b > 0 && b < 100) return b;
  return 0;
}

/**
 * Zwei Abrechnungen → Konfigurationswerte (neuerer Monat bevorzugt, sonst älterer).
 * Zuschlagsfelder: €/h = Betrag ÷ Std./Anz. (Zeile); ohne Std. → Fallback Monatsstunden.
 */
function pickMergedSatzAusKz(
  older: PayslipSetupExtract,
  newer: PayslipSetupExtract,
  key: keyof PayslipSetupExtract
): number {
  const a = numJsonDeNaN(newer[key]);
  const b = numJsonDeNaN(older[key]);
  if (Number.isFinite(a) && a > 0 && a < 120) return a;
  if (Number.isFinite(b) && b > 0 && b < 120) return b;
  return NaN;
}

export function mergePayslipSetupExtracts(older: PayslipSetupExtract, newer: PayslipSetupExtract): SetupAiJson {
  const monStd = mergedMonatsstunden(older, newer);
  const m12 = mergedBetragStd(older, newer, { betrag: 'zuschl_12_5_betrag', std: 'zuschl_12_5_stunden' });
  const m20 = mergedBetragStd(older, newer, { betrag: 'zuschl_20_betrag', std: 'zuschl_20_stunden' });
  const mU = mergedBetragStd(older, newer, { betrag: 'zuschl_urlaub_betrag', std: 'zuschl_urlaub_stunden' });
  const mF = mergedBetragStd(older, newer, { betrag: 'zuschl_feiertag_betrag', std: 'zuschl_feiertag_stunden' });

  const vbN = vbFromExtract(newer);
  const vbO = vbFromExtract(older);
  const vb =
    !isNaN(vbN) && vbN !== 0 ? vbN : !isNaN(vbO) ? vbO : 0;

  const stN = numExtract(newer.stundensatz, NaN);
  const stO = numExtract(older.stundensatz, NaN);
  const stundensatz =
    !isNaN(stN) && stN > 0 ? stN : !isNaN(stO) && stO > 0 ? stO : 0;

  const s12 = pickMergedSatzAusKz(older, newer, 'zuschl_12_5_satz');
  const s20 = pickMergedSatzAusKz(older, newer, 'zuschl_20_satz');

  return {
    stundensatz,
    monatsstunden: monStd,
    zettel_std_0401: monStd > 0 ? monStd : undefined,
    zuschl_12_5_satz: Number.isFinite(s12)
      ? s12
      : m12.betrag > 0
        ? zuschlagRateProStunde(m12.betrag, m12.std, monStd)
        : legacySatzEuroProH(older, newer, 'zuschl_12_5_satz'),
    zuschl_20_satz: Number.isFinite(s20)
      ? s20
      : m20.betrag > 0
        ? zuschlagRateProStunde(m20.betrag, m20.std, monStd)
        : legacySatzEuroProH(older, newer, 'zuschl_20_satz'),
    zuschl_urlaub_satz:
      mU.betrag > 0
        ? zuschlagRateProStunde(mU.betrag, mU.std, monStd)
        : legacySatzEuroProH(older, newer, 'zuschl_urlaub_satz'),
    zuschl_feiertag_satz:
      mF.betrag > 0
        ? zuschlagRateProStunde(mF.betrag, mF.std, monStd)
        : legacySatzEuroProH(older, newer, 'zuschl_feiertag_satz'),
    vb_ueberweisung: vb,
  };
}

function asRecordLoose(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
}

/** Kennzahl nur Ziffern; führende Null (0401). Toleriert Leerzeichen in der KI-Antwort. */
function lohnartKzNormalized(v: unknown): string {
  const d = String(v ?? '').replace(/\D/g, '');
  if (!d) return '';
  return d.length <= 4 ? d.padStart(4, '0') : d;
}

/** MM/JJ-Vergleichsschlüssel, z. B. Januar 2026 → "01/26". */
function formatMmJjCompare(month1to12: number, yearFull: number): string {
  return `${String(month1to12).padStart(2, '0')}/${String(yearFull).slice(-2)}`;
}

/** Spalte MM/JJ vom Zettel → kanonisch "01/26". */
function normalizeMmJjField(v: unknown): string | null {
  const raw = String(v ?? '').trim();
  if (!raw) return null;
  const compact = raw.replace(/\s+/g, '');
  const m = compact.match(/^(\d{1,2})[\/.\-](\d{2}|\d{4})$/);
  if (!m) return null;
  const mo = Math.min(12, Math.max(1, parseInt(m[1], 10)));
  const yrPart = m[2];
  const yn = parseInt(yrPart, 10);
  if (!Number.isFinite(yn)) return null;
  const y = yrPart.length >= 3 ? yn : yn >= 70 ? 1900 + yn : 2000 + yn;
  if (!Number.isFinite(y) || y < 1970) return null;
  return formatMmJjCompare(mo, y);
}

function mmJjFromRow(r: Record<string, unknown>): string | null {
  return normalizeMmJjField(r.mm_jj_text ?? r.mm_jj ?? r['MM/JJ'] ?? r.mmjj ?? '');
}

function filterLohnartenRowsByKzAndPeriod(rowsUnknown: unknown, kzWant: string, periodJj: string | null): unknown[] {
  const list = Array.isArray(rowsUnknown) ? (rowsUnknown as unknown[]) : [];
  const want = lohnartKzNormalized(kzWant);
  const kzRows = list.filter(function (r: unknown) {
    return lohnartKzNormalized(asRecordLoose(r).kennzahl) === want;
  });
  if (periodJj == null || kzRows.length === 0) return kzRows;
  const withJj = kzRows.filter(function (r: unknown) {
    return mmJjFromRow(asRecordLoose(r)) != null;
  });
  if (withJj.length === 0) return kzRows;
  const hit = kzRows.filter(function (r: unknown) {
    const jj = mmJjFromRow(asRecordLoose(r));
    return jj != null && jj === periodJj;
  });
  return hit.length > 0 ? hit : kzRows;
}

function aggregateKzFromRows(rowsPicked: unknown[]): { stunden: number; satz: number; betrag: number } {
  if (rowsPicked.length === 0) {
    return { stunden: NaN, satz: NaN, betrag: NaN };
  }
  let betragSum = 0;
  let stundenSum = 0;
  let satzWeighted = 0;
  for (let i = 0; i < rowsPicked.length; i++) {
    const b = parseKzBlock(rowsPicked[i]);
    if (Number.isFinite(b.betrag) && b.betrag > 0) betragSum += b.betrag;
    if (Number.isFinite(b.stunden) && b.stunden > 0) {
      stundenSum += b.stunden;
      if (Number.isFinite(b.satz) && b.satz > 0) {
        satzWeighted += b.satz * b.stunden;
      }
    }
  }
  let satz = NaN;
  if (stundenSum > 0 && satzWeighted > 0) {
    satz = satzWeighted / stundenSum;
  } else if (rowsPicked.length === 1) {
    satz = parseKzBlock(rowsPicked[0]).satz;
  } else if (stundenSum > 0 && betragSum > 0) {
    satz = betragSum / stundenSum;
  }
  return { stunden: stundenSum, satz, betrag: betragSum };
}

function aggregateKzWithPeriodFallback(
  rowsUnknown: unknown,
  kz: string,
  periodJj: string | null
): { stunden: number; satz: number; betrag: number } {
  const picked = filterLohnartenRowsByKzAndPeriod(rowsUnknown, kz, periodJj);
  let agg = aggregateKzFromRows(picked);
  if (periodJj != null && !(agg.betrag > 0) && !(agg.stunden > 0)) {
    agg = aggregateKzFromRows(filterLohnartenRowsByKzAndPeriod(rowsUnknown, kz, null));
  }
  return agg;
}

/** Kontingente „Rest“ oft als „29,00“ — nicht mit parseInt(...\D...) zu 2900 verfälschen. */
function parseTageFromRaw(v: unknown): number {
  const n = parseEuroFloat(String(v ?? '').trim());
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

/** Zahlen aus KI-JSON: Strings mit deutschem Format, sonst Zahl. */
function numJsonDe(v: unknown, fallback: number): number {
  if (v == null || v === '') return fallback;
  if (typeof v === 'number') {
    return isNaN(v) ? fallback : v;
  }
  const n = parseEuroFloat(String(v));
  return isNaN(n) ? fallback : n;
}

function numJsonDeNaN(v: unknown): number {
  if (v == null || v === '') return NaN;
  if (typeof v === 'number') {
    return isNaN(v) ? NaN : v;
  }
  const s = String(v).trim();
  if (!s) return NaN;
  const n = parseEuroFloat(s);
  return Number.isFinite(n) ? n : NaN;
}

export function parseKzBlock(block: unknown): { stunden: number; satz: number; betrag: number } {
  const o = asRecordLoose(block);
  const stRaw =
    o.stunden_text ??
    o.anzahl_stunden ??
    o.stunden_anzahl ??
    o.std ??
    o['Std./Anz.'] ??
    o.stunden;
  const satzRaw =
    o.satz_text ??
    o.satz_pro_stunde ??
    o.stundensatz ??
    o.betr_je_einheit ??
    o['Betr./Einh.'] ??
    o.satz;
  const betragRaw =
    o.betrag_text ??
    o.gesamt_betrag_laut_zettel ??
    o.gesamt_betrag ??
    o.betrag ??
    o.gesamt ??
    o['Gesamt'];
  const st = numJsonDeNaN(stRaw);
  const satz = numJsonDeNaN(satzRaw);
  const betrag = numJsonDeNaN(betragRaw);
  return {
    stunden: Number.isFinite(st) ? st : NaN,
    satz: Number.isFinite(satz) ? satz : NaN,
    betrag: Number.isFinite(betrag) ? betrag : NaN,
  };
}

const LOHNART_STRING_ROW = {
  type: SchemaType.OBJECT,
  properties: {
    kennzahl: { type: SchemaType.STRING, description: 'Lohnart-Kennzahl z. B. 0401, 1205, 1215, 1685, 1600' },
    bezeichnung: { type: SchemaType.STRING, description: 'optional Zeilenbezeichnung' },
    stunden_text: {
      type: SchemaType.STRING,
      description: 'Spalte Std./Anz. exakt wie auf dem Zettel (z. B. "152,00")',
    },
    satz_text: {
      type: SchemaType.STRING,
      description: 'Spalte Betr./Einh. exakt (z. B. "23,25")',
    },
    betrag_text: {
      type: SchemaType.STRING,
      description:
        'Monatsbetrag aus der Betrag-/Monatsspalte (nicht „steuerfrei“, nicht „Jahreswert“, wenn eigene Betrag-Spalte existiert)',
    },
    mm_jj_text: {
      type: SchemaType.STRING,
      description: 'Spalte MM/JJ exakt wie gedruckt, z. B. "12/25" oder "01/26" (Pflicht sobald die Spalte auf dem Zettel existiert)',
    },
    anzahl_stunden: {
      type: SchemaType.STRING,
      description: 'Legacy-Feldname: wie stunden_text',
    },
    satz_pro_stunde: {
      type: SchemaType.STRING,
      description: 'Legacy-Feldname: wie satz_text',
    },
    gesamt_betrag: {
      type: SchemaType.STRING,
      description: 'Legacy-Feldname: wie betrag_text',
    },
  },
  required: ['kennzahl'],
} as Schema;

/** Gemini: Rohstrings aus der Abrechnung, keine Berechnungen im Modell. */
export const PAYSLIP_RAW_RESPONSE_SCHEMA = {
  type: SchemaType.OBJECT,
  properties: {
    monat: {
      type: SchemaType.STRING,
      description: 'Abrechnungsmonat wie auf dem Zettel, z. B. "Februar 2026"',
    },
    zeitraum: {
      type: SchemaType.OBJECT,
      properties: {
        monat_text: { type: SchemaType.STRING },
        monat_nr: { type: SchemaType.STRING },
        jahr: { type: SchemaType.STRING },
      },
    },
    lohnarten: {
      type: SchemaType.ARRAY,
      items: LOHNART_STRING_ROW,
      description:
        'Jede sichtbare Tabellenzeile mit Kennzahl als eigenes Objekt; bei mehreren MM/JJ-Blöcken keine Zeile auslassen (häufig 1205/1600)',
    },
    brutto_laut_zettel: { type: SchemaType.STRING },
    netto_text: { type: SchemaType.STRING, description: 'z. B. neben "Gesetzl. Netto (EBV)"' },
    gesetzliches_netto_text: { type: SchemaType.STRING, description: 'Synonym zu netto_text (EBV)' },
    netto_laut_zettel: { type: SchemaType.STRING },
    auszahlung_text: { type: SchemaType.STRING, description: 'z. B. "Überweisung Zahlbetrag"' },
    zahlbetrag_text: { type: SchemaType.STRING, description: 'Synonym: tatsächlicher Zahlbetrag aufs Konto' },
    auszahlung_laut_zettel: { type: SchemaType.STRING },
    nachverrechnung_text: { type: SchemaType.STRING, description: 'z. B. "Nachverrechnung aus Vorm."' },
    nachverrechnung: { type: SchemaType.STRING },
    vb_ueberweisung_text: { type: SchemaType.STRING, description: 'z. B. VB / 59U Überweisung' },
    urlaub_anspruch: {
      type: SchemaType.STRING,
      description: 'Tarifurlaub Anspruch Tage (Kontingente, oft Seite 2), z. B. "30" oder "30,00"',
    },
    urlaub_rest: {
      type: SchemaType.STRING,
      description: 'Spalte „Rest“ Tarifurlaub in Tagen (Kontingente), z. B. "29" oder "29,00"',
    },
    azv_anspruch: {
      type: SchemaType.STRING,
      description: 'TVzV/AZV Anspruch Tage, z. B. "5,00"',
    },
    azv_rest: {
      type: SchemaType.STRING,
      description: 'Spalte „Rest“ TVzV/Freistellung in Tagen',
    },
  },
  required: ['lohnarten'],
} as Schema;

/** @deprecated Nutze {@link PAYSLIP_RAW_RESPONSE_SCHEMA}. */
export const PAYROLL_RAW_EXTRACT_SCHEMA = PAYSLIP_RAW_RESPONSE_SCHEMA;

export const PROMPT = `
Du bist ein OCR-Scanner für Lohnabrechnungen (MyShiftplan AI, Schichtarbeiter, Europa).

REGEL 1: Du liest NUR ab, was du auf dem Dokument siehst.
REGEL 2: Du rechnest NICHTS (keine Summen, keine Umrechnungen, keine Prozente).
REGEL 3: Alle Zahlen gibst du EXAKT als Text zurück, wie gedruckt (inkl. Tausender-/Dezimalzeichen).
REGEL 4: Formate können z. B. "3.534,00" (DE/TR/AT), "3,534.00" (UK/US) oder "3 534,00" (FR) sein — trotzdem nur ablesen, nicht normalisieren.

MEHRSEITIG / PDF: Alle Seiten vollständig auswerten. Seite 2 hat oft „Zahlungen“ (Zahlbetrag, VB) und „Kontingente“ (Urlaub/TVzV). Nichts weglassen, weil es hinten steht.

Tabelle „variable Bezüge“ / Lohnarten (zeilenweise):
- Jede Zeile mit Kennzahl (0401, 1205, 1215, 1600, 1685, …) = ein Objekt in "lohnarten".
- NIEMALS Zeilen überspringen (häufig fehlen 1205 oder 1600 — schwerer Fehler).
- Gib pro Zeile "mm_jj_text" aus der Spalte MM/JJ an, sobald sie auf dem Zettel existiert (z. B. "12/25" für Vormonats-Zulagen, "01/26" für Abrechnungsmonat). So bleiben mehrere Zeitblöcke auf einer Seite trennbar.

Spaltenwahl:
- Überschrift oft: Lohnart | Kennz. | MM/JJ | Std./Anz. | Betr./Einh. | Betrag | Jahreswert | steuerfrei
- betrag_text = Wert aus der Monats-/Betragsspalte dieser Zeile — nicht „steuerfrei“, nicht „Jahreswert“, wenn eine eigene Betrag-Spalte existiert.

Wichtige Kennzahlen (Beispiele Deutschland / MGB-ähnlich):
0401 = Grundlohn / Monatslohn
1205 = Schichtzuschlag 12,5 % (Frühschicht)
1215 = Schichtzuschlag 20 % (Spät/Nacht)
1685 = Schichtzuschlag Feiertag
1600 = Schichtzuschlag Urlaub (falls vorhanden)
2100 = MA-Grundvergütung / Mehrarbeit
2115 = MA-Zuschlag 25 %
2129 = MA-Zuschlag 50 %
2132 = MA-Zuschlag 50 % Nacht
/552 = Nachverrechnung Vormonat (Betrag als Text)
/59U = VB Überweisung (Betrag als Text, falls vorhanden)
Mehrarbeit (2100/2115/2129/2132) steht oft mit MM/JJ des Vormonats auf dem Zettel — jede Zeile einzeln eintragen, Stunden nicht weglassen.

Für jede Lohnarten-Zeile mit Kennzahl: trage ein Objekt in "lohnarten" ein:
- kennzahl: z. B. "0401"
- mm_jj_text: aus Spalte MM/JJ (wenn vorhanden)
- stunden_text: exakt aus Spalte Std./Anz. (leer oder "0" wenn fehlt)
- satz_text: exakt aus Spalte Betr./Einh. (leer oder "0" wenn fehlt)
- betrag_text: exakt aus der Betrag-Monatsspalte (Pflicht, sonst "0")

Suche außerdem (nur ablesen):
- Text/Betrag zu "Gesetzl. Netto" / "Netto" / "EBV" → netto_text
- "Überweisung" / "Zahlbetrag" / Auszahlung aufs Konto → auszahlung_text
- Wenn BEIDE auf dem Zettel stehen: netto_text = EBV, auszahlung_text = tatsächlicher Überweisungsbetrag — nicht dieselbe Zahl für beides.
- "Nachverrechnung" / "aus Vorperiode" / ähnlich → nachverrechnung_text
- Kontingente (oft Seite 2): Tarifurlaub Anspruch/Rest (Spalte „Rest“), TVzV/Freistellung Anspruch/Rest → urlaub_anspruch, urlaub_rest, azv_anspruch, azv_rest (als Text, z. B. "29,00")
- Abrechnungsmonat oben → Feld "monat"

Ausgabe NUR gültiges JSON (keine Backticks, kein Markdown). Beispiel (Platzhalter — immer vom Zettel ablesen):
{
  "monat": "Januar 2026",
  "lohnarten": [
    { "kennzahl": "1205", "mm_jj_text": "12/25", "stunden_text": "40,00", "satz_text": "2,21", "betrag_text": "88,40" },
    { "kennzahl": "1215", "mm_jj_text": "12/25", "stunden_text": "32,00", "satz_text": "3,54", "betrag_text": "113,28" },
    { "kennzahl": "1600", "mm_jj_text": "12/25", "stunden_text": "32,00", "satz_text": "1,71", "betrag_text": "54,72" },
    { "kennzahl": "1685", "mm_jj_text": "12/25", "stunden_text": "8,00", "satz_text": "1,71", "betrag_text": "13,68" },
    { "kennzahl": "0401", "mm_jj_text": "01/26", "stunden_text": "152,00", "satz_text": "23,25", "betrag_text": "3.534,00" }
  ],
  "brutto_laut_zettel": "3.563,04",
  "netto_text": "2.685,59",
  "auszahlung_text": "2.862,95",
  "nachverrechnung_text": "217,36",
  "vb_ueberweisung_text": "40,00",
  "urlaub_anspruch": "30,00",
  "urlaub_rest": "29,00",
  "azv_anspruch": "5,00",
  "azv_rest": "5,00"
}
`;

export type PayslipKzBlock = { stunden: number; satz: number; betrag: number };

export type PayslipCalcFromRaw = {
  zeitraum?: { monat_text?: string; monat_nr?: string; jahr?: string };
  grundlohn: number;
  stunden: number;
  stundensatz: number;
  zulagen: {
    frueh: number;
    nacht: number;
    feiertag: number;
    urlaub: number;
    gesamt: number;
  };
  brutto: number;
  netto: number;
  auszahlung: number;
  nachverrechnung: number;
  urlaub_rest: number;
  azv_rest: number;
  /** Aggregierte Lohnartenzeilen (MM/JJ-gefiltert wo möglich), für Std.-Spalten und Setup-Extrakt. */
  kzParsed?: Partial<Record<'0401' | '1205' | '1215' | '1600' | '1685', PayslipKzBlock>>;
  rawData: Record<string, unknown>;
};

export const calculateFromRawData = (rawData: Record<string, unknown>): PayslipCalcFromRaw => {
  const rows = rawData.lohnarten;

  const monatTop = String(rawData.monat ?? '').trim();
  const zt = asRecordLoose(rawData.zeitraum);
  let monat_text = monatTop || String(zt.monat_text ?? '').trim();
  let monat_nr = String(zt.monat_nr ?? '').trim();
  let jahrStr = String(zt.jahr ?? '').trim();
  if (!jahrStr && monat_text) {
    const mj = monat_text.match(/\b(20\d{2})\b/);
    if (mj) jahrStr = mj[1];
  }
  if (!monat_nr && monat_text) {
    const mo = monat_text.toLowerCase();
    const deMo = [
      'januar',
      'februar',
      'm\u00e4rz',
      'april',
      'mai',
      'juni',
      'juli',
      'august',
      'september',
      'oktober',
      'november',
      'dezember',
    ];
    let idx = deMo.findIndex(function (name) {
      return mo.indexOf(name) >= 0;
    });
    if (idx < 0 && (mo.indexOf('maerz') >= 0 || mo.indexOf('mrz') >= 0)) {
      idx = 2;
    }
    if (idx >= 0) {
      monat_nr = String(idx + 1).padStart(2, '0');
    }
  }

  const monthNum = parseInt(monat_nr, 10) || 0;
  const yearNum = parseInt(String(jahrStr).replace(/\D/g, '').slice(0, 4), 10) || 0;
  const payJj =
    monthNum >= 1 && monthNum <= 12 && yearNum >= 2000 ? formatMmJjCompare(monthNum, yearNum) : null;
  const vm = monthNum >= 1 && monthNum <= 12 && yearNum >= 2000 ? vormonat(yearNum, monthNum) : null;
  const vmJj = vm ? formatMmJjCompare(vm.m, vm.y) : null;

  const b0401 = aggregateKzWithPeriodFallback(rows, '0401', payJj);
  const b1205 = aggregateKzWithPeriodFallback(rows, '1205', vmJj);
  const b1215 = aggregateKzWithPeriodFallback(rows, '1215', vmJj);
  const b1685 = aggregateKzWithPeriodFallback(rows, '1685', vmJj);
  const b1600 = aggregateKzWithPeriodFallback(rows, '1600', vmJj);

  const grundlohn = Number.isFinite(b0401.betrag) && b0401.betrag > 0 ? b0401.betrag : 0;
  const stunden = Number.isFinite(b0401.stunden) && b0401.stunden > 0 ? b0401.stunden : 0;
  let stundensatz = Number.isFinite(b0401.satz) && b0401.satz > 0 ? b0401.satz : 0;
  if ((!stundensatz || stundensatz <= 0) && grundlohn > 0 && stunden > 0) {
    stundensatz = grundlohn / stunden;
  }

  const zulagenFrueh = Number.isFinite(b1205.betrag) && b1205.betrag > 0 ? b1205.betrag : 0;
  const zulagenNacht = Number.isFinite(b1215.betrag) && b1215.betrag > 0 ? b1215.betrag : 0;
  const zulagenFeiertag = Number.isFinite(b1685.betrag) && b1685.betrag > 0 ? b1685.betrag : 0;
  const zulagenUrlaub = Number.isFinite(b1600.betrag) && b1600.betrag > 0 ? b1600.betrag : 0;

  let brutto = parseEuroFloat(String(rawData.brutto_laut_zettel ?? ''));
  const netto = parseEuroFloat(
    String(
      rawData.netto_text ??
        rawData.gesetzliches_netto_text ??
        rawData.netto_laut_zettel ??
        ''
    )
  );
  const auszahlung = parseEuroFloat(
    String(
      rawData.auszahlung_text ??
        rawData.zahlbetrag_text ??
        rawData.auszahlung_laut_zettel ??
        ''
    )
  );

  if (!(brutto > 0) && grundlohn > 0) {
    brutto = grundlohn + zulagenFrueh + zulagenNacht + zulagenFeiertag + zulagenUrlaub;
  }

  return {
    zeitraum: {
      monat_text: monat_text,
      monat_nr: monat_nr,
      jahr: jahrStr,
    },
    grundlohn,
    stunden,
    stundensatz,
    zulagen: {
      frueh: zulagenFrueh,
      nacht: zulagenNacht,
      feiertag: zulagenFeiertag,
      urlaub: zulagenUrlaub,
      gesamt: zulagenFrueh + zulagenNacht + zulagenFeiertag + zulagenUrlaub,
    },
    brutto,
    netto,
    auszahlung,
    nachverrechnung: parseEuroFloat(String(rawData.nachverrechnung_text ?? rawData.nachverrechnung ?? '')),
    urlaub_rest: parseTageFromRaw(rawData.urlaub_rest),
    azv_rest: parseTageFromRaw(rawData.azv_rest),
    kzParsed: {
      '0401': b0401,
      '1205': b1205,
      '1215': b1215,
      '1600': b1600,
      '1685': b1685,
    },
    rawData,
  };
};

/** Alias: Roh-JSON (nur Strings) → Zahlen ausschließlich in JavaScript. */
export const processRawData = calculateFromRawData;

function payslipRawJsonToPayslipSetupExtract(raw: Record<string, unknown>): PayslipSetupExtract {
  const calc = calculateFromRawData(raw);
  const kz = calc.kzParsed ?? {};
  const b1205 = kz['1205'] ?? { stunden: NaN, satz: NaN, betrag: NaN };
  const b1215 = kz['1215'] ?? { stunden: NaN, satz: NaN, betrag: NaN };
  const b1685 = kz['1685'] ?? { stunden: NaN, satz: NaN, betrag: NaN };
  const b1600 = kz['1600'] ?? { stunden: NaN, satz: NaN, betrag: NaN };

  const satz12 =
    Number.isFinite(b1205.satz) && b1205.satz > 0
      ? b1205.satz
      : b1205.stunden > 0 && b1205.betrag > 0
        ? b1205.betrag / b1205.stunden
        : 0;
  const satz20 =
    Number.isFinite(b1215.satz) && b1215.satz > 0
      ? b1215.satz
      : b1215.stunden > 0 && b1215.betrag > 0
        ? b1215.betrag / b1215.stunden
        : 0;
  const satzU =
    Number.isFinite(b1600.satz) && b1600.satz > 0
      ? b1600.satz
      : b1600.stunden > 0 && b1600.betrag > 0
        ? b1600.betrag / b1600.stunden
        : 0;
  const satzF =
    Number.isFinite(b1685.satz) && b1685.satz > 0
      ? b1685.satz
      : b1685.stunden > 0 && b1685.betrag > 0
        ? b1685.betrag / b1685.stunden
        : 0;

  const jahrParsed = parseInt(String(calc.zeitraum?.jahr ?? '').replace(/\D/g, ''), 10);

  return {
    monat: calc.zeitraum?.monat_text ?? '',
    jahr: Number.isFinite(jahrParsed) && jahrParsed > 0 ? jahrParsed : new Date().getFullYear(),
    grundlohn: calc.grundlohn,
    stunden: calc.stunden,
    stundensatz: calc.stundensatz,
    netto_betrag: calc.netto,
    nettoEntgelt: calc.netto,
    waehrung: 'EUR',
    auszahlung: calc.auszahlung,
    bruttoEntgelt: calc.brutto,
    zulagenGesamt: calc.zulagen.gesamt,
    nachverrechnungVormonat: calc.nachverrechnung,
    zuschl_12_5_betrag: Number.isFinite(b1205.betrag) ? b1205.betrag : calc.zulagen.frueh,
    zuschl_12_5_stunden: Number.isFinite(b1205.stunden) ? b1205.stunden : 0,
    zuschl_12_5_satz: satz12,
    zuschl_20_betrag: Number.isFinite(b1215.betrag) ? b1215.betrag : calc.zulagen.nacht,
    zuschl_20_stunden: Number.isFinite(b1215.stunden) ? b1215.stunden : 0,
    zuschl_20_satz: satz20,
    zuschl_feiertag_betrag: Number.isFinite(b1685.betrag) ? b1685.betrag : calc.zulagen.feiertag,
    zuschl_feiertag_stunden: Number.isFinite(b1685.stunden) ? b1685.stunden : 0,
    zuschl_feiertag_satz: satzF,
    zuschl_urlaub_betrag: Number.isFinite(b1600.betrag) ? b1600.betrag : calc.zulagen.urlaub,
    zuschl_urlaub_stunden: Number.isFinite(b1600.stunden) ? b1600.stunden : 0,
    zuschl_urlaub_satz: satzU,
  };
}

/** Robusteres Parsen von Gemini-JSON (Backticks, unquoted keys, trailing commas). */
export function parseResponse(text: string): unknown {
  if (text == null || !String(text).trim()) {
    throw new Error('JSON Parse Fehler: Leere KI-Antwort (kein Text zum Parsen).');
  }

  let cleaned = String(text)
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end >= start) {
    cleaned = cleaned.substring(start, end + 1);
  }

  if (!cleaned.trim()) {
    throw new Error('JSON Parse Fehler: Nach Bereinigung kein Inhalt (evtl. nur Fließtext, kein JSON-Objekt).');
  }

  cleaned = cleaned.replace(/([{,]\s*)([a-zA-Z_][a-zA-Z0-9_]*)\s*:/g, '$1"$2":');

  cleaned = cleaned.replace(/'/g, '"');

  cleaned = cleaned
    .replace(/,\s*}/g, '}')
    .replace(/,\s*]/g, ']');

  const opens = (cleaned.match(/{/g) ?? []).length;
  const closes = (cleaned.match(/}/g) ?? []).length;
  const looksTruncated = opens > closes || (opens >= 1 && closes === 0);

  try {
    return JSON.parse(cleaned);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.log('Parse Error, Text:', cleaned.substring(0, 200));
    const hint = looksTruncated ? ' JSON wirkt unvollständig (abgeschnitten oder MAX_TOKENS).' : '';
    throw new Error('JSON Parse Fehler: ' + msg + hint);
  }
}

/**
 * JSON aus Modelltext: Rohdaten (Kennzahlen-Strings) → Zahlen nur per {@link parseEuroFloat} / App-Logik.
 */
function parseGeminiResponse(text: string): PayslipSetupExtract {
  let result: Record<string, unknown>;
  try {
    result = parseResponse(text) as Record<string, unknown>;
  } catch (e: unknown) {
    const inner = e instanceof Error ? e.message : String(e);
    throw new Error('Kein JSON. Gemini: ' + text.substring(0, 100) + ' — ' + inner);
  }

  if (Array.isArray(result.lohnarten)) {
    return payslipRawJsonToPayslipSetupExtract(result);
  }

  const monat = String(result.monat ?? '');
  const jahrRaw = result.jahr;
  let jahr =
    typeof jahrRaw === 'number' && !isNaN(jahrRaw)
      ? jahrRaw
      : parseInt(String(jahrRaw ?? '').replace(/\D/g, ''), 10) || 0;
  if (!jahr) {
    const jf = numJsonDeNaN(jahrRaw);
    jahr = Number.isFinite(jf) ? Math.round(jf) : 2026;
  }

  const kz0401 = result.kz_0401 ?? result['kz_0401'];
  const kz1205 = result.kz_1205 ?? result['kz_1205'];
  const kz1215 = result.kz_1215 ?? result['kz_1215'];
  const hasRawKz = kz0401 != null && typeof kz0401 === 'object';

  if (hasRawKz) {
    const b0401 = parseKzBlock(kz0401);
    const b1205 = parseKzBlock(kz1205);
    const b1215 = parseKzBlock(kz1215);

    let stunden = Number.isFinite(b0401.stunden) ? b0401.stunden : 0;
    let stundensatz = Number.isFinite(b0401.satz) ? b0401.satz : 0;
    let grundlohn = Number.isFinite(b0401.betrag) ? b0401.betrag : 0;

    if (stunden > 0 && stundensatz > 0 && (!grundlohn || grundlohn <= 0)) {
      grundlohn = stunden * stundensatz;
    } else if (stunden > 0 && grundlohn > 0 && (!stundensatz || stundensatz <= 0)) {
      stundensatz = grundlohn / stunden;
    }

    const zuschl_12_5_betrag = Number.isFinite(b1205.betrag) ? b1205.betrag : 0;
    const zuschl_12_5_stunden = Number.isFinite(b1205.stunden) ? b1205.stunden : 0;
    const zuschl_20_betrag = Number.isFinite(b1215.betrag) ? b1215.betrag : 0;
    const zuschl_20_stunden = Number.isFinite(b1215.stunden) ? b1215.stunden : 0;

    const zuschl_12_5_satz =
      Number.isFinite(b1205.satz) && b1205.satz > 0
        ? b1205.satz
        : zuschl_12_5_stunden > 0 && zuschl_12_5_betrag > 0
          ? zuschl_12_5_betrag / zuschl_12_5_stunden
          : 0;
    const zuschl_20_satz =
      Number.isFinite(b1215.satz) && b1215.satz > 0
        ? b1215.satz
        : zuschl_20_stunden > 0 && zuschl_20_betrag > 0
          ? zuschl_20_betrag / zuschl_20_stunden
          : 0;

    return {
      monat,
      jahr,
      grundlohn,
      stunden,
      stundensatz,
      zuschl_12_5_satz,
      zuschl_20_satz,
      netto_betrag: 0,
      nettoEntgelt: 0,
      waehrung: 'EUR',
      auszahlung: 0,
      bruttoEntgelt: 0,
      zulagenGesamt: 0,
      nachverrechnungVormonat: 0,
      zuschl_12_5_betrag,
      zuschl_12_5_stunden,
      zuschl_20_betrag,
      zuschl_20_stunden,
      zuschl_feiertag_betrag: 0,
      zuschl_feiertag_stunden: 0,
      zuschl_urlaub_betrag: 0,
      zuschl_urlaub_stunden: 0,
    };
  }

  const grundlohn = numJsonDe(result.grundlohn, 0);
  const stunden = numJsonDe(result.stunden, 0);
  const nettoRaw = result.netto ?? result.netto_betrag;
  const netto_betrag = numJsonDe(nettoRaw, 0);
  const auszahlungVal = numJsonDe(result.auszahlung ?? nettoRaw, netto_betrag);
  const waehrung = String(result.waehrung ?? 'EUR');
  const stundensatzExplicit = numJsonDe(result.stundensatz, NaN);
  const stundensatz =
    !isNaN(stundensatzExplicit) && stundensatzExplicit > 0
      ? stundensatzExplicit
      : grundlohn > 0 && stunden > 0
        ? grundlohn / stunden
        : 0;

  return {
    monat,
    jahr,
    grundlohn,
    stunden,
    stundensatz,
    netto_betrag,
    nettoEntgelt: netto_betrag,
    waehrung,
    auszahlung: auszahlungVal,
    bruttoEntgelt: numJsonDe(result.brutto, 0),
    zulagenGesamt: numJsonDe(result.zulagen_gesamt, 0),
    nachverrechnungVormonat: numJsonDe(result.nachverrechnung, 0),
    zuschl_12_5_betrag: numJsonDe(result.zuschl_frueh, 0),
    zuschl_12_5_stunden: numJsonDe(
      result.zuschl_frueh_std ?? result.zuschl_frueh_stunden ?? result.frueh_zuschlag_std,
      0
    ),
    zuschl_20_betrag: numJsonDe(result.zuschl_spaet_nacht, 0),
    zuschl_20_stunden: numJsonDe(
      result.zuschl_spaet_nacht_std ?? result.zuschl_spaet_nacht_stunden ?? result.spaet_nacht_zuschlag_std,
      0
    ),
    zuschl_feiertag_betrag: numJsonDe(result.zuschl_feiertag, 0),
    zuschl_feiertag_stunden: numJsonDe(result.zuschl_feiertag_std ?? result.zuschl_feiertag_stunden, 0),
    zuschl_urlaub_betrag: numJsonDe(result.zuschl_urlaub, 0),
    zuschl_urlaub_stunden: numJsonDe(result.zuschl_urlaub_std ?? result.zuschl_urlaub_stunden, 0),
  };
}

/**
 * Eine Abrechnung (max. 2 Seiten/Bilder oder PDFs) analysieren.
 * Nutzt dieselbe Pipeline wie geminiMessages (Kompression, 429-Retry).
 */
export async function analyzeOnePayslip(
  mediaBlocks: GeminiUserContentBlock[],
  beschreibung: string
): Promise<PayslipSetupExtract> {
  const maxTwo = mediaBlocks.slice(0, 2);
  if (!maxTwo.length) {
    throw new Error('Keine Seiten für die Analyse übergeben.');
  }
  const prompt = 'Unterlage: ' + beschreibung + '\n\n' + PROMPT.trim();

  const data = await geminiMessages({
    max_tokens: 16384,
    responseSchema: PAYSLIP_RAW_RESPONSE_SCHEMA,
    messages: [
      {
        role: 'user',
        content: [...maxTwo, { type: 'text', text: prompt }],
      },
    ],
  });

  const raw = getGeminiSdkResponseText(data);
  if (!raw || raw.trim().length < 2) {
    const fr = getGeminiSdkFinishReason(data);
    throw new Error(
      'Die KI hat keine lesbaren Daten zurückgegeben.' +
        (fr ? ' (Finish: ' + fr + ')' : '')
    );
  }
  return parseGeminiResponse(stripJsonFence(raw));
}

/**
 * Scan-Pfad: alle übergebenen Seiten/PDFs mit dem früheren Lohnarten-Prompt auswerten.
 * Liefert das Roh-JSON (lohnarten, Urlaub, Zahlbetrag), damit Plan und Überstunden geprüft werden können.
 */
export async function analyzePayslipRawJson(
  mediaBlocks: GeminiUserContentBlock[]
): Promise<Record<string, unknown>> {
  if (!mediaBlocks.length) {
    throw new Error('Keine Seiten für die Analyse übergeben.');
  }
  const prompt =
    'Unterlage: Lohnabrechnung (alle Seiten).\n\n' +
    PROMPT.trim() +
    '\n\nZusätzlich: urlaub_anspruch, urlaub_rest, azv_anspruch, azv_rest als Text vom Kontingent.';

  const data = await geminiMessages({
    max_tokens: 16384,
    responseSchema: PAYSLIP_RAW_RESPONSE_SCHEMA,
    messages: [
      {
        role: 'user',
        content: [...mediaBlocks, { type: 'text', text: prompt }],
      },
    ],
  });

  const raw = getGeminiSdkResponseText(data);
  if (!raw || raw.trim().length < 2) {
    const fr = getGeminiSdkFinishReason(data);
    throw new Error(
      'Die KI hat keine lesbaren Daten zurückgegeben.' + (fr ? ' (Finish: ' + fr + ')' : '')
    );
  }
  return parseResponse(stripJsonFence(raw)) as Record<string, unknown>;
}

/**
 * Setup: zwei Abrechnungen nacheinander (älterer Monat zuerst, 3 s Pause, dann neuerer Monat).
 * Je Abrechnung max. 2 Medienblöcke.
 * onPhase(1) vor erster Analyse, onPhase(2) nach 3 s Pause vor zweiter Analyse.
 */
export async function analyzePayslips(
  abr1Seiten: GeminiUserContentBlock[],
  abr2Seiten: GeminiUserContentBlock[],
  onPhase?: (phase: 1 | 2) => void
): Promise<{ result1: PayslipSetupExtract; result2: PayslipSetupExtract }> {
  onPhase?.(1);
  const result1 = await analyzeOnePayslip(abr1Seiten, 'erste Abrechnung (älterer Monat)');
  await sleep(3000);
  onPhase?.(2);
  const result2 = await analyzeOnePayslip(abr2Seiten, 'zweite Abrechnung (neuerer Monat)');
  return { result1, result2 };
}

/**
 * @deprecated Nutze analyzePayslips + mergePayslipSetupExtracts.
 * Setup: max. 2 Medien (je erste Seite), zwei nacheinanderliegende API-Aufrufe mit je einem Dokument.
 */
export async function geminiSetupTwoSequentialMedia(
  olderBlock: GeminiUserContentBlock,
  newerBlock: GeminiUserContentBlock
): Promise<unknown> {
  const promptOlder =
    'Analysiere diese deutsche Entgeltabrechnung (älterer Monat von zwei aufeinanderfolgenden Monaten).\n\n' +
    'WICHTIG: Schichtzulagen werden einen Monat verzögert ausgezahlt ' +
    '(Vormonats-Schichten → aktuelle Abrechnung).\n\n' +
    'Extrahiere als JSON:\n' +
    SETUP_JSON_SCHEMA +
    'NUR JSON, kein Text davor oder danach!';

  const data1 = await geminiMessages({
    max_tokens: 4096,
    messages: [
      {
        role: 'user',
        content: [olderBlock, { type: 'text', text: promptOlder }],
      },
    ],
  });

  let text1 = stripJsonFence(extractTextFromGemini(data1));
  if (!text1) text1 = '{}';

  const promptNewer =
    'Vorherige Auswertung der älteren Abrechnung (JSON, ggf. unvollständig):\n' +
    text1 +
    '\n\nAnalysiere JETZT diese zweite Entgeltabrechnung (neuerer Monat). ' +
    'Nutze beide Unterlagen und liefere EIN finales JSON mit den besten Werten für alle Felder. ' +
    'WICHTIG: Schichtzulagen werden einen Monat verzögert ausgezahlt ' +
    '(Vormonats-Schichten → aktuelle Abrechnung).\n\n' +
    'Extrahiere als JSON:\n' +
    SETUP_JSON_SCHEMA +
    'NUR JSON, kein Text davor oder danach!';

  return await geminiMessages({
    max_tokens: 4096,
    messages: [
      {
        role: 'user',
        content: [newerBlock, { type: 'text', text: promptNewer }],
      },
    ],
  });
}
