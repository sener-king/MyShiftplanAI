/**
 * Lohnstreifen-Pipeline (bewusst einfach gedacht):
 * 1) Anweisung + JSON-Schema → lib/salaryGemini.ts (PROMPT, PAYSLIP_RAW_RESPONSE_SCHEMA)
 * 2) KI analysiert Bild/PDF und liefert nur abgelesene Texte / Rohstrings
 * 3) Dieses Modul: API-Aufruf, JSON parsen, Zahlen für die App (Vergleich, Speicher)
 *
 * Mehr Code hier = Robustheit (429, abgeschnittene Antworten, altes JSON-Format), keine zweite „Intelligenz“.
 */
import { GoogleGenerativeAI, type ModelParams } from '@google/generative-ai';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  SALARY_KALIB_FAKTOR_MAX,
  SALARY_KALIB_FAKTOR_MIN,
  STORAGE_CONFIG,
  type SalaryConfigStored,
  zuschlagRateProStunde,
} from '../lib/salaryCore';
import {
  getGeminiSdkFinishReason,
  getGeminiSdkResponseText,
  parseResponse,
  stripJsonFence,
  PROMPT,
  PAYSLIP_RAW_RESPONSE_SCHEMA,
  calculateFromRawData,
  processRawData,
  type SetupAiJson,
} from '../lib/salaryGemini';
import { parseEuroFloat } from '../lib/salaryUtils';
import { getGeminiApiKey } from '../lib/geminiKey';

function parseTageKontingent(v: unknown): number {
  const n = parseEuroFloat(String(v ?? '').trim());
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export { processRawData, calculateFromRawData };

export const GEMINI_CONFIG: Pick<ModelParams, 'model' | 'systemInstruction' | 'generationConfig'> = {
  model: 'gemini-2.5-flash',
  generationConfig: {
    temperature: 0.1,
    responseMimeType: 'application/json',
  },
  systemInstruction: PROMPT,
};

const USER_TASK =
  'Die angehängten Seiten sind Lohnabrechnungen. Extrahiere nur Rohstrings gemäß Systemanweisung — keine Berechnungen.';

export type PayrollParsed = {
  monat: string;
  jahr: number;
  grundlohn: number;
  stunden: number;
  stundensatz: number;
  brutto_gesamt: number;
  /**
   * Zahlbetrag / Überweisung aufs Konto (nicht „gesetzl. Netto“ / EBV).
   * Historischer Feldname — siehe {@link gesetzliches_netto}.
   */
  netto_auszahlung: number;
  /** Gesetzl. Netto / EBV, falls auf dem Streifen separat ausgewiesen. */
  gesetzliches_netto?: number;
  vb_ueberweisung?: number;
  nachverrechnung_vormonat?: number;
  zuschlaege: {
    frueh_125: number;
    frueh_125_std?: number;
    spaet_nacht_20: number;
    spaet_nacht_20_std?: number;
    feiertag: number;
    feiertag_std?: number;
    urlaub: number;
    urlaub_std?: number;
    gesamt: number;
  };
  abzuege: {
    lohnsteuer: number;
    kv: number;
    rv: number;
    av: number;
    pv: number;
    summe: number;
  };
  kontingente: {
    urlaub_anspruch: number;
    urlaub_rest: number;
    azv_anspruch: number;
    azv_rest: number;
  };
};

function num(v: unknown, fallback: number): number {
  if (v == null) return fallback;
  if (typeof v === 'number') {
    return !isFinite(v) || isNaN(v) ? fallback : v;
  }
  return parseEuroFloat(String(v)) || fallback;
}

function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
}

