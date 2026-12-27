import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { palette } from '../../lib/designTokens';
import { ensurePreset2027Loaded } from '../../lib/presetShiftPlan2027';
import { DEFAULT_SALARY_CONFIG, estimateMonthlyGross, type SalaryConfig } from '../../lib/salaryCore';
import { formatEuro } from '../../lib/salaryUtils';
import type { ShiftPlanMap } from '../../lib/shiftPlanStorage';

const MONTHS = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

export default function SalaryCheckScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [plan, setPlan] = useState<ShiftPlanMap>({});
  const [config, setConfig] = useState<SalaryConfig>(DEFAULT_SALARY_CONFIG);
  const [selectedMonth, setSelectedMonth] = useState(1);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const { plan: loaded } = await ensurePreset2027Loaded();
        setPlan(loaded);
        const raw = await AsyncStorage.getItem('@salary_config');
        if (raw) {
          try {
            setConfig({ ...DEFAULT_SALARY_CONFIG, ...JSON.parse(raw) });
          } catch {
            /* ignore */
          }
        }
      })();
    }, [])
  );

  const monthResult = useMemo(() => {
    const prefix = `2027-${String(selectedMonth).padStart(2, '0')}-`;
    const workCodes = new Set(['F', 'S', 'N', 'TAG', 'MA']);
    const workedHolidays = new Set(['2027-03-29', '2027-05-06', '2027-05-27']);
    const counts = { F: 0, S: 0, N: 0, HOLIDAY: 0, sundayShifts: 0, holidayWorkShifts: 0 };
    for (const [k, v] of Object.entries(plan)) {
      if (!k.startsWith(prefix)) continue;
      if (v === 'F' || v === 'S' || v === 'N' || v === 'HOLIDAY') counts[v]++;
      if (!workCodes.has(v)) continue;
      const isHolidayWork = workedHolidays.has(k);
      const isSunday = new Date(`${k}T12:00:00`).getDay() === 0;
      if (isHolidayWork) counts.holidayWorkShifts++;
      else if (isSunday) counts.sundayShifts++;
    }
    return { counts, ...estimateMonthlyGross(counts, config, selectedMonth) };
  }, [plan, config, selectedMonth]);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={palette.primary} />
        </TouchableOpacity>
        <Text style={styles.title}>Gehaltsvorschau 2027</Text>
        <TouchableOpacity onPress={() => router.push('/(salary)/setup')}>
          <MaterialIcons name="tune" size={22} color={palette.primary} />
        </TouchableOpacity>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.monthStrip}>
        {MONTHS.map((name, idx) => (
          <TouchableOpacity
            key={name}
            style={[styles.chip, selectedMonth === idx + 1 && styles.chipActive]}
            onPress={() => setSelectedMonth(idx + 1)}
          >
            <Text style={[styles.chipText, selectedMonth === idx + 1 && styles.chipTextActive]}>
              {name.slice(0, 3)}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{MONTHS[selectedMonth - 1]} 2027</Text>
          <Text style={styles.sub}>
            Schichten: {monthResult.counts.F} F • {monthResult.counts.S} S • {monthResult.counts.N} N
          </Text>
          <View style={styles.row}>
            <Text style={styles.lbl}>Grundlohn ({config.stundenlohn.toFixed(2)} €/h)</Text>
            <Text style={styles.val}>{formatEuro(monthResult.basePay)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.lbl}>Schichtzuschläge</Text>
            <Text style={styles.val}>{formatEuro(monthResult.shiftBonus)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.lbl}>davon Sonntag ({monthResult.counts.sundayShifts})</Text>
            <Text style={styles.val}>{formatEuro(monthResult.sundayBonus)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.lbl}>davon Feiertag ({monthResult.counts.holidayWorkShifts})</Text>
            <Text style={styles.val}>{formatEuro(monthResult.holidayBonus)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.lbl}>Sonderzahlungen</Text>
            <Text style={styles.val}>{formatEuro(monthResult.specialPay)}</Text>
          </View>
          <View style={[styles.row, styles.totalRow]}>
            <Text style={styles.totalLbl}>Brutto (geschätzt)</Text>
            <Text style={styles.totalVal}>{formatEuro(monthResult.grossTotal)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.lbl}>Netto (Richtwert)</Text>
            <Text style={[styles.val, { color: palette.success }]}>
              {formatEuro(monthResult.netEstimate)}
            </Text>
          </View>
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
  title: { flex: 1, fontSize: 18, fontWeight: '800', color: palette.onSurface },
  monthStrip: { maxHeight: 48, paddingHorizontal: 12, marginTop: 10 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginRight: 6,
    borderRadius: 10,
    backgroundColor: palette.surfaceContainer,
  },
  chipActive: { backgroundColor: palette.primary },
  chipText: { fontSize: 13, fontWeight: '700', color: palette.onSurfaceVariant },
  chipTextActive: { color: palette.onPrimary },
  scroll: { padding: 16 },
  card: {
    backgroundColor: palette.surfaceContainerHigh,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  cardTitle: { fontSize: 18, fontWeight: '800', color: palette.onSurface },
  sub: { fontSize: 12, color: palette.onSurfaceVariant, marginTop: 4, marginBottom: 14 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 },
  lbl: { fontSize: 14, color: palette.onSurfaceVariant },
  val: { fontSize: 14, fontWeight: '700', color: palette.onSurface },
  totalRow: {
    borderTopWidth: 1,
    borderColor: palette.outlineVariant,
    marginTop: 6,
    paddingTop: 12,
  },
  totalLbl: { fontSize: 15, fontWeight: '800', color: palette.onSurface },
  totalVal: { fontSize: 16, fontWeight: '800', color: palette.primary },
});
