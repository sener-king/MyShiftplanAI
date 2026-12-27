import { useCallback, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ImportPlanModal from '../../components/ImportPlanModal';
import { shiftCellColors } from '../../lib/designTokens';
import { DEFAULT_SHIFTS } from '../../lib/defaultShiftTypes';
import { ensurePreset2027Loaded } from '../../lib/presetShiftPlan2027';
import { loadShiftColors } from '../../lib/shiftColorsStorage';
import { getContrastTextColor } from '../../lib/shiftPlanLegibility';
import { hasShiftPlanForYear, type ShiftPlanMap } from '../../lib/shiftPlanStorage';
import { useAppTheme } from '../../lib/themeContext';
import { syncAndLoadVacations, type VacationEntry } from '../../lib/vacationSync';

const MONTHS = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];
const DAYS_SHORT = ['M', 'D', 'M', 'D', 'F', 'S', 'S'];
const WORKED_HOLIDAYS_2027 = new Set(['2027-01-01', '2027-03-29', '2027-05-06', '2027-05-27']);

function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function buildMonthCells(year: number, monthIndex: number): (number | null)[] {
  const firstDay = new Date(year, monthIndex, 1).getDay();
  const offset = firstDay === 0 ? 6 : firstDay - 1;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export default function FullYearOverviewScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const { width: screenWidth } = useWindowDimensions();
  const [year, setYear] = useState(2027);
  const [plan, setPlan] = useState<ShiftPlanMap>({});
  const [vacs, setVacs] = useState<VacationEntry[]>([]);
  const [shiftColors, setShiftColors] = useState<Record<string, string>>(shiftCellColors);
  const [showImportModal, setShowImportModal] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const [{ plan: loaded }, customColors, syncedVacs] = await Promise.all([
          ensurePreset2027Loaded(),
          loadShiftColors(),
          syncAndLoadVacations(),
        ]);
        setPlan(loaded);
        setShiftColors(customColors);
        setVacs(syncedVacs);
      })();
    }, [])
  );

  const cols = screenWidth >= 700 ? 4 : 3;
  const outerPad = 8;
  const cardGap = 6;
  const cardWidth = Math.floor((screenWidth - outerPad * 2 - cardGap * (cols - 1)) / cols);
  const miniCellSize = Math.floor((cardWidth - 10 - 6) / 7);
  const yearHasPlan = hasShiftPlanForYear(plan, year);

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
        <Text style={[styles.title, { color: colors.onSurface }]}>Jahresübersicht {year}</Text>
        <View style={styles.yearRow}>
          {[2027].map((y) => (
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

      {!yearHasPlan && (
        <View style={styles.missingPlanBox}>
          <Text style={[styles.missingPlanText, { color: colors.onSurfaceVariant }]}>
            Für {year} ist noch kein Schichtplan geladen.
          </Text>
          <TouchableOpacity
            style={[styles.uploadPlanBtn, { backgroundColor: colors.primary }]}
            onPress={() => setShowImportModal(true)}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Schichtplan hochladen"
          >
            <MaterialIcons name="file-upload" size={18} color={colors.onPrimary} />
            <Text style={[styles.uploadPlanBtnText, { color: colors.onPrimary }]}>
              Schichtplan hochladen
            </Text>
          </TouchableOpacity>
        </View>
      )}

      <ScrollView
        contentContainerStyle={[
          styles.gridWrap,
          { paddingHorizontal: outerPad, gap: cardGap },
        ]}
      >
        {MONTHS.map((mName, mIdx) => {
          const cells = buildMonthCells(year, mIdx);
          return (
            <TouchableOpacity
              key={mName}
              activeOpacity={0.85}
              onPress={() => router.replace(`/(calendar)/year-view?month=${mIdx}&year=${year}` as never)}
              style={[
                styles.monthCard,
                {
                  width: cardWidth,
                  backgroundColor: colors.surfaceContainer,
                  borderColor: colors.outlineVariant,
                },
              ]}
            >
              <Text style={[styles.monthTitle, { color: colors.primary }]}>{mName}</Text>
              <View style={styles.weekHead}>
                {DAYS_SHORT.map((d, i) => (
                  <Text
                    key={i}
                    style={[styles.weekHeadText, { width: miniCellSize, color: colors.onSurfaceVariant }]}
                  >
                    {d}
                  </Text>
                ))}
              </View>
              <View style={styles.miniGrid}>
                {cells.map((dayNum, cIdx) => {
                  if (!dayNum) {
                    return (
                      <View
                        key={`e-${mIdx}-${cIdx}`}
                        style={{ width: miniCellSize, height: miniCellSize, margin: 0.5 }}
                      />
                    );
                  }
                  const dateKey = `${year}-${pad(mIdx + 1)}-${pad(dayNum)}`;
                  const wd = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
                  const isVac =
                    wd >= 1 &&
                    wd <= 5 &&
                    vacs.some((v) => dateKey >= v.startDate && dateKey <= v.endDate);
                  const rawCode = yearHasPlan ? plan[dateKey] || 'FREE' : '';
                  const code = isVac && rawCode !== 'TU' ? 'VACATION' : rawCode;
                  const meta = DEFAULT_SHIFTS[code] || DEFAULT_SHIFTS.FREE;
                  const bg =
                    yearHasPlan || isVac
                      ? shiftColors[code] || meta.color
                      : colors.surfaceContainerHigh;
                  const fg =
                    yearHasPlan || isVac ? getContrastTextColor(bg) : colors.onSurfaceVariant;
                  const isHoliday =
                    yearHasPlan && (rawCode === 'HOLIDAY' || WORKED_HOLIDAYS_2027.has(dateKey));
                  return (
                    <View
                      key={dateKey}
                      style={[
                        styles.miniCell,
                        {
                          width: miniCellSize,
                          height: miniCellSize,
                          backgroundColor: bg,
                        },
                        isHoliday && styles.miniHoliday,
                      ]}
                    >
                      <Text style={[styles.miniDayText, { color: fg }]}>{dayNum}</Text>
                    </View>
                  );
                })}
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <ImportPlanModal
        visible={showImportModal}
        onClose={() => setShowImportModal(false)}
        year={year}
        onApplied={() => {
          setShowImportModal(false);
          void (async () => {
            const [{ plan: loaded }, customColors] = await Promise.all([
              ensurePreset2027Loaded(),
              loadShiftColors(),
            ]);
            setPlan(loaded);
            setShiftColors(customColors);
          })();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  backBtn: { padding: 4 },
  title: { flex: 1, fontSize: 18, fontWeight: '800' },
  yearRow: { flexDirection: 'row', gap: 6 },
  yearPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
  },
  yearPillText: { fontSize: 12, fontWeight: '700' },
  missingPlanBox: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 4,
    flexShrink: 0,
  },
  missingPlanText: { fontSize: 13, fontWeight: '600' },
  uploadPlanBtn: {
    marginTop: 10,
    borderRadius: 10,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  uploadPlanBtnText: { fontWeight: '800', fontSize: 14 },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingVertical: 10,
    paddingBottom: 30,
  },
  monthCard: {
    borderRadius: 10,
    padding: 5,
    borderWidth: 1,
  },
  monthTitle: {
    fontSize: 11,
    fontWeight: '800',
    marginBottom: 3,
    textAlign: 'center',
  },
  weekHead: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginBottom: 2,
  },
  weekHeadText: {
    fontSize: 7,
    fontWeight: '700',
    textAlign: 'center',
    marginHorizontal: 0.5,
  },
  miniGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  miniCell: {
    margin: 0.5,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniHoliday: {
    borderWidth: 1,
    borderColor: '#E11D48',
  },
  miniDayText: {
    fontSize: 7,
    fontWeight: '800',
  },
});