function zuschlaegeFromLabelArray(items: unknown[]): PayrollParsed['zuschlaege'] {
  let frueh_125 = 0;
  let frueh_125_std = 0;
  let spaet_nacht_20 = 0;
  let spaet_nacht_20_std = 0;
  let feiertag = 0;
  let feiertag_std = 0;
  let urlaub = 0;
  let urlaub_std = 0;
  for (let i = 0; i < items.length; i++) {
    const rec = asRecord(items[i]);
    const label = String(rec.label ?? '').toLowerCase();
    const betrag = num(rec.betrag, 0);
    const std = num(rec.stunden ?? rec.std ?? rec.std_anzahl ?? rec.stunden_anzahl, 0);
    if (!label && betrag === 0) continue;
    if (label.includes('feiertag')) {
      feiertag += betrag;
      feiertag_std += std;
      continue;
    }
    if (
      (label.includes('urlaub') || label.includes('urlaubs')) &&
      !label.includes('rest') &&
      !label.includes('tarif')
    ) {
      urlaub += betrag;
      urlaub_std += std;
      continue;
    }
    if (
      label.includes('nacht') ||
      label.includes('20%') ||
      label.includes('20 %') ||
      label.includes('(20%)')
    ) {
      spaet_nacht_20 += betrag;
      spaet_nacht_20_std += std;
      continue;
    }
    if (
      label.includes('mittag') ||
      label.includes('12,5') ||
      label.includes('12.5') ||
      label.includes('12,5%') ||
      label.includes('(12,5%)') ||
      label.includes('früh') ||
      label.includes('frueh')
    ) {
      frueh_125 += betrag;
      frueh_125_std += std;
      continue;
    }
    if (label.includes('25%') || label.includes('25 %')) {
      frueh_125 += betrag;
      frueh_125_std += std;
      continue;
    }
  }
  const gesamt = frueh_125 + spaet_nacht_20 + feiertag + urlaub;
  return {
    frueh_125,
    frueh_125_std,
    spaet_nacht_20,
    spaet_nacht_20_std,
    feiertag,
    feiertag_std,
    urlaub,
    urlaub_std,
    gesamt,
  };
}

/** Fallback: altes Gemini-JSON ohne Kennzahlen-Tabelle. */
export function mapGeminiPayrollToPayrollParsed(raw: Record<string, unknown>): PayrollParsed {
  if (Array.isArray(raw.lohnarten)) {
    return mapPayslipRawJsonToPayrollParsed(raw);
  }
  const z = Array.isArray(raw.zuschlaege)
    ? zuschlaegeFromLabelArray(raw.zuschlaege as unknown[])
    : (function () {
        const o = asRecord(raw.zuschlaege);
        const fr = num(o.fruehschicht ?? o.schicht_125 ?? o.frueh_125, 0);
        const frStd = num(o.frueh_125_std ?? o.fruehschicht_std, 0);
        const spaet =
          num(o.spaet_nacht, 0) +
          num(o['spät_nacht'], 0) +
          num(o.mittagschicht_25, 0) +
          num(o.schicht_20 ?? o.spaet_nacht_20, 0);
        const spaetStd = num(o.spaet_nacht_20_std ?? o.schicht_20_std, 0);
        const u = num(o.urlaub, 0);
        const uStd = num(o.urlaub_std, 0);
        const f = num(o.feiertag, 0);
        const fStd = num(o.feiertag_std, 0);
        const g = fr + spaet + u + f;
        return {
          frueh_125: fr,
          frueh_125_std: frStd,
          spaet_nacht_20: spaet,
          spaet_nacht_20_std: spaetStd,
          feiertag: f,
          feiertag_std: fStd,
          urlaub: u,
          urlaub_std: uStd,
          gesamt: g,
        };
      })();

  const u = asRecord(raw.urlaub);
  const k = asRecord(raw.kontingente);
  const a = asRecord(raw.azv);

  return {
    monat: String(raw.monat ?? ''),
    jahr: num(raw.jahr, new Date().getFullYear()),
    grundlohn: num(raw.grundlohn, 0),
    stunden: num(raw.stunden, 0),
    stundensatz: num(raw.stundensatz, 0),
    brutto_gesamt: num(raw.brutto_gesamt, 0),
    netto_auszahlung: num(raw.netto_auszahlung, 0),
    gesetzliches_netto: (function () {
      if (raw.gesetzliches_netto == null || raw.gesetzliches_netto === '') return undefined;
      const x = parseEuroFloat(String(raw.gesetzliches_netto));
      return x > 0 ? x : undefined;
    })(),
    nachverrechnung_vormonat: num(raw.nachverrechnung_vormonat, 0),
    vb_ueberweisung: (function () {
      const vb = num(raw.vb_ueberweisung, NaN);
      if (!isNaN(vb) && vb > 0 && vb < 120) return vb;
      return undefined;
    })(),
    zuschlaege: z,
    abzuege: {
      lohnsteuer: num(asRecord(raw.abzuege).lohnsteuer, 0),
      kv: num(asRecord(raw.abzuege).kv, 0),
      rv: num(asRecord(raw.abzuege).rv, 0),
      av: num(asRecord(raw.abzuege).av, 0),
      pv: num(asRecord(raw.abzuege).pv, 0),
      summe: num(asRecord(raw.abzuege).summe, 0),
    },
    kontingente: {
      urlaub_anspruch: num(raw.urlaub_anspruch ?? u.anspruch ?? k.urlaub_anspruch, 0),
      urlaub_rest: num(raw.urlaub_rest ?? u.rest ?? k.urlaub_rest, 0),
      azv_anspruch: num(raw.azv_anspruch ?? a.anspruch ?? k.azv_anspruch, 0),
      azv_rest: num(raw.azv_rest ?? a.rest ?? k.azv_rest, 0),
    },
  };
}

