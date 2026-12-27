import { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  Image,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getGeminiApiKey } from '../../lib/geminiKey';

import {
  STORAGE_PAYSLIPS,
  type PayslipLohnartRow,
  type PayslipScanPayload,
  type PayslipStored,
  fmtEuroDe,
  parsePayslipMonthYear,
  tarifurlaubGenommen,
} from '../../lib/payslips';
import { parseEuroFloat } from '../../lib/salaryUtils';
import {
  analyzePayslipRawJson,
  type GeminiUserContentBlock,
} from '../../lib/salaryGemini';
import {
  auditPayslipAgainstPlan,
  hoursKennzahl0401FromLohnarten,
  sumMehrarbeitHoursFromLohnarten,
  type PayslipPlanAudit,
} from '../../lib/payrollAudit';
import { loadOvertimeMap } from '../../lib/overtimeStorage';
import { parseShiftPlanRaw, STORAGE_SHIFT_PLAN } from '../../lib/shiftPlanStorage';

const GEMINI_URL =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=';

function parseGeminiJsonObject(text: string): Record<string, unknown> {
  const clean = text.replace(/```json|```/gi, '').trim();
  try {
    return JSON.parse(clean) as Record<string, unknown>;
  } catch {
    const i = clean.indexOf('{');
    const j = clean.lastIndexOf('}');
    if (i >= 0 && j > i) {
      try {
        return JSON.parse(clean.slice(i, j + 1)) as Record<string, unknown>;
      } catch {
        throw new Error('JSON');
      }
    }
    throw new Error('JSON');
  }
}

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' && isFinite(v)) return v;
  const s = String(v).trim();
  if (s === '' || s.toLowerCase() === 'null') return null;
  const n = parseEuroFloat(s);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length ? s : null;
}

type PickedPdfAsset = {
  uri: string;
  name?: string;
  mimeType?: string;
  size?: number;
};

const MAX_PDF_BYTES = 12 * 1024 * 1024;

function isPdfAsset(asset: PickedPdfAsset): boolean {
  const mime = String(asset.mimeType || '').toLowerCase();
  const name = String(asset.name || '').toLowerCase();
  return mime.includes('pdf') || name.endsWith('.pdf') || mime === 'application/octet-stream';
}

function pickerAssetsFromResult(res: unknown): PickedPdfAsset[] {
  if (!res || typeof res !== 'object') return [];
  const raw = res as {
    canceled?: boolean;
    type?: string;
    assets?: PickedPdfAsset[] | null;
    uri?: string;
    name?: string;
    mimeType?: string;
    size?: number;
  };
  if (raw.canceled === true || raw.type === 'cancel') return [];
  if (Array.isArray(raw.assets) && raw.assets.length > 0) {
    return raw.assets.filter((asset) => !!asset?.uri);
  }
  if (raw.type === 'success' && raw.uri) {
    return [{ uri: raw.uri, name: raw.name, mimeType: raw.mimeType, size: raw.size }];
  }
  return [];
}

async function readPdfBase64(uri: string): Promise<string> {
  let readableUri = uri;
  if (uri.startsWith('content://')) {
    const cacheDir = FileSystem.cacheDirectory;
    if (cacheDir) {
      const dest = `${cacheDir}payslip-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`;
      try {
        await FileSystem.copyAsync({ from: uri, to: dest });
        readableUri = dest;
      } catch {
        /* fallback: try reading uri directly */
      }
    }
  }
  let b64 = '';
  try {
    b64 = await new File(readableUri).base64();
  } catch {
    try {
      b64 = await FileSystem.readAsStringAsync(readableUri, {
        encoding: FileSystem.EncodingType.Base64,
      });
    } catch {
      const blob = await fetch(readableUri).then((r) => r.blob());
      b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const out = String(reader.result || '');
          const idx = out.indexOf(',');
          resolve(idx >= 0 ? out.slice(idx + 1) : out);
        };
        reader.onerror = () => reject(new Error('PDF konnte nicht gelesen werden.'));
        reader.readAsDataURL(blob);
      });
    }
  }
  const clean = String(b64 || '').replace(/\s/g, '');
  if (!clean) {
    throw new Error('Die PDF-Datei ist leer oder konnte nicht gelesen werden.');
  }
  return clean;
}

