import { useMemo, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../lib/themeContext';

type Vacation = { startDate: string; endDate: string; title?: string };

/** Akzeptiert TT.MM.JJJJ oder JJJJ-MM-TT → gibt JJJJ-MM-TT oder null zurück. */
function parseInputDateToIso(raw: string): string | null {
  const s = raw.trim();
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    return validateYmd(y, m, d);
  }
  const deMatch = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (deMatch) {
    const d = Number(deMatch[1]);
    const m = Number(deMatch[2]);
    const y = Number(deMatch[3]);
    return validateYmd(y, m, d);
  }
  return null;
}

function validateYmd(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function weekdaysBetween(startIso: string, endIso: string): number {
  const cur = new Date(`${startIso}T12:00:00Z`);
  const end = new Date(`${endIso}T12:00:00Z`);
  if (cur > end) return 0;
  let count = 0;
  while (cur <= end) {
    const wd = cur.getUTCDay();
    if (wd >= 1 && wd <= 5) count++;
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return count;
}

export default function VacationAddScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();

  const [title, setTitle] = useState('');
  const [fromInput, setFromInput] = useState('18.05.2027');
  const [toInput, setToInput] = useState('21.05.2027');
  const [saving, setSaving] = useState(false);

  const preview = useMemo(() => {
    const startIso = parseInputDateToIso(fromInput);
    const endIso = parseInputDateToIso(toInput);
    if (!startIso || !endIso || startIso > endIso) {
      return { valid: false as const, days: 0 };
    }
    return { valid: true as const, startIso, endIso, days: weekdaysBetween(startIso, endIso) };
  }, [fromInput, toInput]);

  async function handleSave() {
    if (!preview.valid) {
      Alert.alert(
        'Ungültiges Datum',
        'Bitte gültige Daten eingeben (z. B. 18.05.2027 oder 2027-05-18), und „Bis“ darf nicht vor „Von“ liegen.'
      );
      return;
    }
    setSaving(true);
    try {
      const raw = await AsyncStorage.getItem('@vacations');
      const list: Vacation[] = raw ? (JSON.parse(raw) as Vacation[]) : [];
      list.push({
        startDate: preview.startIso,
        endDate: preview.endIso,
        title: title.trim() || 'Urlaub',
      });
      await AsyncStorage.setItem('@vacations', JSON.stringify(list));
      router.back();
    } catch {
      Alert.alert('Fehler', 'Urlaub konnte nicht gespeichert werden.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom },
      ]}
    >
      <View style={[styles.header, { borderColor: colors.outlineVariant }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={colors.primary} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.onSurface }]}>Urlaub hinzufügen</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={[styles.label, { color: colors.onSurfaceVariant }]}>Bezeichnung (optional)</Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.surfaceContainerHigh,
              color: colors.onSurface,
              borderColor: colors.outlineVariant,
            },
          ]}
          value={title}
          onChangeText={setTitle}
          placeholder="z. B. Sommerurlaub"
          placeholderTextColor={colors.onSurfaceVariant}
        />

        <Text style={[styles.label, { color: colors.onSurfaceVariant }]}>Von (TT.MM.JJJJ)</Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.surfaceContainerHigh,
              color: colors.onSurface,
              borderColor: colors.outlineVariant,
            },
          ]}
          value={fromInput}
          onChangeText={setFromInput}
          placeholder="18.05.2027"
          placeholderTextColor={colors.onSurfaceVariant}
        />

        <Text style={[styles.label, { color: colors.onSurfaceVariant }]}>Bis (TT.MM.JJJJ)</Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.surfaceContainerHigh,
              color: colors.onSurface,
              borderColor: colors.outlineVariant,
            },
          ]}
          value={toInput}
          onChangeText={setToInput}
          placeholder="21.05.2027"
          placeholderTextColor={colors.onSurfaceVariant}
        />

        <View
          style={[
            styles.previewBox,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
          ]}
        >
          <Text style={[styles.previewText, { color: preview.valid ? colors.success : colors.error }]}>
            {preview.valid
              ? `Erkannt: ${preview.days} Werktage (Mo–Fr)`
              : 'Bitte gültigen Zeitraum (Von ≤ Bis) eingeben'}
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.saveBtn, { backgroundColor: colors.primary }, saving && { opacity: 0.6 }]}
          onPress={() => void handleSave()}
          disabled={saving}
        >
          <Text style={[styles.saveBtnText, { color: colors.onPrimary }]}>Urlaub speichern</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
  },
  backBtn: { marginRight: 12 },
  title: { fontSize: 18, fontWeight: '800' },
  scroll: { padding: 16, paddingBottom: 40 },
  label: { fontSize: 13, fontWeight: '700', marginTop: 12, marginBottom: 6 },
  input: {
    borderRadius: 10,
    padding: 12,
    fontSize: 15,
    borderWidth: 1,
  },
  previewBox: {
    marginTop: 16,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  previewText: { fontSize: 13, fontWeight: '700' },
  saveBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 20,
  },
  saveBtnText: { fontSize: 15, fontWeight: '800' },
});