/** Roh-JSON (Kennzahlen als Text) → {@link PayrollParsed} (alle Zahlen per JS). */
export function mapPayslipRawJsonToPayrollParsed(raw: Record<string, unknown>): PayrollParsed {
  const c = calculateFromRawData(raw);
  const stdFromKzParsed = function (key: '1205' | '1215' | '1685' | '1600'): number {
    const st = c.kzParsed?.[key]?.stunden;
    return Number.isFinite(st) && st !== undefined && st >= 0 ? st : 0;
  };

  const vbRaw = parseEuroFloat(String(raw.vb_ueberweisung_text ?? ''));
  const vb_ueberweisung = vbRaw > 0 && vbRaw < 120 ? vbRaw : undefined;

  const jahrParsed = parseInt(String(c.zeitraum?.jahr ?? '').replace(/\D/g, ''), 10);

  return {
    monat: c.zeitraum?.monat_text ?? String(raw.monat ?? ''),
    jahr: Number.isFinite(jahrParsed) && jahrParsed > 0 ? jahrParsed : new Date().getFullYear(),
    grundlohn: c.grundlohn,
    stunden: c.stunden,
    stundensatz: c.stundensatz,
    brutto_gesamt: c.brutto,
    gesetzliches_netto: c.netto > 0 ? c.netto : undefined,
    netto_auszahlung: c.auszahlung > 0 ? c.auszahlung : c.netto > 0 ? c.netto : 0,
    vb_ueberweisung,
    nachverrechnung_vormonat: c.nachverrechnung,
    zuschlaege: {
      frueh_125: c.zulagen.frueh,
      frueh_125_std: stdFromKzParsed('1205'),
      spaet_nacht_20: c.zulagen.nacht,
      spaet_nacht_20_std: stdFromKzParsed('1215'),
      feiertag: c.zulagen.feiertag,
      feiertag_std: stdFromKzParsed('1685'),
      urlaub: c.zulagen.urlaub,
      urlaub_std: stdFromKzParsed('1600'),
      gesamt: c.zulagen.gesamt,
    },
    abzuege: {
      lohnsteuer: 0,
      kv: 0,
      rv: 0,
      av: 0,
      pv: 0,
      summe: 0,
    },
    kontingente: {
      urlaub_anspruch: parseTageKontingent(raw.urlaub_anspruch),
      urlaub_rest: c.urlaub_rest,
      azv_anspruch: parseTageKontingent(raw.azv_anspruch),
      azv_rest: c.azv_rest,
    },
  };
}