function pdfErrorMessage(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error || '');
  if (/legacy|deprecated|expo-file-system/i.test(msg)) {
    return 'Die PDF-Datei konnte auf diesem Gerät nicht gelesen werden. Bitte App neu laden.';
  }
  if (/permission|EACCES|not allowed/i.test(msg)) {
    return 'Kein Zugriff auf die gewählte PDF-Datei. Bitte die Datei erneut aus dem Dateimanager wählen.';
  }
  if (msg.trim()) return msg;
  return 'Die PDF-Datei konnte nicht gelesen werden.';
}

function moneyFromRaw(raw: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const n = numOrNull(raw[key]);
    if (n != null) return n;
  }
  return null;
}

function lohnartenFromRaw(raw: Record<string, unknown>): PayslipLohnartRow[] {
  if (!Array.isArray(raw.lohnarten)) return [];
  return raw.lohnarten
    .filter(function (row) {
      return !!row && typeof row === 'object';
    })
    .map(function (row) {
      const o = row as Record<string, unknown>;
      return {
        kennzahl: String(o.kennzahl ?? o.kz ?? '').trim(),
        mm_jj_text: strOrNull(o.mm_jj_text ?? o.mm_jj) ?? undefined,
        stunden_text: strOrNull(o.stunden_text ?? o.stunden) ?? undefined,
        satz_text: strOrNull(o.satz_text ?? o.satz) ?? undefined,
        betrag_text: strOrNull(o.betrag_text ?? o.betrag) ?? undefined,
      };
    });
}

function payloadFromParsed(raw: Record<string, unknown>): PayslipScanPayload {
  const lohnarten = lohnartenFromRaw(raw);
  const stunden0401 =
    numOrNull(raw.stunden_0401) ??
    numOrNull(raw.stunden) ??
    (lohnarten.length ? hoursKennzahl0401FromLohnarten(lohnarten) : null);
  const mehrarbeit =
    numOrNull(raw.mehrarbeit_stunden) ??
    numOrNull(raw.mehrarbeit) ??
    (lohnarten.length ? sumMehrarbeitHoursFromLohnarten(lohnarten) : null);
  return {
    monat: strOrNull(raw.monat),
    netto: moneyFromRaw(raw, ['netto', 'netto_text', 'gesetzliches_netto_text', 'netto_laut_zettel']),
    zahlbetrag: moneyFromRaw(raw, [
      'zahlbetrag',
      'auszahlung_text',
      'zahlbetrag_text',
      'auszahlung_laut_zettel',
      'auszahlung',
    ]),
    tarifurlaub_anspruch: moneyFromRaw(raw, ['tarifurlaub_anspruch', 'urlaub_anspruch']),
    tarifurlaub_rest: moneyFromRaw(raw, ['tarifurlaub_rest', 'urlaub_rest']),
    freistellungstage_anspruch: moneyFromRaw(raw, [
      'freistellungstage_anspruch',
      'azv_anspruch',
    ]),
    freistellungstage_rest: moneyFromRaw(raw, ['freistellungstage_rest', 'azv_rest']),
    stunden_0401: stunden0401 && stunden0401 > 0 ? stunden0401 : stunden0401,
    mehrarbeit_stunden: mehrarbeit,
    lohnarten,
  };
}

function attachmentsToGeminiBlocks(
  items: { mimeType: string; b64: string }[]
): GeminiUserContentBlock[] {
  return items.map(function (item) {
    const mime = item.mimeType || 'image/jpeg';
    if (mime.includes('pdf')) {
      return {
        type: 'document' as const,
        source: { type: 'base64' as const, media_type: 'application/pdf', data: item.b64 },
      };
    }
    return {
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: mime, data: item.b64 },
    };
  });
}

