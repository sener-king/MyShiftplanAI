import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IS_STORE_RELEASE, STORAGE_ONBOARDING_SEEN } from '../../lib/appMode';
import ImportPlanModal from '../../components/ImportPlanModal';
import { OnboardingTutorial } from '../../components/OnboardingTutorial';
import { palette, shiftCellColors } from '../../lib/designTokens';
import { DEFAULT_SHIFTS } from '../../lib/defaultShiftTypes';
import { loadOvertimeMap, saveOvertimeEntry, type OvertimeMap } from '../../lib/overtimeStorage';
import { ensurePreset2027Loaded, loadPreset2027Plan } from '../../lib/presetShiftPlan2027';
import {
  COLOR_SWATCHES,
  loadShiftColors,
  resetShiftColors,
  saveShiftColor,
} from '../../lib/shiftColorsStorage';
import { getContrastTextColor } from '../../lib/shiftPlanLegibility';
import { hasShiftPlanForYear, STORAGE_SHIFT_PLAN, type ShiftPlanMap } from '../../lib/shiftPlanStorage';
import { useAppTheme } from '../../lib/themeContext';
import { syncAndLoadVacations } from '../../lib/vacationSync';

const MONTHS = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];
const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const SHIFT_MODAL_ROWS = [
  ['F', 'S', 'N', 'MINUS', 'PLUS'],
  ['AZV', 'FREE', 'WE', 'VACATION', 'HOLIDAY'],
  ['MA', 'BDAY', 'K', 'TU'],
];
const MODAL_LABELS: Record<string, string> = {
  MINUS: 'M- Abbau',
  PLUS: 'M+ Aufbau',
};

const HOLIDAY_NAMES_2027: Record<string, string> = {
  '2027-01-01': 'Neujahr',
  '2027-03-26': 'Karfreitag',
  '2027-03-28': 'Ostersonntag',
  '2027-03-29': 'Ostermontag',
  '2027-05-01': 'Tag der Arbeit',
  '2027-05-06': 'Christi Himmelfahrt',
  '2027-05-16': 'Pfingstsonntag',
  '2027-05-17': 'Pfingstmontag',
  '2027-05-27': 'Fronleichnam',
  '2027-10-03': 'Tag der Deutschen Einheit',
  '2027-11-01': 'Allerheiligen',
  '2027-12-25': '1. Weihnachtstag',
  '2027-12-26': '2. Weihnachtstag',
};
const WORKED_HOLIDAYS_2027 = new Set(['2027-01-01', '2027-03-29', '2027-05-06', '2027-05-27']);

type Vacation = { startDate: string; endDate: string; title?: string };

function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

function buildMonthWeeks(
  year: number,
  monthIndex: number
): { kw: number; days: (number | null)[] }[] {
  const firstDay = new Date(year, monthIndex, 1).getDay();
  const offset = firstDay === 0 ? 6 : firstDay - 1;
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const weeks: { kw: number; days: (number | null)[] }[] = [];
  for (let i = 0; i < cells.length; i += 7) {
    const row = cells.slice(i, i + 7);
    const sampleDay = row.find((d): d is number => d !== null) ?? 1;
    const kw = getIsoWeek(new Date(year, monthIndex, sampleDay));
    weeks.push({ kw, days: row });
  }
  return weeks;
}

function todayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function shiftLabel(code: string | undefined): string {
  if (!code) return 'Kein Eintrag';
  return DEFAULT_SHIFTS[code]?.name || code;
}

