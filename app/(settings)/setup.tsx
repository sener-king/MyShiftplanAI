import { useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import {
  calculateYearPlan,
  dayCodePlanToStorage,
  DEFAULT_MGB_ROTATION_BLOCKS,
  type RotationMode,
  type RotationPattern,
} from '../../lib/shiftCalculator';
import { loadHolidayRegion } from '../../lib/holidayRegion';
import {
  parseShiftPlanRaw,
  STORAGE_SHIFT_PLAN,
  STORAGE_SHIFT_PLAN_LAST_UPDATED,
} from '../../lib/shiftPlanStorage';

type ShiftCode = 'N' | 'S' | 'F';

type PatternState = {
  N: { count: string; free_after: string };
  S: { count: string; free_after: string };
  F: { count: string; free_after: string };
};

const PLAN_YEAR = 2027;

const DEFAULT_PATTERN: PatternState = {
  N: {
    count: String(DEFAULT_MGB_ROTATION_BLOCKS.N.count),
    free_after: String(DEFAULT_MGB_ROTATION_BLOCKS.N.free_after),
  },
  S: {
    count: String(DEFAULT_MGB_ROTATION_BLOCKS.S.count),
    free_after: String(DEFAULT_MGB_ROTATION_BLOCKS.S.free_after),
  },
  F: {
    count: String(DEFAULT_MGB_ROTATION_BLOCKS.F.count),
    free_after: String(DEFAULT_MGB_ROTATION_BLOCKS.F.free_after),
  },
};

function toNumber(value: string, fallback: number, minPositive = false): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  if (minPositive && parsed <= 0) return fallback;
  return parsed;
}