const SCAN_PROMPT = `Analysiere diese deutsche Entgeltabrechnung/Lohnabrechnung.
Antworte NUR mit diesem JSON-Format, ohne Erklärungen:
{
  "monat": "Januar 2026",
  "netto": 2685.59,
  "zahlbetrag": 2862.95,
  "tarifurlaub_anspruch": 30,
  "tarifurlaub_rest": 30,
  "freistellungstage_anspruch": 5,
  "freistellungstage_rest": 5,
  "stunden_0401": 152,
  "mehrarbeit_stunden": 0,
  "lohnarten": [
    { "kennzahl": "0401", "mm_jj_text": "01/26", "stunden_text": "152,00" },
    { "kennzahl": "2100", "mm_jj_text": "12/25", "stunden_text": "8,00" }
  ]
}
Falls ein Wert nicht erkennbar ist, setze null.
Geldbeträge als Zahl ohne €-Zeichen.
Monat als "Monat Jahr" auf Deutsch.
Lies KZ 0401 Stunden und alle Mehrarbeitszeilen 2100, 2115, 2129, 2132. mehrarbeit_stunden = Summe dieser Std./Anz.`;

export default function PayslipScanScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [attachments, setAttachments] = useState<
    { id: string; label: string; mimeType: string; b64: string; uri?: string }[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<PayslipScanPayload | null>(null);
  const [audit, setAudit] = useState<PayslipPlanAudit | null>(null);

  async function runPlanAudit(payload: PayslipScanPayload): Promise<PayslipPlanAudit | null> {
    const parsedMonth = parsePayslipMonthYear(payload.monat);
    if (!parsedMonth) return null;
    const [planRaw, overtimeMap] = await Promise.all([
      AsyncStorage.getItem(STORAGE_SHIFT_PLAN),
      loadOvertimeMap(),
    ]);
    return auditPayslipAgainstPlan({
      plan: parseShiftPlanRaw(planRaw),
      overtimeMap,
      year: parsedMonth.year,
      month: parsedMonth.month,
      stunden0401: payload.stunden_0401 ?? null,
      mehrarbeitStunden: payload.mehrarbeit_stunden ?? null,
    });
  }

  const runGemini = useCallback(
    async function (items: { mimeType: string; b64: string }[]) {
      if (items.length === 0) return;
      const key = await getGeminiApiKey();
      if (!key) {
        Alert.alert(
          'API-Key fehlt',
          'Lege GEMINI_API_KEY in der Datei .env an und starte neu mit npx expo start --clear.'
        );
        return;
      }
      setLoading(true);
      setPreview(null);
      setAudit(null);
      try {
        let raw: Record<string, unknown>;
        try {
          raw = await analyzePayslipRawJson(attachmentsToGeminiBlocks(items));
        } catch {
          const parts = [
            ...items.map((item) => ({
              inline_data: {
                mime_type: item.mimeType,
                data: item.b64,
              },
            })),
            { text: SCAN_PROMPT },
          ];
          const response = await fetch(GEMINI_URL + encodeURIComponent(key), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: { temperature: 0 },
            }),
          });
          const data = (await response.json()) as {
            error?: { message?: string };
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          if (!response.ok) {
            throw new Error(data.error?.message || 'HTTP ' + response.status);
          }
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!text || typeof text !== 'string') {
            throw new Error('Leere Modell-Antwort');
          }
          raw = parseGeminiJsonObject(text);
        }
        const payload = payloadFromParsed(raw);
        const nextAudit = await runPlanAudit(payload);
        if (nextAudit) {
          payload.auditHinweis = nextAudit.overtimeHinweis;
          payload.auditStatus = nextAudit.overtimeStatus;
        }
        setPreview(payload);
        setAudit(nextAudit);
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Unbekannt';
        if (msg === 'JSON') {
          Alert.alert('Erkennung fehlgeschlagen', 'Bitte besseres Foto oder PDF wählen.');
        } else {
          Alert.alert('Auswertung fehlgeschlagen', msg || 'Bitte Internet prüfen.');
        }
      } finally {
        setLoading(false);
      }
    },
    []
  );

  async function pickCamera(): Promise<void> {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Berechtigung', 'Kamera-Zugriff wird benötigt.');
      return;
    }
    const res = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.85,
      base64: true,
      allowsEditing: false,
    });
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    let b64 = a.base64;
    if (!b64 && a.uri) {
      Alert.alert('Hinweis', 'Keine Base64-Daten vom Gerät — bitte Galerie nutzen oder Gerät aktualisieren.');
      return;
    }
    if (!b64) return;
    setAttachments((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random()}`,
        label: `Foto Seite ${prev.length + 1}`,
        mimeType: 'image/jpeg',
        b64,
        uri: a.uri,
      },
    ]);
  }

  async function pickGallery(): Promise<void> {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Berechtigung', 'Galerie-Zugriff wird benötigt.');
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
      base64: true,
      allowsEditing: false,
    });
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    const b64 = a.base64;
    if (!b64) {
      Alert.alert('Hinweis', 'Keine Base64-Daten — anderes Bildformat wählen.');
      return;
    }
    setAttachments((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random()}`,
        label: a.fileName || `Galerie Seite ${prev.length + 1}`,
        mimeType: 'image/jpeg',
        b64,
        uri: a.uri,
      },
    ]);
  }

  async function pickPdf(): Promise<void> {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
        multiple: true,
      });
      const assets = pickerAssetsFromResult(res);
      if (assets.length === 0) return;

      const next: { id: string; label: string; mimeType: string; b64: string; uri?: string }[] = [];
      for (const asset of assets) {
        if (!isPdfAsset(asset)) {
          Alert.alert('Hinweis', 'Bitte nur PDF-Dateien wählen.');
          continue;
        }
        if (typeof asset.size === 'number' && asset.size > MAX_PDF_BYTES) {
          Alert.alert('Hinweis', `${asset.name || 'PDF'} ist größer als 12 MB.`);
          continue;
        }
        const b64 = await readPdfBase64(asset.uri);
        next.push({
          id: `${Date.now()}-${Math.random()}`,
          label: asset.name || `PDF ${next.length + 1}`,
          mimeType: 'application/pdf',
          b64,
          uri: asset.uri,
        });
      }
      if (next.length === 0) return;
      setAttachments((prev) => [...prev, ...next]);
    } catch (e) {
      Alert.alert('Fehler', 'PDF-Upload fehlgeschlagen.\n' + pdfErrorMessage(e));
    }
  }

  async function saveAndBack(): Promise<void> {
    if (!preview) return;
    const id = Date.now().toString();
    const entry: PayslipStored = {
      ...preview,
      id,
      scannedAt: new Date().toISOString(),
    };
    try {
      const raw = await AsyncStorage.getItem(STORAGE_PAYSLIPS);
      const list: PayslipStored[] = raw ? (JSON.parse(raw) as PayslipStored[]) : [];
      list.unshift(entry);
      await AsyncStorage.setItem(STORAGE_PAYSLIPS, JSON.stringify(list));
      Alert.alert('Gespeichert', 'Lohnzettel wurde im Verlauf abgelegt.', [
        { text: 'OK', onPress: function () { router.back(); } },
      ]);
    } catch {
      Alert.alert('Fehler', 'Speichern in AsyncStorage fehlgeschlagen.');
    }
  }

  function resetScan(): void {
    setAttachments([]);
    setPreview(null);
    setAudit(null);
  }

  function removeAttachment(id: string): void {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  }

  const zahl = preview?.zahlbetrag;
  const genommen = preview ? tarifurlaubGenommen(preview) : null;

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.topHeader}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color="#007AFF" />
        </TouchableOpacity>
        <Text style={styles.topTitle}>Lohnabrechnung scannen</Text>
      </View>
      <ScrollView style={styles.root} contentContainerStyle={styles.inner}>
      <Text style={styles.lead}>
        Lohnzettel (Seite 1 & 2) fotografieren, aus der Galerie wählen oder als PDF hochladen — danach per KI-Prüfung auswerten.
      </Text>

      <TouchableOpacity style={styles.btnPrimary} onPress={function () { void pickCamera(); }}>
        <Text style={styles.btnPrimaryText}>+ Foto aufnehmen</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.btnPrimary} onPress={function () { void pickGallery(); }}>
        <Text style={styles.btnPrimaryText}>+ Aus Galerie wählen</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.btnPrimary} onPress={function () { void pickPdf(); }}>
        <Text style={styles.btnPrimaryText}>+ PDF-Datei(en) hochladen</Text>
      </TouchableOpacity>

      {attachments.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Hochgeladene Seiten ({attachments.length})</Text>
          {attachments.map((att, idx) => (
            <View key={att.id} style={styles.attRow}>
              <Text style={styles.attLabel} numberOfLines={1}>
                {idx + 1}. {att.label}
              </Text>
              <TouchableOpacity onPress={() => removeAttachment(att.id)}>
                <Text style={styles.attRemove}>Entfernen</Text>
              </TouchableOpacity>
            </View>
          ))}
          <TouchableOpacity
            style={[styles.btnSuccess, { marginTop: 10 }]}
            onPress={() => void runGemini(attachments)}
          >
            <Text style={styles.btnSuccessText}>
              Jetzt auswerten ({attachments.length} {attachments.length === 1 ? 'Seite' : 'Seiten'})
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {loading && (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="large" color="#007AFF" />
          <Text style={styles.loadingText}>Auswertung …</Text>
        </View>
      )}

      {attachments.find((a) => a.uri && a.mimeType.startsWith('image/'))?.uri ? (
        <View style={styles.thumbWrap}>
          <Image
            source={{ uri: attachments.find((a) => a.uri && a.mimeType.startsWith('image/'))?.uri }}
            style={styles.thumb}
            resizeMode="contain"
          />
        </View>
      ) : null}

      {preview ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Ergebnis</Text>
          <Text style={styles.successLine}>
            Zahlbetrag (Überweisung): {fmtEuroDe(zahl)}
          </Text>
          <Text style={styles.lineMuted}>
            Gesetzl. Netto (EBV): {fmtEuroDe(preview.netto)}
          </Text>
          <Text style={styles.line}>
            Tarifurlaub:{' '}
            {preview.tarifurlaub_anspruch != null ? Math.round(preview.tarifurlaub_anspruch) : '—'} Tage
            {genommen != null ? ' (' + genommen + ' genommen)' : ''}
          </Text>
          <Text style={styles.line}>
            Freistellungstage (TVzV):{' '}
            {preview.freistellungstage_rest != null
              ? Math.round(preview.freistellungstage_rest) + ' Tage Rest'
              : preview.freistellungstage_anspruch != null
                ? Math.round(preview.freistellungstage_anspruch) + ' Tage Anspruch'
                : '—'}
          </Text>
          {preview.monat ? <Text style={styles.lineMuted}>Monat: {preview.monat}</Text> : null}
          {preview.stunden_0401 != null ? (
            <Text style={styles.line}>Monatslohn-Stunden (0401): {preview.stunden_0401.toLocaleString('de-DE')} h</Text>
          ) : null}
          {preview.mehrarbeit_stunden != null ? (
            <Text style={styles.line}>
              Mehrarbeit auf dem Zettel: {preview.mehrarbeit_stunden.toLocaleString('de-DE')} h
            </Text>
          ) : null}

          {audit ? (
            <View style={styles.auditBox}>
              <Text style={styles.cardTitle}>Abgleich mit Schichtplan</Text>
              <Text style={styles.line}>
                Plan-Arbeitszeit: {audit.planArbeitStunden.toLocaleString('de-DE')} h
                {audit.abrechnungStunden0401 != null
                  ? ' • Zettel 0401: ' + audit.abrechnungStunden0401.toLocaleString('de-DE') + ' h'
                  : ''}
              </Text>
              {audit.stundenWarnung ? <Text style={styles.warnLine}>{audit.stundenWarnung}</Text> : null}
              <Text style={styles.line}>
                Überstunden erwartet: {audit.expectedOvertimeHours.toLocaleString('de-DE')} h
                {audit.paidOvertimeHours != null
                  ? ' • bezahlt: ' + audit.paidOvertimeHours.toLocaleString('de-DE') + ' h'
                  : ''}
              </Text>
              {audit.overtimeEntries.map(function (entry) {
                const parts = entry.dateKey.split('-');
                const label =
                  (parts[2] || String(entry.day).padStart(2, '0')) +
                  '.' +
                  (parts[1] || String(audit.month).padStart(2, '0')) +
                  '.';
                return (
                  <Text key={entry.dateKey} style={styles.lineMuted}>
                    {label}: {entry.stunden.toLocaleString('de-DE')} h
                    {entry.source === 'overtime' ? ' (eingetragen)' : ' (Plan)'}
                  </Text>
                );
              })}
              <Text
                style={
                  audit.overtimeStatus === 'ok'
                    ? styles.successLine
                    : audit.overtimeStatus === 'missing'
                      ? styles.warnLine
                      : styles.line
                }
              >
                {audit.overtimeHinweis}
              </Text>
              {audit.deferredHinweis ? <Text style={styles.lineMuted}>{audit.deferredHinweis}</Text> : null}
            </View>
          ) : preview.monat ? (
            <Text style={styles.lineMuted}>
              Abgleich erst möglich, wenn Monat erkannt ist und Plan/Überstunden geladen sind.
            </Text>
          ) : null}

          <View style={styles.rowBtns}>
            <TouchableOpacity style={styles.btnSuccess} onPress={function () { void saveAndBack(); }}>
              <Text style={styles.btnSuccessText}>Speichern</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.btnGhost} onPress={resetScan}>
              <Text style={styles.btnGhostText}>Nochmal scannen</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F2F2F7' },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: '#E5E5EA',
    backgroundColor: '#fff',
  },
  backBtn: { padding: 4, marginRight: 8 },
  topTitle: { fontSize: 17, fontWeight: '700', color: '#111' },
  inner: { padding: 16, paddingBottom: 40 },
  lead: { fontSize: 14, color: '#555', marginBottom: 16, lineHeight: 20 },
  btnPrimary: {
    backgroundColor: '#007AFF',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 3,
  },
  btnPrimaryText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  loadingRow: { alignItems: 'center', marginVertical: 20 },
  loadingText: { marginTop: 8, color: '#007AFF', fontWeight: '600' },
  thumbWrap: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 8,
    marginTop: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  thumb: { width: '100%', height: 220, borderRadius: 8 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 16,
    marginTop: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 4,
  },
  cardTitle: { fontSize: 18, fontWeight: '800', color: '#111', marginBottom: 12 },
  successLine: { fontSize: 17, fontWeight: '700', color: '#34C759', marginBottom: 8 },
  line: { fontSize: 15, color: '#222', marginBottom: 6 },
  lineMuted: { fontSize: 14, color: '#666', marginBottom: 6 },
  rowBtns: { flexDirection: 'row', gap: 10, marginTop: 16, flexWrap: 'wrap' },
  btnSuccess: {
    flex: 1,
    minWidth: 120,
    backgroundColor: '#34C759',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  btnSuccessText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  btnGhost: {
    flex: 1,
    minWidth: 120,
    borderWidth: 1,
    borderColor: '#007AFF',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  btnGhostText: { color: '#007AFF', fontWeight: '700', fontSize: 16 },
  attRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderColor: '#eee',
  },
  attLabel: { flex: 1, fontSize: 14, color: '#222', fontWeight: '600', marginRight: 10 },
  attRemove: { fontSize: 13, color: '#FF3B30', fontWeight: '700' },
  auditBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: '#E5E5EA',
  },
  warnLine: { fontSize: 15, fontWeight: '700', color: '#FF3B30', marginBottom: 6 },
});
