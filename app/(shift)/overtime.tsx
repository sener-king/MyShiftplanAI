import { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { palette } from '../../lib/designTokens';
import { DEFAULT_SHIFTS } from '../../lib/defaultShiftTypes';
import {
  computeTimeAccounts,
  DEFAULT_TIME_ACCOUNT_CONFIG,
  loadOvertimeMap,
  loadTimeAccountConfig,
  removeOvertimeEntry,
  saveTimeAccountConfig,
  type OvertimeMap,
  type TimeAccountConfig,
} from '../../lib/overtimeStorage';
import { ensurePreset2027Loaded } from '../../lib/presetShiftPlan2027';
import type { ShiftPlanMap } from '../../lib/shiftPlanStorage';

const MONTHS = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

type TimelineItem = {
  id: string;
  date: string;
  kind: 'MINUS' | 'PLUS' | 'OVERTIME';
  hours: number;
  label: string;
  sub: string;
};

function formatGermanDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function formatHours(h: number): string {
  return h.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + ' h';
}

export default function OvertimeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [year, setYear] = useState(2027);
  const [viewMode, setViewMode] = useState<'month' | 'year'>('month');
  const [selectedMonth, setSelectedMonth] = useState(1);
  const [overtimeMap, setOvertimeMap] = useState<OvertimeMap>({});
  const [plan, setPlan] = useState<ShiftPlanMap>({});
  const [config, setConfig] = useState<TimeAccountConfig>(DEFAULT_TIME_ACCOUNT_CONFIG);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [minusInput, setMinusInput] = useState('');
  const [plusInput, setPlusInput] = useState('');
  const [shiftHoursInput, setShiftHoursInput] = useState('8');

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const [ot, cfg, { plan: loadedPlan }] = await Promise.all([
          loadOvertimeMap(),
          loadTimeAccountConfig(),
          ensurePreset2027Loaded(),
        ]);
        setOvertimeMap(ot);
        setConfig(cfg);
        setPlan(loadedPlan);
      })();
    }, [])
  );

  const accounts = useMemo(
    () => computeTimeAccounts(plan, overtimeMap, config, year),
    [plan, overtimeMap, config, year]
  );

  const yearTimeline = useMemo(() => {
    const prefix = `${year}-`;
    const items: TimelineItem[] = [];

    for (const [dateKey, code] of Object.entries(plan)) {
      if (!dateKey.startsWith(prefix)) continue;
      if (code === 'MINUS') {
        items.push({
          id: `minus-${dateKey}`,
          date: dateKey,
          kind: 'MINUS',
          hours: config.hoursPerShift,
          label: 'Minusstunden-Abbau (M-)',
          sub: 'Im Schichtplan als M- eingetragen',
        });
      } else if (code === 'PLUS') {
        items.push({
          id: `plus-${dateKey}`,
          date: dateKey,
          kind: 'PLUS',
          hours: config.hoursPerShift,
          label: 'Plusstunden-Aufbau (M+)',
          sub: 'Im Schichtplan als M+ eingetragen',
        });
      }
    }

    for (const entry of Object.values(overtimeMap)) {
      if (!entry.date.startsWith(prefix) || entry.hours <= 0) continue;
      const shiftCode = plan[entry.date] || 'FREE';
      const shiftMeta = DEFAULT_SHIFTS[shiftCode] || DEFAULT_SHIFTS.FREE;
      items.push({
        id: `ot-${entry.date}`,
        date: entry.date,
        kind: 'OVERTIME',
        hours: entry.hours,
        label: `Überstunden (${shiftMeta.name})`,
        sub: entry.note || 'Zusätzliche Überstunden',
      });
    }

    return items.sort((a, b) => a.date.localeCompare(b.date));
  }, [plan, overtimeMap, config.hoursPerShift, year]);

  const monthTimeline = useMemo(() => {
    const prefix = `${year}-${String(selectedMonth).padStart(2, '0')}-`;
    return yearTimeline.filter((item) => item.date.startsWith(prefix));
  }, [yearTimeline, year, selectedMonth]);

  const monthlySummary = useMemo(() => {
    return MONTHS.map((name, idx) => {
      const prefix = `${year}-${String(idx + 1).padStart(2, '0')}-`;
      const items = yearTimeline.filter((e) => e.date.startsWith(prefix));
      const minusH = items.filter((e) => e.kind === 'MINUS').reduce((s, e) => s + e.hours, 0);
      const plusH = items.filter((e) => e.kind !== 'MINUS').reduce((s, e) => s + e.hours, 0);
      return { name, monthNum: idx + 1, minusH, plusH };
    });
  }, [yearTimeline, year]);

  function openConfigModal() {
    setMinusInput(String(config.initialMinusHours || ''));
    setPlusInput(String(config.initialPlusHours || ''));
    setShiftHoursInput(String(config.hoursPerShift || 8));
    setShowConfigModal(true);
  }

  async function handleSaveConfig() {
    const m = Number.parseFloat(minusInput.replace(',', '.'));
    const p = Number.parseFloat(plusInput.replace(',', '.'));
    const sh = Number.parseFloat(shiftHoursInput.replace(',', '.'));
    const saved = await saveTimeAccountConfig({
      initialMinusHours: Number.isFinite(m) && m >= 0 ? m : 0,
      initialPlusHours: Number.isFinite(p) && p >= 0 ? p : 0,
      hoursPerShift: Number.isFinite(sh) && sh > 0 ? sh : 8,
      overtimeReducesMinus: config.overtimeReducesMinus,
    });
    setConfig(saved);
    setShowConfigModal(false);
  }

  async function toggleOvertimeReducesMinus() {
    const saved = await saveTimeAccountConfig({
      ...config,
      overtimeReducesMinus: !config.overtimeReducesMinus,
    });
    setConfig(saved);
  }

  function handleDeleteOvertime(date: string, hours: number) {
    const msg = `${formatGermanDate(date)} (+${formatHours(hours)}) entfernen?`;
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(msg)) {
        void removeOvertimeEntry(date).then(setOvertimeMap);
      }
      return;
    }
    Alert.alert(
      'Überstunden löschen?',
      msg,
      [
        { text: 'Abbrechen', style: 'cancel' },
        {
          text: 'Löschen',
          style: 'destructive',
          onPress: () => {
            void removeOvertimeEntry(date).then(setOvertimeMap);
          },
        },
      ]
    );
  }

  const visibleItems = viewMode === 'month' ? monthTimeline : yearTimeline;

  return (
    <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={palette.primary} />
        </TouchableOpacity>
        <Text style={styles.title}>Zeitkonten {year}</Text>
        <View style={styles.yearRow}>
          {[2026, 2027].map((y) => (
            <TouchableOpacity
              key={y}
              style={[styles.yearPill, year === y && styles.yearPillActive]}
              onPress={() => setYear(y)}
            >
              <Text style={[styles.yearPillText, year === y && styles.yearPillTextActive]}>{y}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.accountsRow}>
          <View style={styles.minusCard}>
            <Text style={styles.cardTagMinus}>MINUSSTUNDEN</Text>
            <Text style={styles.minusNum}>{formatHours(accounts.minusRemainingHours)}</Text>
            <Text style={styles.cardSub}>übrig von {formatHours(config.initialMinusHours)}</Text>
            <Text style={styles.cardDetail}>
              Abgebaut: -{formatHours(accounts.minusReducedHours)} ({accounts.minusDays}× M-)
            </Text>
          </View>

          <View style={styles.plusCard}>
            <Text style={styles.cardTagPlus}>PLUSSTUNDEN</Text>
            <Text style={styles.plusNum}>+{formatHours(accounts.plusTotalHours)}</Text>
            <Text style={styles.cardSub}>Start: {formatHours(config.initialPlusHours)}</Text>
            <Text style={styles.cardDetail}>
              M+: {formatHours(accounts.plusShiftHours)} • ÜS: {formatHours(accounts.overtimeHours)}
            </Text>
          </View>
        </View>

        <TouchableOpacity style={styles.configBtn} onPress={openConfigModal}>
          <MaterialIcons name="tune" size={18} color={palette.primary} />
          <Text style={styles.configBtnText}>
            Startwerte: Minus / Plus ({config.hoursPerShift}h Schicht)
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.toggleRow} onPress={() => void toggleOvertimeReducesMinus()}>
          <MaterialIcons
            name={config.overtimeReducesMinus ? 'check-box' : 'check-box-outline-blank'}
            size={20}
            color={palette.primary}
          />
          <Text style={styles.toggleText}>
            Erarbeitete Überstunden zuerst von Minusstunden abziehen
          </Text>
        </TouchableOpacity>

        <View style={styles.modeRow}>
          <TouchableOpacity
            style={[styles.modeBtn, viewMode === 'month' && styles.modeBtnActive]}
            onPress={() => setViewMode('month')}
          >
            <Text style={[styles.modeBtnText, viewMode === 'month' && styles.modeBtnTextActive]}>
              Monatsansicht
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeBtn, viewMode === 'year' && styles.modeBtnActive]}
            onPress={() => setViewMode('year')}
          >
            <Text style={[styles.modeBtnText, viewMode === 'year' && styles.modeBtnTextActive]}>
              Jahresansicht
            </Text>
          </TouchableOpacity>
        </View>

        {viewMode === 'month' && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.monthStrip}
            contentContainerStyle={styles.monthStripContent}
          >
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
        )}

        {viewMode === 'year' && (
          <View style={styles.summaryCard}>
            <Text style={styles.sectionTitle}>Monate {year}</Text>
            {monthlySummary.map((m) => (
              <TouchableOpacity
                key={m.name}
                style={styles.summaryRow}
                onPress={() => {
                  setSelectedMonth(m.monthNum);
                  setViewMode('month');
                }}
              >
                <Text style={styles.summaryMonth}>{m.name}</Text>
                <Text style={styles.summaryMinus}>-{formatHours(m.minusH)}</Text>
                <Text style={styles.summaryPlus}>+{formatHours(m.plusH)}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        <Text style={styles.sectionTitle}>
          {viewMode === 'month'
            ? `Buchungen im ${MONTHS[selectedMonth - 1]} ${year}`
            : `Alle Buchungen ${year}`}
        </Text>

        {visibleItems.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>
              Keine Buchungen vorhanden. Tippe im Kalender auf einen Tag und wähle M- (Minusstunden-Abbau), M+ (Plusstunden-Aufbau) oder Überstunden.
            </Text>
          </View>
        ) : (
          visibleItems.map((item) => {
            const isMinus = item.kind === 'MINUS';
            return (
              <View key={item.id} style={styles.entryCard}>
                <View style={styles.entryLeft}>
                  <Text style={styles.entryDate}>{formatGermanDate(item.date)}</Text>
                  <Text style={styles.entryLabel}>{item.label}</Text>
                  <Text style={styles.entrySub}>{item.sub}</Text>
                </View>
                <View style={styles.entryRight}>
                  <Text style={[styles.entryHours, isMinus ? styles.minusHours : styles.plusHours]}>
                    {isMinus ? '-' : '+'}
                    {formatHours(item.hours)}
                  </Text>
                  {item.kind === 'OVERTIME' && (
                    <TouchableOpacity
                      onPress={() => handleDeleteOvertime(item.date, item.hours)}
                      style={styles.deleteBtn}
                    >
                      <MaterialIcons name="delete-outline" size={20} color={palette.onSurfaceVariant} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      <Modal
        visible={showConfigModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowConfigModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Zeitkonten einrichten</Text>

            <Text style={styles.inputLabel}>Minusstunden-Start (z. B. 48 h)</Text>
            <TextInput
              style={styles.input}
              value={minusInput}
              onChangeText={setMinusInput}
              placeholder="0"
              placeholderTextColor={palette.onSurfaceVariant}
              keyboardType="decimal-pad"
            />

            <Text style={styles.inputLabel}>Plusstunden-Start (optional)</Text>
            <TextInput
              style={styles.input}
              value={plusInput}
              onChangeText={setPlusInput}
              placeholder="0"
              placeholderTextColor={palette.onSurfaceVariant}
              keyboardType="decimal-pad"
            />

            <Text style={styles.inputLabel}>Stunden pro M- / M+ Schicht</Text>
            <TextInput
              style={styles.input}
              value={shiftHoursInput}
              onChangeText={setShiftHoursInput}
              placeholder="8"
              placeholderTextColor={palette.onSurfaceVariant}
              keyboardType="decimal-pad"
            />

            <TouchableOpacity style={styles.saveBtn} onPress={() => void handleSaveConfig()}>
              <Text style={styles.saveBtnText}>Speichern</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.cancelBtn} onPress={() => setShowConfigModal(false)}>
              <Text style={styles.cancelBtnText}>Abbrechen</Text>
            </TouchableOpacity>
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
    padding: 14,
    borderBottomWidth: 1,
    borderColor: palette.outlineVariant,
    gap: 8,
  },
  backBtn: { padding: 4 },
  title: { flex: 1, fontSize: 18, fontWeight: '800', color: palette.onSurface },
  yearRow: { flexDirection: 'row', gap: 6 },
  yearPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: palette.surfaceContainer,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  yearPillActive: { backgroundColor: palette.primary, borderColor: palette.primary },
  yearPillText: { fontSize: 12, fontWeight: '700', color: palette.onSurfaceVariant },
  yearPillTextActive: { color: palette.onPrimary },
  scroll: { padding: 14, paddingBottom: 40 },
  accountsRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  minusCard: {
    flex: 1,
    backgroundColor: '#2d161b',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#7f1d1d',
  },
  plusCard: {
    flex: 1,
    backgroundColor: '#12291c',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#14532d',
  },
  cardTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTagMinus: { fontSize: 10, fontWeight: '800', color: '#fca5a5' },
  cardTagPlus: { fontSize: 10, fontWeight: '800', color: '#86efac' },
  minusNum: { fontSize: 22, fontWeight: '800', color: '#fecaca', marginTop: 6 },
  plusNum: { fontSize: 22, fontWeight: '800', color: '#bbf7d0', marginTop: 6 },
  cardSub: { fontSize: 11, color: palette.onSurfaceVariant, marginTop: 2 },
  cardDetail: { fontSize: 11, color: palette.onSurface, marginTop: 6, fontWeight: '600' },
  configBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: palette.surfaceContainer,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  configBtnText: { fontSize: 13, fontWeight: '700', color: palette.primary, flexShrink: 1 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
    backgroundColor: palette.surfaceContainer,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  toggleText: { flex: 1, fontSize: 12, fontWeight: '600', color: palette.onSurface },
  modeRow: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  modeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: palette.surfaceContainer,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  modeBtnActive: { backgroundColor: palette.primary, borderColor: palette.primary },
  modeBtnText: { fontSize: 13, fontWeight: '700', color: palette.onSurfaceVariant },
  modeBtnTextActive: { color: palette.onPrimary },
  monthStrip: { maxHeight: 44, marginBottom: 12 },
  monthStripContent: { alignItems: 'center' },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 6,
    borderRadius: 10,
    backgroundColor: palette.surfaceContainer,
  },
  chipActive: { backgroundColor: palette.surfaceContainerHigh, borderWidth: 1, borderColor: palette.primary },
  chipText: { fontSize: 13, fontWeight: '700', color: palette.onSurfaceVariant },
  chipTextActive: { color: palette.primary },
  summaryCard: {
    backgroundColor: palette.surfaceContainer,
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: palette.outlineVariant,
  },
  summaryMonth: { flex: 1, fontSize: 14, fontWeight: '700', color: palette.onSurface },
  summaryMinus: { width: 76, textAlign: 'right', fontSize: 13, fontWeight: '700', color: '#fca5a5' },
  summaryPlus: { width: 76, textAlign: 'right', fontSize: 13, fontWeight: '700', color: '#86efac' },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.onSurfaceVariant,
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  emptyCard: {
    backgroundColor: palette.surfaceContainer,
    borderRadius: 12,
    padding: 18,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  emptyText: { fontSize: 13, color: palette.onSurfaceVariant, lineHeight: 20, textAlign: 'center' },
  entryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: palette.surfaceContainer,
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  entryLeft: { flex: 1 },
  entryDate: { fontSize: 15, fontWeight: '700', color: palette.onSurface },
  entryLabel: { fontSize: 13, fontWeight: '600', color: palette.primary, marginTop: 2 },
  entrySub: { fontSize: 12, color: palette.onSurfaceVariant, marginTop: 2 },
  entryRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  entryHours: { fontSize: 15, fontWeight: '800' },
  minusHours: { color: '#fca5a5' },
  plusHours: { color: '#86efac' },
  deleteBtn: { padding: 4 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: palette.surfaceContainer,
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  modalTitle: { fontSize: 17, fontWeight: '800', color: palette.onSurface, marginBottom: 12 },
  inputLabel: { fontSize: 12, fontWeight: '700', color: palette.onSurfaceVariant, marginTop: 8, marginBottom: 4 },
  input: {
    backgroundColor: palette.surfaceContainerHigh,
    color: palette.onSurface,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  saveBtn: {
    backgroundColor: palette.primary,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 16,
  },
  saveBtnText: { color: palette.onPrimary, fontWeight: '800' },
  cancelBtn: {
    backgroundColor: palette.surfaceContainerHigh,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  cancelBtnText: { color: palette.onSurface, fontWeight: '700' },
});