function getIsoWeek(date: Date): number {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  return Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

export default function YearView() {
  const router = useRouter();
  const params = useLocalSearchParams<{ month?: string; year?: string }>();
  const insets = useSafeAreaInsets();
  const { mode, colors, toggleMode } = useAppTheme();
  const { width: screenWidth } = useWindowDimensions();
  const monthStripRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const initialMonth =
    params.month !== undefined && Number.isFinite(Number(params.month))
      ? Math.min(11, Math.max(0, Number(params.month)))
      : 0;
  const initialYear =
    params.year !== undefined && Number.isFinite(Number(params.year)) ? Number(params.year) : 2027;

  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);

  useEffect(() => {
    if (params.month !== undefined && Number.isFinite(Number(params.month))) {
      const m = Math.min(11, Math.max(0, Number(params.month)));
      setMonth(m);
    }
    if (params.year !== undefined && Number.isFinite(Number(params.year))) {
      setYear(Number(params.year));
    }
  }, [params.month, params.year]);
  const [plan, setPlan] = useState<ShiftPlanMap>({});
  const [overtimeMap, setOvertimeMap] = useState<OvertimeMap>({});
  const [shiftColors, setShiftColors] = useState<Record<string, string>>(shiftCellColors);
  const [vacs, setVacs] = useState<Vacation[]>([]);
  const [group, setGroup] = useState('3R6C 02');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [paintShift, setPaintShift] = useState<string | null>(null);
  const [paintSelectMode, setPaintSelectMode] = useState(false);
  const [colorEditMode, setColorEditMode] = useState(false);
  const [colorTargetCode, setColorTargetCode] = useState<string | null>(null);
  const gridOriginRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const weeksContainerRef = useRef<Record<number, ComponentRef<typeof View> | null>>({});
  const activePaintPlanRef = useRef<ShiftPlanMap>(plan);
  activePaintPlanRef.current = plan;
  const paintShiftRef = useRef<string | null>(paintShift);
  paintShiftRef.current = paintShift;
  const yearRef = useRef<number>(year);
  yearRef.current = year;
  const activeMonthRef = useRef<number>(month);
  activeMonthRef.current = month;
  const [otHoursInput, setOtHoursInput] = useState('');
  const [otNoteInput, setOtNoteInput] = useState('');

  const loadAll = useCallback(async () => {
    const [{ plan: loaded }, ot, colors] = await Promise.all([
      ensurePreset2027Loaded(),
      loadOvertimeMap(),
      loadShiftColors(),
    ]);
    setPlan(loaded);
    setOvertimeMap(ot);
    setShiftColors(colors);
    const g = await AsyncStorage.getItem('@shift_group');
    if (g) setGroup(g);
    else if (IS_STORE_RELEASE) setGroup('Mein Plan');
    if (IS_STORE_RELEASE) {
      const seen = await AsyncStorage.getItem(STORAGE_ONBOARDING_SEEN);
      if (!seen) setShowOnboarding(true);
    }
    const vRaw = await AsyncStorage.getItem('@vacations');
    if (vRaw) {
      try {
        setVacs(JSON.parse(vRaw));
      } catch {
        setVacs([]);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadAll();
    }, [loadAll])
  );

  const yearHasPlan = useMemo(() => hasShiftPlanForYear(plan, year), [plan, year]);

  const todayInfo = useMemo(() => {
    const today = todayKey();
    const todayCode = plan[today];
    if (todayCode) {
      return {
        dateKey: today,
        title: `Heute (${today})`,
        detail: shiftLabel(todayCode),
      };
    }
    const nextKey = Object.keys(plan)
      .filter((key) => key >= today)
      .sort()[0];
    if (!nextKey) {
      return {
        dateKey: today,
        title: `Heute (${today})`,
        detail: 'Kein weiterer Planeintrag',
      };
    }
    return {
      dateKey: nextKey,
      title: `Heute (${today}) · kein Eintrag`,
      detail: `Nächste Schicht: ${nextKey} · ${shiftLabel(plan[nextKey])}`,
    };
  }, [plan]);

  const monthStats = useMemo(() => {
    const prefix = `${year}-${pad(month + 1)}-`;
    const counts = { F: 0, S: 0, N: 0, FREE: 0, HOLIDAY: 0, AZV: 0, MINUS: 0, PLUS: 0 };
    for (const [k, v] of Object.entries(plan)) {
      if (!k.startsWith(prefix)) continue;
      if (v === 'F') counts.F++;
      else if (v === 'S') counts.S++;
      else if (v === 'N') counts.N++;
      else if (v === 'HOLIDAY') counts.HOLIDAY++;
      else if (v === 'AZV') counts.AZV++;
      else if (v === 'MINUS') counts.MINUS++;
      else if (v === 'PLUS') counts.PLUS++;
      else if (v === 'FREE') counts.FREE++;
    }
    return counts;
  }, [plan, year, month]);

  function selectMonth(idx: number) {
    setMonth(idx);
    monthStripRef.current?.scrollTo({ x: Math.max(0, idx * 78 - screenWidth / 3), animated: true });
  }

  async function saveShiftForDate(dateKey: string, code: string) {
    const prevCode = plan[dateKey];
    const next = { ...plan, [dateKey]: code };
    setPlan(next);
    await AsyncStorage.setItem(STORAGE_SHIFT_PLAN, JSON.stringify(next));
    if (
      code === 'VACATION' ||
      code === 'TU' ||
      prevCode === 'VACATION' ||
      prevCode === 'TU'
    ) {
      const synced = await syncAndLoadVacations(next);
      setVacs(synced);
    }
    setShowModal(false);
    setSelectedDate(null);
  }

  async function deleteShiftForDate(dateKey: string) {
    const prevCode = plan[dateKey];
    const next = { ...plan };
    delete next[dateKey];
    setPlan(next);
    await AsyncStorage.setItem(STORAGE_SHIFT_PLAN, JSON.stringify(next));
    if (prevCode === 'VACATION' || prevCode === 'TU') {
      const synced = await syncAndLoadVacations(next);
      setVacs(synced);
    }
    setShowModal(false);
    setSelectedDate(null);
  }

  function openDayModal(dateKey: string) {
    const existingOt = overtimeMap[dateKey];
    setOtHoursInput(existingOt ? String(existingOt.hours) : '');
    setOtNoteInput(existingOt?.note || '');
    setColorEditMode(false);
    setPaintSelectMode(false);
    setColorTargetCode(null);
    setSelectedDate(dateKey);
    setShowModal(true);
  }

  async function handlePickColor(hex: string) {
    if (!colorTargetCode) return;
    const next = await saveShiftColor(colorTargetCode, hex);
    setShiftColors(next);
  }

  async function handleResetColors() {
    const next = await resetShiftColors();
    setShiftColors(next);
  }

  async function handleSaveOvertime(hoursValue?: number) {
    if (!selectedDate) return;
    const parsed =
      typeof hoursValue === 'number'
        ? hoursValue
        : Number.parseFloat(otHoursInput.replace(',', '.'));
    const next = await saveOvertimeEntry(
      selectedDate,
      Number.isFinite(parsed) ? parsed : 0,
      otNoteInput
    );
    setOvertimeMap(next);
    setShowModal(false);
    setSelectedDate(null);
  }

  function onDatePress(dateKey: string) {
    if (paintShift) {
      void saveShiftForDate(dateKey, paintShift);
      return;
    }
    const vacHit = vacs.find((v) => dateKey >= v.startDate && dateKey <= v.endDate);
    if (vacHit) {
      const msg = `Am ${dateKey} ist Urlaub (${vacHit.title || 'Urlaub'}) hinterlegt. Trotzdem ändern?`;
      if (Platform.OS === 'web') {
        if (typeof window !== 'undefined' && window.confirm(msg)) {
          openDayModal(dateKey);
        }
        return;
      }
      Alert.alert(
        'Urlaub eingetragen',
        msg,
        [
          { text: 'Abbrechen', style: 'cancel' },
          {
            text: 'Ändern',
            onPress: () => openDayModal(dateKey),
          },
        ]
      );
      return;
    }
    openDayModal(dateKey);
  }

  const horizontalPadding = 8;
  const kwColWidth = 28;
  const cellGap = 4;
  const cellSize = Math.floor((screenWidth - horizontalPadding * 2 - kwColWidth - cellGap * 7) / 7);
  const cellHeight = cellSize * 1.15;

  function applyPaintAtPoint(pageX: number, pageY: number, monthIndex: number) {
    const activeShift = paintShiftRef.current;
    if (!activeShift) return;
    const activeYear = yearRef.current;
    const weeks = buildMonthWeeks(activeYear, monthIndex);
    const relX = pageX - gridOriginRef.current.x - kwColWidth - cellGap;
    const relY = pageY - gridOriginRef.current.y;
    const col = Math.floor(relX / (cellSize + cellGap));
    const row = Math.floor(relY / (cellHeight + 4));
    if (col < 0 || col > 6 || row < 0 || row >= weeks.length) return;
    const dayNum = weeks[row]?.days[col];
    if (!dayNum) return;
    const dateKey = `${activeYear}-${pad(monthIndex + 1)}-${pad(dayNum)}`;
    if (activePaintPlanRef.current[dateKey] === activeShift) return;
    const next = { ...activePaintPlanRef.current, [dateKey]: activeShift };
    activePaintPlanRef.current = next;
    setPlan(next);
  }

  const paintPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => paintShiftRef.current !== null,
      onStartShouldSetPanResponderCapture: () => paintShiftRef.current !== null,
      onMoveShouldSetPanResponder: () => paintShiftRef.current !== null,
      onMoveShouldSetPanResponderCapture: () => paintShiftRef.current !== null,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        const { pageX, pageY } = evt.nativeEvent;
        const mIdx = activeMonthRef.current;
        const container = weeksContainerRef.current[mIdx];
        if (container && typeof container.measureInWindow === 'function') {
          container.measureInWindow((x, y) => {
            gridOriginRef.current = { x, y };
            applyPaintAtPoint(pageX, pageY, mIdx);
          });
        } else {
          applyPaintAtPoint(pageX, pageY, mIdx);
        }
      },
      onPanResponderMove: (evt) => {
        applyPaintAtPoint(evt.nativeEvent.pageX, evt.nativeEvent.pageY, activeMonthRef.current);
      },
      onPanResponderRelease: () => {
        if (paintShiftRef.current) {
          const nextPlan = activePaintPlanRef.current;
          void AsyncStorage.setItem(STORAGE_SHIFT_PLAN, JSON.stringify(nextPlan));
          if (paintShiftRef.current === 'VACATION' || paintShiftRef.current === 'TU') {
            void syncAndLoadVacations(nextPlan).then(setVacs);
          }
        }
      },
      onPanResponderTerminate: () => {
        if (paintShiftRef.current) {
          const nextPlan = activePaintPlanRef.current;
          void AsyncStorage.setItem(STORAGE_SHIFT_PLAN, JSON.stringify(nextPlan));
          if (paintShiftRef.current === 'VACATION' || paintShiftRef.current === 'TU') {
            void syncAndLoadVacations(nextPlan).then(setVacs);
          }
        }
      },
    })
  ).current;

  const swipePanResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, g) =>
        paintShiftRef.current === null && Math.abs(g.dx) > 24 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderRelease: (_evt, g) => {
        if (paintShiftRef.current !== null) return;
        const cur = activeMonthRef.current;
        if (g.dx < -45 && cur < 11) {
          const next = cur + 1;
          setMonth(next);
          monthStripRef.current?.scrollTo({ x: Math.max(0, next * 78 - screenWidth / 3), animated: true });
        } else if (g.dx > 45 && cur > 0) {
          const next = cur - 1;
          setMonth(next);
          monthStripRef.current?.scrollTo({ x: Math.max(0, next * 78 - screenWidth / 3), animated: true });
        }
      },
    })
  ).current;

  function renderMonthPage({ item: monthIndex }: { item: number }) {
    const weeks = buildMonthWeeks(year, monthIndex);

    return (
      <ScrollView
        style={{ width: screenWidth, flex: 1 }}
        contentContainerStyle={[styles.pageScroll, { paddingHorizontal: horizontalPadding }]}
        showsVerticalScrollIndicator={false}
        scrollEnabled={paintShift === null}
      >
        <View style={[styles.weekHeader, { gap: cellGap }]}>
          <Text style={[styles.kwHeaderText, { width: kwColWidth }]}>KW</Text>
          {DAYS.map((d) => (
            <Text key={d} style={[styles.weekDayText, { width: cellSize }]}>
              {d}
            </Text>
          ))}
        </View>

        <View
          ref={(el) => {
            weeksContainerRef.current[monthIndex] = el;
          }}
          collapsable={false}
          style={styles.weeksWrap}
          {...(paintShift ? paintPanResponder.panHandlers : {})}
        >
          {weeks.map((week, wIdx) => (
            <View
              key={`week-${year}-${monthIndex}-${wIdx}`}
              style={[styles.weekRow, { gap: cellGap }]}
              pointerEvents={paintShift ? 'none' : 'auto'}
            >
              <View style={[styles.kwCell, { width: kwColWidth, height: cellSize * 1.15 }]}>
                <Text style={styles.kwText}>{pad(week.kw)}</Text>
              </View>
              {week.days.map((dayNum, idx) => {
                if (!dayNum) {
                  return (
                    <View
                      key={`empty-${year}-${monthIndex}-${wIdx}-${idx}`}
                      style={{ width: cellSize, height: cellSize * 1.15 }}
                    />
                  );
                }
                const dateKey = `${year}-${pad(monthIndex + 1)}-${pad(dayNum)}`;
                const wd = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
                const isWeekday = wd >= 1 && wd <= 5;
                const vacHit = isWeekday
                  ? vacs.find((v) => dateKey >= v.startDate && dateKey <= v.endDate)
                  : undefined;
                const isVac = !!vacHit;
                const isBetriebsferien = !!vacHit?.title?.toLowerCase().includes('betriebsferien');
                const rawCode = yearHasPlan ? plan[dateKey] || 'FREE' : '';
                const code = isVac && rawCode !== 'TU' ? 'VACATION' : rawCode;
                const meta = DEFAULT_SHIFTS[code] || DEFAULT_SHIFTS.FREE;
                const cellColor =
                  yearHasPlan || isVac
                    ? shiftColors[code] || meta.color
                    : colors.surfaceContainer;
                const fg =
                  yearHasPlan || isVac ? getContrastTextColor(cellColor) : colors.onSurfaceVariant;
                const isHoliday = rawCode === 'HOLIDAY';
                const isWorkedHoliday = WORKED_HOLIDAYS_2027.has(dateKey);
                const ot = overtimeMap[dateKey];
                return (
                  <TouchableOpacity
                    key={dateKey}
                    style={[
                      styles.cell,
                      {
                        width: cellSize,
                        height: cellSize * 1.15,
                        backgroundColor: cellColor,
                      },
                      isVac && styles.vacationCell,
                      (isHoliday || isWorkedHoliday) && styles.holidayCell,
                    ]}
                    onPress={() => onDatePress(dateKey)}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.cellDay, { color: fg }]}>
                      {dayNum}
                      {isHoliday || isWorkedHoliday ? ' ★' : ''}
                    </Text>
                    <Text style={[styles.cellCode, { color: fg }]}>
                      {!yearHasPlan && !isVac
                        ? '·'
                        : isBetriebsferien
                          ? 'BF'
                          : isVac && rawCode !== 'TU'
                            ? 'Url'
                            : isHoliday
                              ? 'Feier\ntag'
                              : meta.kuerzel || '–'}
                    </Text>
                    {isWorkedHoliday && !isHoliday && (
                      <Text style={styles.workedFtBadge}>FT</Text>
                    )}
                    {ot && ot.hours > 0 && (
                      <Text style={styles.otBadge}>+{ot.hours}h</Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    );
  }

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom },
      ]}
    >
      <View style={[styles.header, { borderColor: colors.outlineVariant }]}>
        <View style={styles.headerCenter}>
          <Text style={[styles.headerTitle, { color: colors.onSurface }]}>
            {MONTHS[month]} {year}
          </Text>
          <Text style={[styles.headerSub, { color: colors.onSurfaceVariant }]}>
            MyShiftplan AI • {group}
          </Text>
        </View>
        <View style={styles.yearRow}>
          <TouchableOpacity
            style={[
              styles.yearPill,
              styles.yearOverviewPill,
              { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.primary },
            ]}
            onPress={() => router.push('/(calendar)/full-year')}
            accessibilityLabel="Jahresübersicht öffnen"
          >
            <MaterialIcons name="grid-view" size={14} color={colors.primary} />
            <Text style={[styles.yearPillText, { color: colors.primary }]}>Jahr</Text>
          </TouchableOpacity>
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

      <ScrollView
        ref={monthStripRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.monthStrip}
        contentContainerStyle={styles.monthStripContent}
      >
        {MONTHS.map((mName, idx) => (
          <TouchableOpacity
            key={mName}
            style={[
              styles.monthChip,
              { backgroundColor: colors.surfaceContainer },
              month === idx && {
                backgroundColor: colors.surfaceContainerHigh,
                borderWidth: 1,
                borderColor: colors.primary,
              },
            ]}
            onPress={() => selectMonth(idx)}
          >
            <Text
              style={[
                styles.monthChipText,
                { color: colors.onSurfaceVariant },
                month === idx && { color: colors.primary, fontWeight: '700' },
              ]}
            >
              {mName}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <TouchableOpacity
        style={[styles.todayBar, { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant }]}
        onPress={() => {
          const targetYear = Number(todayInfo.dateKey.slice(0, 4));
          const targetMonth = Number(todayInfo.dateKey.slice(5, 7)) - 1;
          if (Number.isFinite(targetYear)) setYear(targetYear);
          if (targetMonth >= 0 && targetMonth <= 11) selectMonth(targetMonth);
        }}
      >
        <Text style={[styles.todayTitle, { color: colors.onSurfaceVariant }]}>{todayInfo.title}</Text>
        <Text style={[styles.todayDetail, { color: colors.onSurface }]}>{todayInfo.detail}</Text>
      </TouchableOpacity>

      {!yearHasPlan && (
        <View
          collapsable={false}
          style={[styles.missingPlanBar, { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant }]}
        >
          <Text style={[styles.missingPlanText, { color: colors.onSurface }]}>
            Für {year} ist noch kein Schichtplan geladen. Die Tage bleiben leer, bis ein Plan importiert oder erzeugt wird.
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
          {!IS_STORE_RELEASE && (
            <TouchableOpacity
              style={[
                styles.uploadPlanBtn,
                {
                  backgroundColor: colors.surfaceContainerHigh,
                  borderWidth: 1,
                  borderColor: colors.primary,
                },
              ]}
              onPress={() => {
                void loadPreset2027Plan().then((merged) => {
                  setPlan(merged);
                  setGroup('3R6C 02');
                });
              }}
              activeOpacity={0.85}
            >
              <MaterialIcons name="download" size={18} color={colors.primary} />
              <Text style={[styles.uploadPlanBtnText, { color: colors.primary }]}>
                3R6C 02 (2027) laden
              </Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      <View style={[styles.statsBar, { backgroundColor: colors.surfaceContainer }]}>
        <Text style={[styles.statText, { color: colors.onSurface }]}>F: {monthStats.F}</Text>
        <Text style={[styles.statText, { color: colors.onSurface }]}>S: {monthStats.S}</Text>
        <Text style={[styles.statText, { color: colors.onSurface }]}>N: {monthStats.N}</Text>
        <Text style={[styles.statText, { color: colors.onSurface }]}>Frei: {monthStats.FREE}</Text>
        <Text style={[styles.statText, { color: colors.onSurface }]}>FT: {monthStats.HOLIDAY}</Text>
        {monthStats.AZV > 0 && (
          <Text style={[styles.statText, { color: colors.primary }]}>AZV: {monthStats.AZV}</Text>
        )}
        {monthStats.MINUS > 0 && (
          <Text style={[styles.statText, { color: '#ef4444' }]}>M-: {monthStats.MINUS}</Text>
        )}
        {monthStats.PLUS > 0 && (
          <Text style={[styles.statText, { color: '#22c55e' }]}>M+: {monthStats.PLUS}</Text>
        )}
      </View>

      {paintShift && (
        <View style={[styles.paintBanner, { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.primary }]}>
          <Text style={[styles.paintBannerText, { color: colors.onSurface }]}>
            Zieh-Modus: <Text style={{ fontWeight: '800', color: colors.primary }}>{DEFAULT_SHIFTS[paintShift]?.name || paintShift}</Text> — über Tage ziehen
          </Text>
          <TouchableOpacity
            style={[styles.paintDoneBtn, { backgroundColor: colors.primary }]}
            onPress={() => setPaintShift(null)}
          >
            <Text style={[styles.paintDoneText, { color: colors.onPrimary }]}>Fertig</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.pager} {...(paintShift === null ? swipePanResponder.panHandlers : {})}>
        {renderMonthPage({ item: month })}
      </View>

      <View style={styles.bottomDockWrap}>
        <TouchableOpacity
          style={[
            styles.optimizeShortcutBtn,
            { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
          ]}
          onPress={() => router.push('/(optimize)/results')}
          activeOpacity={0.85}
        >
          <MaterialIcons name="auto-awesome" size={16} color={colors.primary} />
          <Text style={[styles.optimizeShortcutText, { color: colors.primary }]}>
            Beste Urlaubstage berechnen
          </Text>
        </TouchableOpacity>

        <View
          style={[
            styles.bottomDock,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
          ]}
        >
          <TouchableOpacity
            style={styles.dockItem}
            onPress={() => router.push('/(shift)/overtime')}
          >
            <MaterialIcons name="more-time" size={20} color={colors.primary} />
            <Text style={[styles.dockLabel, { color: colors.onSurface }]}>Zeitkonten</Text>
          </TouchableOpacity>

          <View style={[styles.dockDivider, { backgroundColor: colors.outlineVariant }]} />

          <TouchableOpacity
            style={styles.dockItem}
            onPress={() => router.push('/(settings)')}
          >
            <MaterialIcons name="settings" size={20} color={colors.primary} />
            <Text style={[styles.dockLabel, { color: colors.onSurface }]}>Menü</Text>
          </TouchableOpacity>

          <View style={[styles.dockDivider, { backgroundColor: colors.outlineVariant }]} />

          <TouchableOpacity
            style={styles.dockItem}
            onPress={toggleMode}
          >
            <MaterialIcons
              name={mode === 'light' ? 'dark-mode' : 'light-mode'}
              size={20}
              color={colors.primary}
            />
            <Text style={[styles.dockLabel, { color: colors.onSurface }]}>
              {mode === 'light' ? 'Dunkel' : 'Hell'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <OnboardingTutorial
        visible={showOnboarding}
        onDone={() => {
          setShowOnboarding(false);
          void AsyncStorage.setItem(STORAGE_ONBOARDING_SEEN, '1');
        }}
        onOpenSetup={() => router.push('/(settings)/setup')}
        onOpenPayslip={() => router.push('/(payslip)/scan')}
      />

      <ImportPlanModal
        visible={showImportModal}
        onClose={() => setShowImportModal(false)}
        year={year}
        onApplied={() => {
          setShowImportModal(false);
          void loadAll();
        }}
      />

      <Modal visible={showModal} transparent animationType="fade" onRequestClose={() => setShowModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>
                {colorEditMode
                  ? 'Schichtfarbe wählen'
                  : paintSelectMode
                    ? 'Schicht zum Ziehen wählen'
                    : `Schicht wählen (${selectedDate})`}
              </Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <TouchableOpacity
                  style={[styles.colorModeBtn, paintSelectMode && styles.colorModeBtnActive]}
                  onPress={() => {
                    setPaintSelectMode((prev) => !prev);
                    setColorEditMode(false);
                    setColorTargetCode(null);
                  }}
                >
                  <MaterialIcons
                    name="gesture"
                    size={16}
                    color={paintSelectMode ? palette.onPrimary : palette.primary}
                  />
                  <Text style={[styles.colorModeText, paintSelectMode && styles.colorModeTextActive]}>
                    {paintSelectMode ? 'Einzeln' : 'Ziehen'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.colorModeBtn, colorEditMode && styles.colorModeBtnActive]}
                  onPress={() => {
                    setColorEditMode((prev) => !prev);
                    setPaintSelectMode(false);
                    setColorTargetCode(null);
                  }}
                >
                  <MaterialIcons
                    name="palette"
                    size={16}
                    color={colorEditMode ? palette.onPrimary : palette.primary}
                  />
                  <Text style={[styles.colorModeText, colorEditMode && styles.colorModeTextActive]}>
                    {colorEditMode ? 'Fertig' : 'Farben'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
            {!!(selectedDate && HOLIDAY_NAMES_2027[selectedDate]) && (
              <View style={styles.holidayInfoBanner}>
                <Text style={styles.holidayInfoText}>
                  ★ Feiertag: {HOLIDAY_NAMES_2027[selectedDate]}
                </Text>
              </View>
            )}
            {colorEditMode && (
              <Text style={styles.colorHint}>
                {colorTargetCode
                  ? `Neue Farbe für "${DEFAULT_SHIFTS[colorTargetCode]?.name || colorTargetCode}" antippen:`
                  : 'Tippe zuerst eine Schicht an, deren Farbe du ändern möchtest:'}
              </Text>
            )}
            {SHIFT_MODAL_ROWS.map((row, rIdx) => (
              <View key={rIdx} style={styles.modalRow}>
                {row.map((code) => {
                  const meta = DEFAULT_SHIFTS[code] || DEFAULT_SHIFTS.FREE;
                  const btnColor = shiftColors[code] || meta.color;
                  const fg = getContrastTextColor(btnColor);
                  const isTarget = colorEditMode && colorTargetCode === code;
                  const label = MODAL_LABELS[code] || meta.kuerzel || code;
                  return (
                    <TouchableOpacity
                      key={code}
                      style={[
                        styles.modalBtn,
                        { backgroundColor: btnColor },
                        isTarget && styles.modalBtnSelected,
                      ]}
                      onPress={() => {
                        if (colorEditMode) {
                          setColorTargetCode(code);
                        } else if (paintSelectMode) {
                          setPaintShift(code);
                          setPaintSelectMode(false);
                          setShowModal(false);
                          setSelectedDate(null);
                        } else if (selectedDate) {
                          void saveShiftForDate(selectedDate, code);
                        }
                      }}
                    >
                      <Text style={[styles.modalBtnText, { color: fg }]} numberOfLines={1}>
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}

            {colorEditMode ? (
              <View style={styles.swatchSection}>
                <View style={styles.swatchGrid}>
                  {COLOR_SWATCHES.map((hex) => (
                    <TouchableOpacity
                      key={hex}
                      style={[
                        styles.swatch,
                        { backgroundColor: hex },
                        colorTargetCode && shiftColors[colorTargetCode] === hex && styles.swatchActive,
                      ]}
                      onPress={() => void handlePickColor(hex)}
                    />
                  ))}
                </View>
                <TouchableOpacity style={styles.resetColorsBtn} onPress={() => void handleResetColors()}>
                  <Text style={styles.resetColorsText}>Standardfarben wiederherstellen</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <View style={styles.otBox}>
              <Text style={styles.otTitle}>Überstunden eintragen</Text>
              <View style={styles.otQuickRow}>
                {[0.5, 1, 2, 4].map((h) => (
                  <TouchableOpacity
                    key={h}
                    style={styles.otQuickBtn}
                    onPress={() => void handleSaveOvertime(h)}
                  >
                    <Text style={styles.otQuickText}>+{h}h</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.otInputRow}>
                <TextInput
                  style={[styles.otInput, { flex: 1 }]}
                  value={otHoursInput}
                  onChangeText={setOtHoursInput}
                  placeholder="Stunden (z. B. 1.5)"
                  placeholderTextColor={palette.onSurfaceVariant}
                  keyboardType="decimal-pad"
                />
                <TextInput
                  style={[styles.otInput, { flex: 2 }]}
                  value={otNoteInput}
                  onChangeText={setOtNoteInput}
                  placeholder="Notiz (optional)"
                  placeholderTextColor={palette.onSurfaceVariant}
                />
              </View>
              <View style={styles.otActionRow}>
                <TouchableOpacity
                  style={styles.otSaveBtn}
                  onPress={() => void handleSaveOvertime()}
                >
                  <Text style={styles.otSaveBtnText}>Überstunden speichern</Text>
                </TouchableOpacity>
                {!!(selectedDate && overtimeMap[selectedDate]?.hours) && (
                  <TouchableOpacity
                    style={styles.otClearBtn}
                    onPress={() => void handleSaveOvertime(0)}
                  >
                    <Text style={styles.otClearBtnText}>Löschen</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            <View style={styles.modalFooterRow}>
              <TouchableOpacity
                style={[styles.modalDeleteBtn, { borderColor: colors.error }]}
                onPress={() => selectedDate && void deleteShiftForDate(selectedDate)}
              >
                <MaterialIcons name="delete-outline" size={18} color={colors.error} />
                <Text style={[styles.modalDeleteText, { color: colors.error }]}>Schicht löschen</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalCancel, { flex: 1, marginTop: 0 }]} onPress={() => setShowModal(false)}>
                <Text style={styles.modalCancelText}>Schließen</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: palette.outlineVariant,
    gap: 8,
  },
  headerCenter: { flex: 1 },
  headerTitle: { fontSize: 19, fontWeight: '800', color: palette.onSurface },
  headerSub: { fontSize: 12, color: palette.onSurfaceVariant },
  yearRow: { flexDirection: 'row', gap: 6 },
  yearPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: palette.surfaceContainer,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  yearPillActive: { backgroundColor: palette.primary, borderColor: palette.primary },
  yearOverviewPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  yearPillText: { fontSize: 12, fontWeight: '700', color: palette.onSurfaceVariant },
  yearPillTextActive: { color: palette.onPrimary },
  settingsBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: palette.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  monthStrip: { maxHeight: 44, marginTop: 8 },
  monthStripContent: { paddingHorizontal: 10, alignItems: 'center' },
  monthChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginHorizontal: 3,
    borderRadius: 10,
    backgroundColor: palette.surfaceContainer,
  },
  monthChipActive: { backgroundColor: palette.surfaceContainerHigh, borderWidth: 1, borderColor: palette.primary },
  monthChipText: { fontSize: 13, fontWeight: '600', color: palette.onSurfaceVariant },
  monthChipTextActive: { color: palette.primary, fontWeight: '700' },
  todayBar: {
    marginHorizontal: 10,
    marginTop: 8,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  todayTitle: { fontSize: 11, fontWeight: '700' },
  todayDetail: { fontSize: 14, fontWeight: '800', marginTop: 2 },
  missingPlanBar: {
    marginHorizontal: 10,
    marginTop: 8,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexShrink: 0,
    overflow: 'visible',
    zIndex: 2,
  },
  missingPlanText: { fontSize: 12, fontWeight: '600', lineHeight: 17 },
  uploadPlanBtn: {
    marginTop: 10,
    borderRadius: 10,
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    gap: 8,
  },
  uploadPlanBtnText: { fontWeight: '800', fontSize: 14 },
  statsBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: palette.surfaceContainer,
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 14,
    marginHorizontal: 10,
    marginTop: 8,
    marginBottom: 8,
  },
  statText: { fontSize: 12, fontWeight: '700', color: palette.onSurface },
  paintBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 10,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    gap: 8,
  },
  paintBannerText: { flex: 1, fontSize: 12 },
  paintDoneBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  paintDoneText: { fontSize: 12, fontWeight: '800' },
  pager: { flex: 1, minHeight: 80, overflow: 'hidden' },
  bottomDockWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
    gap: 8,
    flexShrink: 0,
    zIndex: 3,
  },
  optimizeShortcutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
  },
  optimizeShortcutText: {
    fontSize: 13,
    fontWeight: '800',
  },
  bottomDock: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 24,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderWidth: 1,
    gap: 14,
  },
  dockItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  dockLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  dockDivider: {
    width: 1,
    height: 20,
  },
  pageScroll: { paddingBottom: 24 },
  weekHeader: { flexDirection: 'row', marginBottom: 6, alignItems: 'center' },
  kwHeaderText: {
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: palette.primary,
  },
  weekDayText: {
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    color: palette.onSurfaceVariant,
  },
  weeksWrap: { gap: 4 },
  weekRow: { flexDirection: 'row', alignItems: 'center' },
  kwCell: {
    borderRadius: 8,
    backgroundColor: palette.surfaceContainer,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  kwText: { fontSize: 11, fontWeight: '700', color: palette.primary },
  cell: {
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  holidayCell: {
    borderWidth: 3,
    borderColor: '#E11D48',
  },
  vacationCell: {
    borderWidth: 2.5,
    borderColor: '#15803D',
  },
  workedFtBadge: {
    fontSize: 8,
    fontWeight: '800',
    color: '#ffffff',
    backgroundColor: '#E11D48',
    paddingHorizontal: 4,
    borderRadius: 4,
    marginTop: 1,
    overflow: 'hidden',
  },
  cellDay: { fontSize: 11, fontWeight: '700' },
  cellCode: { fontSize: 10, fontWeight: '800', marginTop: 2, textAlign: 'center', lineHeight: 11 },
  otBadge: {
    fontSize: 9,
    fontWeight: '800',
    color: '#052e16',
    backgroundColor: '#4ade80',
    paddingHorizontal: 4,
    borderRadius: 4,
    marginTop: 2,
    overflow: 'hidden',
  },
  otBox: {
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: palette.outlineVariant,
  },
  otTitle: { fontSize: 13, fontWeight: '700', color: palette.primary, marginBottom: 8 },
  otQuickRow: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  otQuickBtn: {
    flex: 1,
    backgroundColor: palette.surfaceContainerHigh,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  otQuickText: { fontSize: 12, fontWeight: '800', color: palette.success },
  otInputRow: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  otInput: {
    backgroundColor: palette.surfaceContainerHigh,
    color: palette.onSurface,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  otActionRow: { flexDirection: 'row', gap: 6, marginBottom: 4 },
  otSaveBtn: {
    flex: 1,
    backgroundColor: palette.primary,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  otSaveBtnText: { color: palette.onPrimary, fontWeight: '700', fontSize: 13 },
  otClearBtn: {
    backgroundColor: palette.surfaceContainerHigh,
    borderRadius: 8,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: palette.error,
  },
  otClearBtnText: { color: palette.error, fontWeight: '700', fontSize: 12 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: palette.surfaceContainer,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: palette.onSurface },
  colorModeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: palette.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  colorModeBtnActive: { backgroundColor: palette.primary, borderColor: palette.primary },
  colorModeText: { fontSize: 12, fontWeight: '700', color: palette.primary },
  colorModeTextActive: { color: palette.onPrimary },
  holidayInfoBanner: {
    backgroundColor: '#881337',
    borderWidth: 1,
    borderColor: '#E11D48',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
  },
  holidayInfoText: { color: '#ffe4e6', fontSize: 13, fontWeight: '800' },
  colorHint: { fontSize: 12, color: palette.primary, marginBottom: 8, fontWeight: '600' },
  modalRow: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  modalBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 2,
    borderRadius: 8,
    alignItems: 'center',
  },
  modalBtnSelected: { borderWidth: 2, borderColor: '#ffffff' },
  modalBtnText: { fontSize: 11, fontWeight: '800' },
  swatchSection: {
    marginTop: 4,
    marginBottom: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: palette.outlineVariant,
  },
  swatchGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  swatchActive: { borderWidth: 2.5, borderColor: '#ffffff' },
  resetColorsBtn: { marginTop: 10, alignItems: 'center', paddingVertical: 6 },
  resetColorsText: { fontSize: 12, fontWeight: '700', color: palette.onSurfaceVariant },
  modalCancel: {
    marginTop: 8,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: palette.surfaceContainerHigh,
  },
  modalCancelText: { color: palette.onSurface, fontWeight: '700' },
  modalFooterRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  modalDeleteBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: palette.surfaceContainerHigh,
  },
  modalDeleteText: { fontWeight: '700', fontSize: 13 },
});