export function payrollToSetupAiJson(p: PayrollParsed): SetupAiJson {
  const vb = num(p.vb_ueberweisung, NaN);
  const st = num(p.stunden, 0);
  const z = p.zuschlaege;
  return {
    stundensatz: num(p.stundensatz, 0),
    monatsstunden: st > 0 ? st : 152,
    ...(st > 0 ? { zettel_std_0401: st } : {}),
    zuschl_12_5_satz: zuschlagRateProStunde(num(z?.frueh_125, 0), num(z?.frueh_125_std, 0), st),
    zuschl_20_satz: zuschlagRateProStunde(num(z?.spaet_nacht_20, 0), num(z?.spaet_nacht_20_std, 0), st),
    zuschl_urlaub_satz: zuschlagRateProStunde(num(z?.urlaub, 0), num(z?.urlaub_std, 0), st),
    zuschl_feiertag_satz: zuschlagRateProStunde(num(z?.feiertag, 0), num(z?.feiertag_std, 0), st),
    vb_ueberweisung: !isNaN(vb) && vb > 0 ? vb : 0,
  };
}

export function mergePayrollSetupJson(older: PayrollParsed, newer: PayrollParsed): SetupAiJson {
  const oj = payrollToSetupAiJson(older);
  const nj = payrollToSetupAiJson(newer);
  const pick = function (a: number, b: number): number {
    if (!isNaN(a) && a !== 0) return a;
    if (!isNaN(b)) return b;
    return 0;
  };
  return {
    stundensatz: pick(num(nj.stundensatz, NaN), num(oj.stundensatz, NaN)),
    monatsstunden: pick(num(nj.monatsstunden, NaN), num(oj.monatsstunden, NaN)) || 152,
    zettel_std_0401: (function () {
      const z = pick(num(nj.zettel_std_0401, NaN), num(oj.zettel_std_0401, NaN));
      return !isNaN(z) && z > 0 ? z : undefined;
    })(),
    zuschl_12_5_satz: pick(num(nj.zuschl_12_5_satz, NaN), num(oj.zuschl_12_5_satz, NaN)),
    zuschl_20_satz: pick(num(nj.zuschl_20_satz, NaN), num(oj.zuschl_20_satz, NaN)),
    zuschl_urlaub_satz: pick(num(nj.zuschl_urlaub_satz, NaN), num(oj.zuschl_urlaub_satz, NaN)),
    zuschl_feiertag_satz: pick(num(nj.zuschl_feiertag_satz, NaN), num(oj.zuschl_feiertag_satz, NaN)),
    vb_ueberweisung: pick(num(nj.vb_ueberweisung, NaN), num(oj.vb_ueberweisung, NaN)),
  };
}

const MAX_429_RETRIES = 4;

function mimeForInline(mime: string): string {
  if (mime === 'application/pdf') return 'application/pdf';
  if (mime.indexOf('png') >= 0) return 'image/png';
  return 'image/jpeg';
}

export class GeminiPayrollParser {
  private model: ReturnType<InstanceType<typeof GoogleGenerativeAI>['getGenerativeModel']> | null = null;

  private async getModel() {
    const key = await getGeminiApiKey();
    if (!key) {
      throw new Error('GEMINI_API_KEY fehlt!');
    }
    if (!this.model) {
      const genAI = new GoogleGenerativeAI(key);
      this.model = genAI.getGenerativeModel({
        model: GEMINI_CONFIG.model,
        systemInstruction: GEMINI_CONFIG.systemInstruction,
        generationConfig: {
          ...GEMINI_CONFIG.generationConfig,
          responseSchema: PAYSLIP_RAW_RESPONSE_SCHEMA,
          maxOutputTokens: 16384,
        },
      });
    }
    return this.model;
  }

