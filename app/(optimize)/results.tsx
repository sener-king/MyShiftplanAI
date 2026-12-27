import { useCallback, useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { loadHolidayRegion, type HolidayRegionConfig } from '../../lib/holidayRegion';
import { ensurePreset2027Loaded } from '../../lib/presetShiftPlan2027';
import type { ShiftPlanMap } from '../../lib/shiftPlanStorage';
import { useAppTheme } from '../../lib/themeContext';
import { computeBestVacationWindows, type VacationOpportunity } from '../../lib/vacationOptimizer';

function fmtDe(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

export default function OptimizeResultsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const [year, setYear] = useState(2027);
  const [maxDaysFilter, setMaxDaysFilter] = useState<3 | 5>(5);
  const [plan, setPlan] = useState<ShiftPlanMap>({});
  const [region, setRegion] = useState<HolidayRegionConfig | null>(null);

  useFocusEffect(
    useCallback(() => {
      void Promise.all([ensurePreset2027Loaded(), loadHolidayRegion()]).then(
        ([{ plan: loaded }, reg]) => {
          setPlan(loaded);
          setRegion(reg);
        }
      );
    }, [])
  );

  const opportunities = useMemo(
    () => computeBestVacationWindows(plan, year, maxDaysFilter, region),
    [plan, year, maxDaysFilter, region]
  );

  async function addAsVacation(item: VacationOpportunity) {
    try {
      const raw = await AsyncStorage.getItem('@vacations');
      const list: { startDate: string; endDate: string; title?: string }[] = raw
        ? JSON.parse(raw)
        : [];
      const exists = list.some(
        (v) => v.startDate === item.vacationStart && v.endDate === item.vacationEnd
      );
      if (exists) {
        Alert.alert('Hinweis', 'Dieser Urlaub ist bereits eingetragen.');
        return;
      }
      list.push({
        startDate: item.vacationStart,
        endDate: item.vacationEnd,
        title: item.title,
      });
      await AsyncStorage.setItem('@vacations', JSON.stringify(list));
      Alert.alert(
        'Urlaub gespeichert',
        `${item.title} (${fmtDe(item.vacationStart)} – ${fmtDe(item.vacationEnd)}) wurde eingetragen.`
      );
    } catch {
      Alert.alert('Fehler', 'Urlaub konnte nicht gespeichert werden.');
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
        <Text style={[styles.title, { color: colors.onSurface }]}>Beste Urlaubstage {year}</Text>
        <View style={styles.yearRow}>
          {[2026, 2027].map((y) => (
            <TouchableOpacity
              key={y}
              style={[
                styles.yearPill,
                { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
                year === y && { backgroundColor: colors.primary, borderColor: colors.primary },
              ]}
              onPress={() => setYear(y)}
            >
              <Text
                style={[
                  styles.yearPillText,
                  { color: colors.onSurfaceVariant },
                  year === y && { color: colors.onPrimary },
                ]}
              >
                {y}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <View style={styles.filterRow}>
        <TouchableOpacity
          style={[
            styles.filterBtn,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
            maxDaysFilter === 3 && { backgroundColor: colors.primary, borderColor: colors.primary },
          ]}
          onPress={() => setMaxDaysFilter(3)}
        >
          <Text
            style={[
              styles.filterText,
              { color: colors.onSurfaceVariant },
              maxDaysFilter === 3 && { color: colors.onPrimary },
            ]}
          >
            Kurzurlaub (1–3 Tage)
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.filterBtn,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
            maxDaysFilter === 5 && { backgroundColor: colors.primary, borderColor: colors.primary },
          ]}
          onPress={() => setMaxDaysFilter(5)}
        >
          <Text
            style={[
              styles.filterText,
              { color: colors.onSurfaceVariant },
              maxDaysFilter === 5 && { color: colors.onPrimary },
            ]}
          >
            Alle (1–5 Tage)
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={[styles.subtitle, { color: colors.onSurfaceVariant }]}>
          Berechnet direkt aus deinem aktiven Schichtplan {year} inkl. Feiertage & Freischichten:
        </Text>

        {opportunities.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
            ]}
          >
            <Text style={[styles.emptyText, { color: colors.onSurfaceVariant }]}>
              Für {year} ist noch kein Schichtplan hinterlegt.
            </Text>
          </View>
        ) : (
          opportunities.map((item) => (
            <View
              key={item.id}
              style={[
                styles.card,
                { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
              ]}
            >
              <View style={styles.cardTop}>
                <Text style={[styles.cardTitle, { color: colors.primary }]}>{item.title}</Text>
                <View style={[styles.effBadge, { backgroundColor: colors.surfaceContainer }]}>
                  <Text style={[styles.effText, { color: colors.success }]}>
                    {item.efficiency.toFixed(1)}×
                  </Text>
                </View>
              </View>

              <Text style={[styles.headline, { color: colors.onSurface }]}>
                {item.vacationDays} {item.vacationDays === 1 ? 'Tag' : 'Tage'} Urlaub →{' '}
                {item.totalFreeDays} Tage frei
              </Text>

              <Text style={[styles.detail, { color: colors.onSurfaceVariant }]}>
                Urlaub nehmen: {fmtDe(item.vacationStart)} – {fmtDe(item.vacationEnd)} (
                {item.replacedShifts})
              </Text>
              <Text style={[styles.detail, { color: colors.onSurface }]}>
                Freier Zeitraum gesamt: {fmtDe(item.freeStart)} – {fmtDe(item.freeEnd)}
              </Text>

              <TouchableOpacity
                style={[styles.applyBtn, { backgroundColor: colors.primary }]}
                onPress={() => void addAsVacation(item)}
              >
                <MaterialIcons name="add-circle-outline" size={16} color={colors.onPrimary} />
                <Text style={[styles.applyBtnText, { color: colors.onPrimary }]}>
                  Als Urlaub eintragen
                </Text>
              </TouchableOpacity>
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderBottomWidth: 1,
    gap: 8,
  },
  backBtn: { padding: 4 },
  title: { flex: 1, fontSize: 17, fontWeight: '800' },
  yearRow: { flexDirection: 'row', gap: 6 },
  yearPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
  },
  yearPillText: { fontSize: 12, fontWeight: '700' },
  filterRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingTop: 10 },
  filterBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
  },
  filterText: { fontSize: 12, fontWeight: '700' },
  scroll: { padding: 14, paddingBottom: 40 },
  subtitle: { fontSize: 12, marginBottom: 12, lineHeight: 18 },
  emptyCard: {
    borderRadius: 14,
    padding: 20,
    borderWidth: 1,
    alignItems: 'center',
  },
  emptyText: { fontSize: 14 },
  card: {
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 14, fontWeight: '800' },
  effBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  effText: { fontSize: 12, fontWeight: '800' },
  headline: { fontSize: 18, fontWeight: '800', marginTop: 4, marginBottom: 6 },
  detail: { fontSize: 12, lineHeight: 18 },
  applyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
    paddingVertical: 10,
    marginTop: 10,
  },
  applyBtnText: { fontSize: 13, fontWeight: '700' },
});