export default function ShiftSetupScreen() {
  const router = useRouter();
  const [groupName, setGroupName] = useState('');
  const [startDate, setStartDate] = useState(`${PLAN_YEAR}-01-01`);
  const [startShift, setStartShift] = useState<ShiftCode>('N');
  const [pattern, setPattern] = useState<PatternState>(DEFAULT_PATTERN);
  const [rotationMode, setRotationMode] = useState<RotationMode>('calendar');
  const [samstagArbeit, setSamstagArbeit] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(function () {
    void (async function () {
      const g = await AsyncStorage.getItem('@shift_group');
      if (g) setGroupName(g);
      const raw = await AsyncStorage.getItem('rotation_pattern');
      if (!raw) return;
      try {
        const r = JSON.parse(raw) as RotationPattern;
        if (r.start_date) setStartDate(r.start_date);
        if (r.start_shift === 'N' || r.start_shift === 'S' || r.start_shift === 'F') {
          setStartShift(r.start_shift);
        }
        setPattern({
          N: {
            count: String(r.N?.count ?? DEFAULT_MGB_ROTATION_BLOCKS.N.count),
            free_after: String(r.N?.free_after ?? DEFAULT_MGB_ROTATION_BLOCKS.N.free_after),
          },
          S: {
            count: String(r.S?.count ?? DEFAULT_MGB_ROTATION_BLOCKS.S.count),
            free_after: String(r.S?.free_after ?? DEFAULT_MGB_ROTATION_BLOCKS.S.free_after),
          },
          F: {
            count: String(r.F?.count ?? DEFAULT_MGB_ROTATION_BLOCKS.F.count),
            free_after: String(r.F?.free_after ?? DEFAULT_MGB_ROTATION_BLOCKS.F.free_after),
          },
        });
        if (r.rotation_mode === 'werktage' || r.rotation_mode === 'calendar') {
          setRotationMode(r.rotation_mode);
        }
        setSamstagArbeit(r.samstag_arbeit === true);
      } catch {
        /* ignore */
      }
    })();
  }, []);

  const preview = useMemo(() => {
    return `Ich habe erkannt:\nRotation: N -> S -> F\nNachtschichten: ${pattern.N.count} Tage\nSpätschichten: ${pattern.S.count} Tage\nFrühschichten: ${pattern.F.count} Tage\nFreitage dazwischen: ${pattern.N.free_after}-${pattern.F.free_after} Tage`;
  }, [pattern]);

  function updatePattern(shift: ShiftCode, field: 'count' | 'free_after', value: string) {
    setPattern((prev) => ({
      ...prev,
      [shift]: {
        ...prev[shift],
        [field]: value.replace(/[^0-9]/g, ''),
      },
    }));
  }

  async function saveSetup() {
    if (!groupName.trim()) {
      Alert.alert('Eingabe fehlt', 'Bitte eine Schichtgruppe angeben.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      Alert.alert('Datum ungültig', 'Bitte Datum im Format YYYY-MM-DD eingeben.');
      return;
    }

    const rotationPattern: RotationPattern = {
      N: {
        count: toNumber(pattern.N.count, DEFAULT_MGB_ROTATION_BLOCKS.N.count, true),
        free_after: toNumber(pattern.N.free_after, DEFAULT_MGB_ROTATION_BLOCKS.N.free_after),
      },
      S: {
        count: toNumber(pattern.S.count, DEFAULT_MGB_ROTATION_BLOCKS.S.count, true),
        free_after: toNumber(pattern.S.free_after, DEFAULT_MGB_ROTATION_BLOCKS.S.free_after),
      },
      F: {
        count: toNumber(pattern.F.count, DEFAULT_MGB_ROTATION_BLOCKS.F.count, true),
        free_after: toNumber(pattern.F.free_after, DEFAULT_MGB_ROTATION_BLOCKS.F.free_after),
      },
      start_date: startDate,
      start_shift: startShift,
      rotation_mode: rotationMode,
      samstag_arbeit: samstagArbeit,
    };

    try {
      setSaving(true);
      const region = await loadHolidayRegion();
      const grundplan = calculateYearPlan(
        { start_date: rotationPattern.start_date, start_shift: rotationPattern.start_shift },
        PLAN_YEAR,
        null,
        rotationPattern,
        { holidays: true, region },
      );
      const storedPlan = dayCodePlanToStorage(grundplan);
      const existing = parseShiftPlanRaw(await AsyncStorage.getItem(STORAGE_SHIFT_PLAN));
      const mergedPlan = { ...existing, ...storedPlan };
      const nowIso = new Date().toISOString();
      await AsyncStorage.multiSet([
        ['rotation_pattern', JSON.stringify(rotationPattern)],
        ['@shift_group', groupName.trim()],
        [STORAGE_SHIFT_PLAN, JSON.stringify(mergedPlan)],
        [STORAGE_SHIFT_PLAN_LAST_UPDATED, nowIso],
      ]);
      Alert.alert('Gespeichert', 'Grundplan wurde erstellt und gespeichert.');
      router.back();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      Alert.alert('Fehler', `Setup konnte nicht gespeichert werden.\n${msg}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Grundplan einrichten</Text>

      <Text style={styles.question}>1) Welche Schichtgruppe?</Text>
      <TextInput
        value={groupName}
        onChangeText={setGroupName}
        style={styles.input}
        placeholder="z.B. 3R6C 02"
        placeholderTextColor="#7c8798"
      />

      <Text style={styles.question}>2) Erste Schicht ({PLAN_YEAR})</Text>
      <TextInput
        value={startDate}
        onChangeText={setStartDate}
        style={styles.input}
        placeholder="YYYY-MM-DD"
        placeholderTextColor="#7c8798"
      />
      <View style={styles.row}>
        {(['F', 'S', 'N'] as ShiftCode[]).map((shift) => (
          <TouchableOpacity
            key={shift}
            style={[styles.shiftButton, startShift === shift && styles.shiftButtonActive]}
            onPress={() => setStartShift(shift)}
          >
            <Text style={[styles.shiftButtonText, startShift === shift && styles.shiftButtonTextActive]}>{shift}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={styles.question}>3) Schichtrhythmus (N → S → F)</Text>
      <Text style={styles.preview}>{preview}</Text>
      <View style={styles.manualCard}>
        <Text style={styles.manualTitle}>Blocklängen (Arbeitstage + Freitage danach)</Text>
        {(['N', 'S', 'F'] as ShiftCode[]).map((shift) => (
          <View key={shift} style={styles.manualRow}>
            <Text style={styles.manualLabel}>{shift} Arbeit</Text>
            <TextInput
              value={pattern[shift].count}
              onChangeText={(value) => updatePattern(shift, 'count', value)}
              keyboardType="number-pad"
              style={styles.smallInput}
            />
            <Text style={styles.manualLabel}>Frei</Text>
            <TextInput
              value={pattern[shift].free_after}
              onChangeText={(value) => updatePattern(shift, 'free_after', value)}
              keyboardType="number-pad"
              style={styles.smallInput}
            />
          </View>
        ))}
      </View>

      <TouchableOpacity style={[styles.saveButton, saving && { opacity: 0.6 }]} onPress={saveSetup} disabled={saving}>
        <Text style={styles.saveButtonText}>{saving ? 'Speichere...' : 'Setup speichern'}</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    backgroundColor: '#0f1420',
    flexGrow: 1,
  },
  title: {
    color: '#ffffff',
    fontSize: 24,
    fontWeight: '700',
    marginBottom: 20,
  },
  question: {
    color: '#c8d3e4',
    fontSize: 16,
    fontWeight: '600',
    marginTop: 12,
    marginBottom: 8,
  },
  input: {
    backgroundColor: '#1a2232',
    borderWidth: 1,
    borderColor: '#2e3b52',
    color: '#ffffff',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  row: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  shiftButton: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#3c4b67',
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#1a2232',
  },
  shiftButtonActive: {
    borderColor: '#4b9cff',
    backgroundColor: '#1f3e6b',
  },
  shiftButtonText: {
    color: '#c8d3e4',
    fontWeight: '700',
    fontSize: 16,
  },
  shiftButtonTextActive: {
    color: '#ffffff',
  },
  preview: {
    backgroundColor: '#1a2232',
    color: '#dce6f6',
    borderRadius: 10,
    padding: 12,
    lineHeight: 22,
  },
  okButton: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#1f6b3a',
  },
  noButton: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: '#6b1f2e',
  },
  okButtonText: {
    color: '#ffffff',
    fontWeight: '700',
  },
  noButtonText: {
    color: '#ffffff',
    fontWeight: '700',
  },
  manualCard: {
    marginTop: 14,
    borderWidth: 1,
    borderColor: '#2e3b52',
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#151d2d',
    gap: 10,
  },
  manualTitle: {
    color: '#ffffff',
    fontWeight: '700',
    marginBottom: 2,
  },
  manualRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  manualLabel: {
    color: '#c8d3e4',
    fontSize: 12,
  },
  smallInput: {
    width: 46,
    textAlign: 'center',
    backgroundColor: '#1a2232',
    borderWidth: 1,
    borderColor: '#2e3b52',
    color: '#ffffff',
    borderRadius: 8,
    paddingVertical: 6,
  },
  saveButton: {
    marginTop: 24,
    borderRadius: 12,
    alignItems: 'center',
    paddingVertical: 14,
    backgroundColor: '#3387ff',
  },
  saveButtonText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 16,
  },
});
