import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ensurePreset2027Loaded } from '../../lib/presetShiftPlan2027';
import { hasShiftPlanForYear, type ShiftPlanMap } from '../../lib/shiftPlanStorage';
import { useAppTheme } from '../../lib/themeContext';

const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

export default function ShiftStatsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const [plan, setPlan] = useState<ShiftPlanMap>({});
  const [year, setYear] = useState(2026);

  useFocusEffect(
    useCallback(() => {
      void ensurePreset2027Loaded().then(({ plan: loaded }) => setPlan(loaded));
    }, [])
  );

  const summary = useMemo(() => {
    const counts = {
      F: 0,
      S: 0,
      N: 0,
      FREE: 0,
      HOLIDAY: 0,
      AZV: 0,
      VACATION: 0,
      K: 0,
      MINUS: 0,
      PLUS: 0,
      weekdayFree: 0,
      weekendFree: 0,
    };
    const byMonth = Array.from({ length: 12 }, () => ({
      F: 0,
      S: 0,
      N: 0,
      FREE: 0,
      HOLIDAY: 0,
      AZV: 0,
    }));
    for (const [dateKey, code] of Object.entries(plan)) {
      if (!dateKey.startsWith(`${year}-`)) continue;
      const m = Number.parseInt(dateKey.slice(5, 7), 10) - 1;
      if (m < 0 || m > 11) continue;
      if (code in counts) {
        counts[code as keyof typeof counts]++;
      }
      if (code === 'FREE') {
        const wd = new Date(dateKey + 'T12:00:00Z').getUTCDay();
        if (wd >= 1 && wd <= 5) counts.weekdayFree++;
        else counts.weekendFree++;
      }
      if (
        code === 'F' ||
        code === 'S' ||
        code === 'N' ||
        code === 'FREE' ||
        code === 'HOLIDAY' ||
        code === 'AZV'
      ) {
        byMonth[m][code]++;
      }
    }
    const workDays = counts.F + counts.S + counts.N;
    return { counts, byMonth, workDays, hours: workDays * 8 };
  }, [plan, year]);

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderColor: colors.outlineVariant }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={colors.primary} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.onSurface }]}>Schicht-Statistik {year}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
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

        {!hasShiftPlanForYear(plan, year) && (
          <Text style={{ color: colors.onSurfaceVariant, marginBottom: 12 }}>
            Für {year} ist noch kein Schichtplan geladen.
          </Text>
        )}

        <View
          style={[
            styles.kpiCard,
            { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
          ]}
        >
          <View style={styles.kpiBox}>
            <Text style={[styles.kpiNum, { color: colors.onSurface }]}>{summary.workDays}</Text>
            <Text style={[styles.kpiLbl, { color: colors.onSurfaceVariant }]}>Arbeitstage</Text>
          </View>
          <View style={styles.kpiBox}>
            <Text style={[styles.kpiNum, { color: colors.onSurface }]}>{summary.hours} h</Text>
            <Text style={[styles.kpiLbl, { color: colors.onSurfaceVariant }]}>Sollstunden</Text>
          </View>
          <View style={styles.kpiBox}>
            <Text style={[styles.kpiNum, { color: colors.primary }]}>{summary.counts.AZV}</Text>
            <Text style={[styles.kpiLbl, { color: colors.onSurfaceVariant }]}>AZV-Tage</Text>
          </View>
          <View style={styles.kpiBox}>
            <Text style={[styles.kpiNum, { color: colors.onSurface }]}>{summary.counts.FREE}</Text>
            <Text style={[styles.kpiLbl, { color: colors.onSurfaceVariant }]}>Frei</Text>
          </View>
        </View>

        <View
          style={[
            styles.breakdownCard,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
          ]}
        >
          <Text style={[styles.cardTitle, { color: colors.primary }]}>Jahresverteilung</Text>
          <Text style={[styles.line, { color: colors.onSurface }]}>
            Frühschicht (F): {summary.counts.F} Tage ({summary.counts.F * 8} h)
          </Text>
          <Text style={[styles.line, { color: colors.onSurface }]}>
            Spätschicht (S): {summary.counts.S} Tage ({summary.counts.S * 8} h)
          </Text>
          <Text style={[styles.line, { color: colors.onSurface }]}>
            Nachtschicht (N): {summary.counts.N} Tage ({summary.counts.N * 8} h)
          </Text>
          <Text style={[styles.line, { color: colors.onSurface }]}>
            AZV (Arbeitszeitverkürzung): {summary.counts.AZV} Tage ({summary.counts.AZV * 8} h)
          </Text>
          <Text style={[styles.line, { color: colors.onSurface }]}>
            Arbeitsfreie Werktage (Mo–Fr): {summary.counts.weekdayFree} Tage
          </Text>
          <Text style={[styles.line, { color: colors.onSurface }]}>
            Freie Wochenendtage (Sa/So): {summary.counts.weekendFree} Tage
          </Text>
          <Text style={[styles.line, { color: colors.onSurface }]}>
            Feiertage (ohne Schicht): {summary.counts.HOLIDAY} Tage
          </Text>
          {summary.counts.VACATION > 0 && (
            <Text style={[styles.line, { color: colors.onSurface }]}>
              Urlaub: {summary.counts.VACATION} Tage
            </Text>
          )}
          {summary.counts.K > 0 && (
            <Text style={[styles.line, { color: colors.onSurface }]}>
              Krank: {summary.counts.K} Tage
            </Text>
          )}
          {summary.counts.MINUS > 0 && (
            <Text style={[styles.line, { color: colors.onSurface }]}>
              Minusstunden-Abbau (M-): {summary.counts.MINUS} Tage
            </Text>
          )}
          {summary.counts.PLUS > 0 && (
            <Text style={[styles.line, { color: colors.onSurface }]}>
              Plusstunden-Aufbau (M+): {summary.counts.PLUS} Tage
            </Text>
          )}
        </View>

        <Text style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}>Monatsübersicht</Text>
        {summary.byMonth.map((m, idx) => (
          <View
            key={MONTHS[idx]}
            style={[styles.monthRow, { backgroundColor: colors.surfaceContainer }]}
          >
            <Text style={[styles.monthName, { color: colors.onSurface }]}>{MONTHS[idx]}</Text>
            <Text style={[styles.monthVal, { color: colors.onSurface }]}>F {m.F}</Text>
            <Text style={[styles.monthVal, { color: colors.onSurface }]}>S {m.S}</Text>
            <Text style={[styles.monthVal, { color: colors.onSurface }]}>N {m.N}</Text>
            <Text style={[styles.monthVal, { color: colors.primary }]}>AZV {m.AZV}</Text>
            <Text style={[styles.monthValMuted, { color: colors.onSurfaceVariant }]}>
              FT {m.HOLIDAY}
            </Text>
          </View>
        ))}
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
  yearRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  yearPill: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  yearPillText: { fontSize: 13, fontWeight: '700' },
  kpiCard: {
    flexDirection: 'row',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
  },
  kpiBox: { flex: 1, alignItems: 'center' },
  kpiNum: { fontSize: 20, fontWeight: '800' },
  kpiLbl: { fontSize: 11, marginTop: 2 },
  breakdownCard: {
    borderRadius: 14,
    padding: 14,
    marginBottom: 18,
    borderWidth: 1,
  },
  cardTitle: { fontSize: 14, fontWeight: '700', marginBottom: 8 },
  line: { fontSize: 14, marginBottom: 4 },
  sectionTitle: { fontSize: 13, fontWeight: '700', marginBottom: 8 },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  monthName: { width: 42, fontSize: 13, fontWeight: '700' },
  monthVal: { flex: 1, fontSize: 12, fontWeight: '600' },
  monthValMuted: { width: 42, fontSize: 12, textAlign: 'right' },
});
