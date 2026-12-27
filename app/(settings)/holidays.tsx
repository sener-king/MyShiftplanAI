import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DEFAULT_SHIFTS } from '../../lib/defaultShiftTypes';
import {
  DE_STATE_OPTIONS,
  getPublicHolidaysForYear,
  loadHolidayRegion,
  saveHolidayRegion,
  type HolidayRegionConfig,
} from '../../lib/holidayRegion';
import { ensurePreset2027Loaded } from '../../lib/presetShiftPlan2027';
import type { ShiftPlanMap } from '../../lib/shiftPlanStorage';
import { useAppTheme } from '../../lib/themeContext';

const WEEKDAYS_DE = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function formatDeWithWeekday(iso: string): string {
  const [y, m, d] = iso.split('-');
  const wd = WEEKDAYS_DE[new Date(`${iso}T12:00:00Z`).getUTCDay()];
  return `${wd}, ${d}.${m}.${y}`;
}

export default function HolidaysScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useAppTheme();
  const [year, setYear] = useState(2027);
  const [region, setRegion] = useState<HolidayRegionConfig>({ country: 'DE', state: 'NW' });
  const [plan, setPlan] = useState<ShiftPlanMap>({});
  const [showStatePicker, setShowStatePicker] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void Promise.all([loadHolidayRegion(), ensurePreset2027Loaded()]).then(
        ([reg, { plan: loaded }]) => {
          setRegion(reg);
          setPlan(loaded);
        }
      );
    }, [])
  );

  const stateLabel = useMemo(() => {
    const found = DE_STATE_OPTIONS.find((s) => s.code === (region.state || 'NW'));
    return found ? found.label : region.state || 'Nordrhein-Westfalen';
  }, [region.state]);

  const holidays = useMemo(() => {
    const map = getPublicHolidaysForYear(year, region);
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, name]) => ({
        dateKey,
        name,
        shiftCode: plan[dateKey],
      }));
  }, [year, region, plan]);

  async function selectState(stateCode: string) {
    const next: HolidayRegionConfig = { country: 'DE', state: stateCode };
    setRegion(next);
    await saveHolidayRegion(next);
    setShowStatePicker(false);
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
        <Text style={[styles.title, { color: colors.onSurface }]}>Feiertage {year}</Text>
        <View style={styles.yearRow}>
          {[2027, 2028].map((y) => (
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

      <ScrollView contentContainerStyle={styles.scroll}>
        <TouchableOpacity
          style={[
            styles.regionBar,
            { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
          ]}
          onPress={() => setShowStatePicker((prev) => !prev)}
        >
          <View>
            <Text style={[styles.regionLbl, { color: colors.onSurfaceVariant }]}>Bundesland</Text>
            <Text style={[styles.regionVal, { color: colors.onSurface }]}>{stateLabel}</Text>
          </View>
          <MaterialIcons
            name={showStatePicker ? 'expand-less' : 'expand-more'}
            size={22}
            color={colors.primary}
          />
        </TouchableOpacity>

        {showStatePicker && (
          <View
            style={[
              styles.stateList,
              { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
            ]}
          >
            {DE_STATE_OPTIONS.map((opt) => {
              const active = (region.state || 'NW') === opt.code;
              return (
                <TouchableOpacity
                  key={opt.code}
                  style={[
                    styles.stateItem,
                    { borderColor: colors.outlineVariant },
                    active && { backgroundColor: colors.surfaceContainerHigh },
                  ]}
                  onPress={() => void selectState(opt.code)}
                >
                  <Text
                    style={[
                      styles.stateText,
                      { color: active ? colors.primary : colors.onSurface },
                    ]}
                  >
                    {opt.label} ({opt.code})
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        <Text style={[styles.countText, { color: colors.onSurfaceVariant }]}>
          {holidays.length} gesetzliche Feiertage in {stateLabel} ({year})
        </Text>

        {holidays.map((h) => {
          const isWorkShift =
            h.shiftCode === 'F' || h.shiftCode === 'S' || h.shiftCode === 'N' || h.shiftCode === 'TAG';
          const shiftName = h.shiftCode ? DEFAULT_SHIFTS[h.shiftCode]?.name || h.shiftCode : null;
          return (
            <View
              key={h.dateKey}
              style={[
                styles.card,
                { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
              ]}
            >
              <View style={styles.cardLeft}>
                <Text style={[styles.holidayName, { color: colors.onSurface }]}>{h.name}</Text>
                <Text style={[styles.holidayDate, { color: colors.onSurfaceVariant }]}>
                  {formatDeWithWeekday(h.dateKey)}
                </Text>
              </View>
              {shiftName && (
                <View
                  style={[
                    styles.shiftBadge,
                    {
                      backgroundColor: isWorkShift ? '#881337' : colors.surfaceContainerHigh,
                      borderColor: isWorkShift ? '#E11D48' : colors.outlineVariant,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.shiftBadgeText,
                      { color: isWorkShift ? '#ffe4e6' : colors.onSurfaceVariant },
                    ]}
                  >
                    {isWorkShift ? `Schicht: ${h.shiftCode}` : 'Frei'}
                  </Text>
                </View>
              )}
            </View>
          );
        })}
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
  title: { flex: 1, fontSize: 18, fontWeight: '800' },
  yearRow: { flexDirection: 'row', gap: 6 },
  yearPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
  },
  yearPillText: { fontSize: 12, fontWeight: '700' },
  scroll: { padding: 14, paddingBottom: 40 },
  regionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    marginBottom: 10,
  },
  regionLbl: { fontSize: 11, fontWeight: '600' },
  regionVal: { fontSize: 15, fontWeight: '800', marginTop: 2 },
  stateList: {
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
    overflow: 'hidden',
  },
  stateItem: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  stateText: { fontSize: 14, fontWeight: '600' },
  countText: { fontSize: 12, fontWeight: '700', marginBottom: 10 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
  },
  cardLeft: { flex: 1 },
  holidayName: { fontSize: 15, fontWeight: '700' },
  holidayDate: { fontSize: 12, marginTop: 2 },
  shiftBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  shiftBadgeText: { fontSize: 12, fontWeight: '800' },
});
