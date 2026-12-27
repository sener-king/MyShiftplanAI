import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SonderzahlungenEditor } from '../../components/sonderzahlungen-editor';
import { palette } from '../../lib/designTokens';
import { DEFAULT_SALARY_CONFIG, type SalaryConfig, type SonderzahlungEntry } from '../../lib/salaryCore';
import { parseGermanFloat } from '../../lib/salaryUtils';

export default function SalarySetupScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [hourly, setHourly] = useState(String(DEFAULT_SALARY_CONFIG.stundenlohn));
  const [latePct, setLatePct] = useState(String(DEFAULT_SALARY_CONFIG.spaetZuschlagPct));
  const [nightPct, setNightPct] = useState(String(DEFAULT_SALARY_CONFIG.nachtZuschlagPct));
  const [sundayPct, setSundayPct] = useState(String(DEFAULT_SALARY_CONFIG.sonntagZuschlagPct));
  const [holidayPct, setHolidayPct] = useState(String(DEFAULT_SALARY_CONFIG.feiertagZuschlagPct));
  const [sonder, setSonder] = useState<SonderzahlungEntry[]>([]);

  useEffect(() => {
    void AsyncStorage.getItem('@salary_config').then((raw) => {
      if (!raw) return;
      try {
        const cfg = JSON.parse(raw) as Partial<SalaryConfig>;
        if (typeof cfg.stundenlohn === 'number') setHourly(String(cfg.stundenlohn));
        if (typeof cfg.spaetZuschlagPct === 'number') setLatePct(String(cfg.spaetZuschlagPct));
        if (typeof cfg.nachtZuschlagPct === 'number') setNightPct(String(cfg.nachtZuschlagPct));
        if (typeof cfg.sonntagZuschlagPct === 'number') setSundayPct(String(cfg.sonntagZuschlagPct));
        if (typeof cfg.feiertagZuschlagPct === 'number') setHolidayPct(String(cfg.feiertagZuschlagPct));
        if (Array.isArray(cfg.sonderzahlungen)) setSonder(cfg.sonderzahlungen);
      } catch {
        /* ignore */
      }
    });
  }, []);

  async function save(nextSonder = sonder) {
    const next: SalaryConfig = {
      ...DEFAULT_SALARY_CONFIG,
      stundenlohn: parseGermanFloat(hourly) || DEFAULT_SALARY_CONFIG.stundenlohn,
      spaetZuschlagPct: parseGermanFloat(latePct),
      nachtZuschlagPct: parseGermanFloat(nightPct),
      sonntagZuschlagPct: parseGermanFloat(sundayPct),
      feiertagZuschlagPct: parseGermanFloat(holidayPct),
      sonderzahlungen: nextSonder,
    };
    await AsyncStorage.setItem('@salary_config', JSON.stringify(next));
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={palette.primary} />
        </TouchableOpacity>
        <Text style={styles.title}>Gehalts-Einstellungen</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.label}>Stundenlohn (€)</Text>
        <TextInput style={styles.input} value={hourly} onChangeText={setHourly} keyboardType="decimal-pad" />

        <Text style={styles.label}>Spätschicht-Zuschlag (%)</Text>
        <TextInput style={styles.input} value={latePct} onChangeText={setLatePct} keyboardType="decimal-pad" />

        <Text style={styles.label}>Nachtschicht-Zuschlag (%)</Text>
        <TextInput style={styles.input} value={nightPct} onChangeText={setNightPct} keyboardType="decimal-pad" />

        <Text style={styles.label}>Sonntagszuschlag (%)</Text>
        <TextInput style={styles.input} value={sundayPct} onChangeText={setSundayPct} keyboardType="decimal-pad" />

        <Text style={styles.label}>Feiertagszuschlag (%)</Text>
        <TextInput style={styles.input} value={holidayPct} onChangeText={setHolidayPct} keyboardType="decimal-pad" />

        <TouchableOpacity
          style={styles.saveBtn}
          onPress={() => {
            void save().then(() => Alert.alert('Gespeichert', 'Gehaltsdaten wurden aktualisiert.'));
          }}
        >
          <Text style={styles.saveBtnText}>Speichern</Text>
        </TouchableOpacity>

        <View style={styles.sonderWrap}>
          <SonderzahlungenEditor
            list={sonder}
            onPersist={(next) => {
              setSonder(next);
              void save(next);
            }}
          />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderColor: palette.outlineVariant,
  },
  backBtn: { marginRight: 12 },
  title: { fontSize: 18, fontWeight: '800', color: palette.onSurface },
  scroll: { padding: 16, paddingBottom: 40 },
  label: { fontSize: 13, fontWeight: '700', color: palette.onSurfaceVariant, marginTop: 12, marginBottom: 6 },
  input: {
    backgroundColor: palette.surfaceContainerHigh,
    color: palette.onSurface,
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  saveBtn: {
    backgroundColor: palette.primary,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 18,
  },
  saveBtnText: { color: palette.onPrimary, fontWeight: '800', fontSize: 15 },
  sonderWrap: { marginTop: 24 },
});