  async pickFromGallery(): Promise<string> {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      throw new Error('Galerie-Zugriff verweigert');
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      base64: true,
      quality: 0.8,
    });

    if (result.canceled || !result.assets[0]?.base64) {
      throw new Error(result.canceled ? 'Abgebrochen' : 'Keine Bilddaten');
    }

    return result.assets[0].base64;
  }

  async takePhoto(): Promise<string> {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      throw new Error('Kamera-Zugriff verweigert');
    }

    const result = await ImagePicker.launchCameraAsync({
      base64: true,
      quality: 0.8,
    });

    if (result.canceled || !result.assets[0]?.base64) {
      throw new Error(result.canceled ? 'Abgebrochen' : 'Keine Bilddaten');
    }

    return result.assets[0].base64;
  }

  async analyze(images: string[]): Promise<PayrollParsed> {
    const parts = images.slice(0, 4).map(function (base64) {
      return { base64, mime: 'image/jpeg' as const };
    });
    return this.analyzeSeiten(parts);
  }

  async analyzeSeiten(
    seiten: { base64: string; mime: 'image/jpeg' | 'image/png' | 'application/pdf' | string }[],
    attempt = 0
  ): Promise<PayrollParsed> {
    if (!(await getGeminiApiKey())) {
      throw new Error('GEMINI_API_KEY fehlt!');
    }

    const maxSeiten = seiten.slice(0, 4);
    const model = await this.getModel();

    const parts: ({ text: string } | { inlineData: { data: string; mimeType: string } })[] = [
      { text: USER_TASK },
      ...maxSeiten.map(function (s) {
        return {
          inlineData: {
            data: s.base64,
            mimeType: mimeForInline(s.mime),
          },
        };
      }),
    ];

    try {
      const result = await model.generateContent(parts);
      const response = result.response as unknown;
      const text = getGeminiSdkResponseText(response).trim();
      const finish = getGeminiSdkFinishReason(response);
      if (!text) {
        throw new Error(
          'Leere KI-Antwort (kein JSON).' +
            (finish === 'MAX_TOKENS'
              ? ' Ausgabe abgeschnitten — bitte weniger Seiten pro Analyse oder erneut versuchen.'
              : finish
                ? ' Finish: ' + finish + '.'
                : '')
        );
      }

      let raw: Record<string, unknown>;
      const trimmed = stripJsonFence(text);
      try {
        raw = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        try {
          raw = parseResponse(text) as Record<string, unknown>;
        } catch (parseErr) {
          if (finish === 'MAX_TOKENS') {
            throw new Error(
              'Die KI-Antwort wurde abgeschnitten (JSON unvollständig). ' +
                'Bitte höchstens 1–2 Seiten pro Analyse oder erneut mit klarerem Foto versuchen.'
            );
          }
          throw parseErr;
        }
      }
      if (Array.isArray(raw.lohnarten)) {
        return mapPayslipRawJsonToPayrollParsed(raw);
      }
      return mapGeminiPayrollToPayrollParsed(raw);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      if ((msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Quota')) && attempt < MAX_429_RETRIES) {
        await new Promise(function (r) {
          setTimeout(r, 3000);
        });
        return this.analyzeSeiten(seiten, attempt + 1);
      }
      throw error;
    }
  }

  validatePayroll(data: PayrollParsed): {
    valid: boolean;
    errors: string[];
    warnings: string[];
  } {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!data.grundlohn || data.grundlohn === 0) {
      errors.push('Grundlohn nicht erkannt!');
    }

    const summeAbzuege = num(data.abzuege?.summe, 0);
    const brutto = num(data.brutto_gesamt, 0);
    const netto = num(data.netto_auszahlung, 0);
    const berechnetNetto = brutto - summeAbzuege;
    const nettoAbweichung = Math.abs(berechnetNetto - netto);
    if (brutto > 0 && summeAbzuege > 0 && nettoAbweichung > 5) {
      warnings.push(
        'Netto-Check: Berechnet ' + berechnetNetto.toFixed(2) + '€ ≠ Abrechnung ' + netto + '€'
      );
    }

    if (data.stunden > 0 && data.stundensatz > 0) {
      const berechnetGrundlohn = data.stunden * data.stundensatz;
      const g = data.grundlohn;
      if (g > 0) {
        const diff = Math.abs(berechnetGrundlohn - g) / g;
        if (diff > 0.1) {
          warnings.push('Grundlohn-Check: ' + berechnetGrundlohn.toFixed(2) + '€ ≠ ' + g + '€');
        }
      }
    }

    if (!data.netto_auszahlung) {
      errors.push('Auszahlung nicht erkannt!');
    }

    const st = num(data.stunden, 0);
    const z = data.zuschlaege;
    if (st > 0) {
      if (num(z?.frueh_125, 0) > 50 && num(z?.frueh_125_std, 0) <= 0) {
        warnings.push(
          'Zuschlag 12,5 %: Keine Std./Anz. erkannt — es werden Monatsstunden (' +
            st +
            ' h) als Näherung für €/h genutzt. Prüfe ggf. „Std. 12,5 %“ im Formular.'
        );
      }
      if (num(z?.spaet_nacht_20, 0) > 50 && num(z?.spaet_nacht_20_std, 0) <= 0) {
        warnings.push(
          'Zuschlag 20 %: Keine Std./Anz. erkannt — Näherung mit Monatsstunden (' + st + ' h).'
        );
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
    };
  }

  async saveToStorage(data: PayrollParsed, monatLabel?: string): Promise<void> {
    const monat = monatLabel ?? data.monat;
    const key = '@salary_' + monat.replace(/\s+/g, '_').toLowerCase();
    await AsyncStorage.setItem(key, JSON.stringify(data));

    const existingRaw = await AsyncStorage.getItem(STORAGE_CONFIG);
    let existing: Partial<SalaryConfigStored> = {};
    if (existingRaw) {
      try {
        existing = JSON.parse(existingRaw) as Partial<SalaryConfigStored>;
      } catch {
        existing = {};
      }
    }

    const fromPayroll = payrollToSetupAiJson(data);
    const z0401 = num(fromPayroll.zettel_std_0401, num(fromPayroll.monatsstunden, 0));

    const bruttoSlip = num(data.brutto_gesamt, 0);
    const zahlSlip = num(data.netto_auszahlung, 0);
    let auszahlung_brutto_faktor: number | undefined;
    if (bruttoSlip > 0 && zahlSlip > 0) {
      const fRaw = zahlSlip / bruttoSlip;
      if (fRaw >= SALARY_KALIB_FAKTOR_MIN && fRaw <= SALARY_KALIB_FAKTOR_MAX) {
        auszahlung_brutto_faktor = fRaw;
      }
    }
    if (auszahlung_brutto_faktor === undefined && typeof existing.auszahlung_brutto_faktor === 'number') {
      auszahlung_brutto_faktor = existing.auszahlung_brutto_faktor;
    }

    const cfg: SalaryConfigStored = {
      stundensatz: num(fromPayroll.stundensatz, num(existing.stundensatz, 0)),
      monatsstunden: num(fromPayroll.monatsstunden, num(existing.monatsstunden, 152)),
      zuschl_12_5: num(fromPayroll.zuschl_12_5_satz, num(existing.zuschl_12_5, 0)),
      zuschl_20: num(fromPayroll.zuschl_20_satz, num(existing.zuschl_20, 0)),
      zuschl_urlaub: num(fromPayroll.zuschl_urlaub_satz, num(existing.zuschl_urlaub, 0)),
      zuschl_feiertag: num(fromPayroll.zuschl_feiertag_satz, num(existing.zuschl_feiertag, 0)),
      vb_ueberweisung: num(fromPayroll.vb_ueberweisung, num(existing.vb_ueberweisung, 0)),
      setupDone: true,
      setupDatum:
        typeof existing.setupDatum === 'string' && existing.setupDatum
          ? existing.setupDatum
          : new Date().toISOString().slice(0, 10),
      ...(z0401 > 0 ? { zettel_std_0401: z0401 } : {}),
      ...(auszahlung_brutto_faktor !== undefined ? { auszahlung_brutto_faktor } : {}),
    };

    await AsyncStorage.setItem(
      STORAGE_CONFIG,
      JSON.stringify({
        ...cfg,
        letzteAnalyse: new Date().toISOString(),
      })
    );
  }
}
