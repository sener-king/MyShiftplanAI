import Constants from 'expo-constants';
import { Alert } from 'react-native';
import { API_BASE_URL } from './apiConfig';
import { assertHaikuReachable } from './haikuReachability';

type HaikuAnalyzeResult = {
  result?: Record<string, unknown>;
};
const HAIKU_TIMEOUT_MS = 90000;

export class HaikuQualityError extends Error {
  code: 'QUALITAET';

  constructor(message: string) {
    super(message);
    this.name = 'HaikuQualityError';
    this.code = 'QUALITAET';
  }
}

export type PayslipExtraction = {
  /** Abrechnungsmonat wie auf dem Lohnzettel (z. B. "Januar 2026"). */
  monat?: string;
  grundlohn?: number;
  stunden?: number;
  stunden_gesamt?: number;
  stundensatz?: number;
  zulagen_12_5?: number;
  zulagen_20?: number;
  zulagen_urlaub?: number;
  zulagen_feiertag?: number;
  brutto?: number;
  netto?: number;
  auszahlung?: number;
};

export type HaikuPayslipMeta = {
  requestId?: string;
  processingTimeMs?: number;
  tokensUsed?: number;
};

export type HaikuPayslipResponse = {
  extraction: PayslipExtraction;
  meta: HaikuPayslipMeta;
};

function getHaikuApiBaseUrl(): string {
  const raw = String(Constants.expoConfig?.extra?.haikuApiBaseUrl ?? '').trim();
  if (raw) return raw.replace(/\/+$/, '');
  return API_BASE_URL.replace(/\/+$/, '');
}

function parseMoneyLike(input: unknown): number | undefined {
  if (typeof input === 'number' && Number.isFinite(input)) return input;
  if (input == null) return undefined;
  const s = String(input).trim();
  if (!s) return undefined;
  const normalized = s
    .replace(/[^\d,.-]/g, '')
    .replace(/\.(?=\d{3}(?:\D|$))/g, '')
    .replace(',', '.');
  const n = Number.parseFloat(normalized);
  return Number.isFinite(n) ? n : undefined;
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

export async function analyzePayslipWithHaiku(
  imageBase64: string,
  mime: 'image/jpeg' | 'image/png' | 'application/pdf'
): Promise<HaikuPayslipResponse> {
  const baseUrl = getHaikuApiBaseUrl();
  if (!baseUrl) {
    throw new Error('API-Basis-URL fehlt (EXPO_PUBLIC_API_BASE_URL / apiBaseUrl).');
  }
  await assertHaikuReachable(baseUrl);
  const controller = new AbortController();
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

  const responsePromise = fetch(baseUrl + '/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: imageBase64,
        type: 'payslip',
        mime_type: mime,
      }),
      signal: controller.signal,
    });

  const timeoutPromise = new Promise<Response>((_, reject) => {
    timeoutHandle = setTimeout(function () {
      controller.abort();
      reject(
        new Error(
          'Lohn-Analyse-API Timeout nach 90s. Prüfe API-URL, WLAN/FW und /health auf dem Server.'
        )
      );
    }, HAIKU_TIMEOUT_MS);
  });

  let response: Response;
  try {
    response = await Promise.race([responsePromise, timeoutPromise]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.toLowerCase().includes('timeout')) {
      throw new Error(msg);
    }
    throw new Error('Lohn-Analyse-API nicht erreichbar (' + baseUrl + '): ' + msg);
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }

  const payload = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    const msg = String(payload.error ?? 'API Fehler');
    throw new Error(msg);
  }

  const data = asObj((payload as HaikuAnalyzeResult).result);
  if (data.fehler === 'QUALITAET') {
    const msg =
      typeof data.nachricht === 'string' && data.nachricht.trim()
        ? data.nachricht
        : 'Bildqualität zu niedrig. Bitte klarer fotografieren.';
    Alert.alert('Hinweis', msg);
    throw new HaikuQualityError(msg);
  }
  const meta: HaikuPayslipMeta = {
    requestId: typeof payload.request_id === 'string' ? payload.request_id : undefined,
    processingTimeMs:
      typeof payload.processing_time_ms === 'number' ? payload.processing_time_ms : undefined,
    tokensUsed: typeof payload.tokens_used === 'number' ? payload.tokens_used : undefined,
  };

  const stundenVal = parseMoneyLike(
    data.stunden_gesamt ??
      data.stunden ??
      data.arbeitsstunden ??
      data.geleistete_stunden ??
      data.stunden_kennzahl_0401
  );
  const grundlohnVal = parseMoneyLike(data.grundlohn ?? data.grundgehalt ?? data.monatsentgelt);
  let stundensatzVal = parseMoneyLike(
    data.stundensatz ?? data.stundenlohn ?? data.entgelt_pro_stunde ?? data.stundensatz_aktuell
  );
  if (!(stundensatzVal != null && stundensatzVal > 0) && grundlohnVal != null && grundlohnVal > 0 && stundenVal != null && stundenVal > 0) {
    stundensatzVal = grundlohnVal / stundenVal;
  }
  const nettoVal = parseMoneyLike(data.nettolohn ?? data.netto ?? data.nettoentgelt);
  const auszahlungVal = parseMoneyLike(
    data.auszahlungsbetrag ??
      data.zahlbetrag ??
      data.ueberweisungsbetrag ??
      data.auszahlung ??
      data.auszahlung_laut_zettel
  );
  const auszahlung =
    auszahlungVal != null && auszahlungVal > 0
      ? auszahlungVal
      : nettoVal != null && nettoVal > 0
        ? nettoVal
        : undefined;
  return {
    extraction: {
      monat: typeof data.monat === 'string' && data.monat.trim() ? data.monat.trim() : undefined,
      grundlohn: grundlohnVal,
      stunden: stundenVal,
      stunden_gesamt: stundenVal,
      stundensatz: stundensatzVal,
      zulagen_12_5: parseMoneyLike(
        data.zulagen_12_5 ?? data.zuschlag_12_5 ?? data.zuschl_12_5 ?? data.kz_1205
      ),
      zulagen_20: parseMoneyLike(data.zulagen_20 ?? data.zuschlag_20 ?? data.zuschl_20 ?? data.kz_1215),
      zulagen_urlaub: parseMoneyLike(
        data.zulagen_urlaub ?? data.urlaubsentgelt ?? data.urlaubsgeld ?? data.kz_1600
      ),
      zulagen_feiertag: parseMoneyLike(
        data.zulagen_feiertag ?? data.feiertagszuschlag ?? data.kz_1685
      ),
      brutto: parseMoneyLike(data.bruttolohn ?? data.brutto ?? data.bruttoentgelt),
      netto: nettoVal,
      auszahlung,
    },
    meta,
  };
}
