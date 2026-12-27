import { useState, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, Alert, Modal, Share, Platform,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { palette } from '../../lib/designTokens';
import { clearVacationFromPlan, syncAndLoadVacations } from '../../lib/vacationSync';

type Vacation = { startDate: string; endDate: string; title?: string };

function weekdaysBetween(start: string, end: string): number {
  if (!start || !end) return 0;
  const s = new Date(start + 'T12:00:00');
  const e = new Date(end + 'T12:00:00');
  let count = 0;
  const cur = new Date(s);
  while (cur <= e) {
    const wd = cur.getDay();
    if (wd !== 0 && wd !== 6) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

function formatDate(iso: string): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function daysUntil(iso: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(iso + 'T00:00:00');
  return Math.ceil((target.getTime() - today.getTime()) / 86400000);
}

function isInPast(endDate: string): boolean {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(endDate + 'T00:00:00') < today;
}

export default function VacationList() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [vacs, setVacs] = useState<Vacation[]>([]);
  const [maxDays, setMaxDays] = useState(30);
  const [showPrintModal, setShowPrintModal] = useState(false);

  useFocusEffect(useCallback(() => {
    void load();
  }, []));

  async function load() {
    const list = await syncAndLoadVacations();
    setVacs(list);

    const settingsRaw = await AsyncStorage.getItem('@settings');
    if (settingsRaw) {
      try {
        const s = JSON.parse(settingsRaw);
        if (s.urlaubstage) setMaxDays(Number(s.urlaubstage));
      } catch { /* ignore */ }
    }
  }

  async function deleteVacation(idx: number) {
    const target = vacs[idx];
    const performDelete = async () => {
      const updated = vacs.filter((_, i) => i !== idx);
      await AsyncStorage.setItem('@vacations', JSON.stringify(updated));
      await clearVacationFromPlan(target.startDate, target.endDate);
      setVacs(updated);
    };
    const msg = `"${target.title || formatDate(target.startDate)}" wirklich löschen?`;
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(msg)) {
        await performDelete();
      }
      return;
    }
    Alert.alert(
      'Urlaub löschen',
      msg,
      [
        { text: 'Abbrechen', style: 'cancel' },
        { text: 'Löschen', style: 'destructive', onPress: performDelete },
      ]
    );
  }

  async function sharePrintSummary() {
    const lines = vacs.map((v, i) => {
      const days = weekdaysBetween(v.startDate, v.endDate);
      return `${i + 1}. ${formatDate(v.startDate)} – ${formatDate(v.endDate)} (${days} WT) • ${v.title || 'Urlaub'}`;
    });
    const text = [
      'MyShiftplan AI — Urlaubsübersicht 2027',
      `Verbraucht: ${totalUsed} / ${maxDays} Werktage (Rest: ${remaining})`,
      '',
      ...(lines.length > 0 ? lines : ['Keine Urlaube eingetragen.']),
    ].join('\n');
    await Share.share({ message: text });
  }

  const totalUsed = vacs.reduce((sum, v) => sum + weekdaysBetween(v.startDate, v.endDate), 0);
  const remaining = Math.max(0, maxDays - totalUsed);
  const usedPct = Math.min(100, Math.round((totalUsed / maxDays) * 100));

  const upcomingVacs = vacs.filter(v => !isInPast(v.endDate));
  const pastVacs = vacs.filter(v => isInPast(v.endDate));

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={palette.onSurface} />
        </TouchableOpacity>
        <Text style={styles.title}>Meine Urlaube</Text>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => setShowPrintModal(true)}
          accessibilityLabel="Druckübersicht"
        >
          <MaterialIcons name="print" size={22} color={palette.primary} />
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => router.push('/(vacation)/add')}
        >
          <MaterialIcons name="add" size={24} color={palette.primary} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>

        {/* Statistik-Karte */}
        <View style={styles.statCard}>
          <Text style={styles.statTitle}>Jahresübersicht 2027</Text>

          <View style={styles.statRow}>
            <View style={styles.statBox}>
              <Text style={styles.statNum}>{totalUsed}</Text>
              <Text style={styles.statLbl}>Verbraucht</Text>
            </View>
            <View style={[styles.statBox, styles.statBoxMid]}>
              <Text style={[styles.statNum, styles.statNumRem]}>{remaining}</Text>
              <Text style={styles.statLbl}>Verbleibend</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={styles.statNum}>{maxDays}</Text>
              <Text style={styles.statLbl}>Gesamt</Text>
            </View>
          </View>

          {/* Fortschrittsbalken */}
          <View style={styles.barBg}>
            <View style={[styles.barFill, { width: `${usedPct}%` as any }]} />
          </View>
          <Text style={styles.barLabel}>{usedPct}% verbraucht</Text>
        </View>

        {/* Kommende Urlaube */}
        {upcomingVacs.length > 0 && (
          <>
            <Text style={styles.sectionLabel}>📅 Geplant</Text>
            {upcomingVacs.map((v, i) => {
              const days = weekdaysBetween(v.startDate, v.endDate);
              const until = daysUntil(v.startDate);
              const isActive = until <= 0 && !isInPast(v.endDate);
              return (
                <View key={i} style={[styles.vacCard, isActive && styles.vacCardActive]}>
                  <View style={styles.vacLeft}>
                    <Text style={styles.vacTitle}>{v.title || 'Urlaub'}</Text>
                    <Text style={styles.vacDates}>
                      {formatDate(v.startDate)} – {formatDate(v.endDate)}
                    </Text>
                    {isActive ? (
                      <Text style={styles.vacBadgeActive}>✈️ Läuft gerade</Text>
                    ) : (
                      <Text style={styles.vacBadge}>
                        {until === 0 ? '🔥 Beginnt heute' : `in ${until} Tagen`}
                      </Text>
                    )}
                  </View>
                  <View style={styles.vacRight}>
                    <Text style={styles.vacDaysNum}>{days}</Text>
                    <Text style={styles.vacDaysLbl}>Tage</Text>
                    <TouchableOpacity
                      style={styles.deleteBtn}
                      onPress={() => deleteVacation(vacs.indexOf(v))}
                    >
                      <MaterialIcons name="delete-outline" size={20} color={palette.error ?? '#ef4444'} />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </>
        )}

        {/* Vergangene Urlaube */}
        {pastVacs.length > 0 && (
          <>
            <Text style={styles.sectionLabel}>✅ Abgeschlossen</Text>
            {pastVacs.map((v, i) => {
              const days = weekdaysBetween(v.startDate, v.endDate);
              return (
                <View key={i} style={[styles.vacCard, styles.vacCardPast]}>
                  <View style={styles.vacLeft}>
                    <Text style={[styles.vacTitle, styles.textMuted]}>{v.title || 'Urlaub'}</Text>
                    <Text style={[styles.vacDates, styles.textMuted]}>
                      {formatDate(v.startDate)} – {formatDate(v.endDate)}
                    </Text>
                  </View>
                  <View style={styles.vacRight}>
                    <Text style={[styles.vacDaysNum, styles.textMuted]}>{days}</Text>
                    <Text style={[styles.vacDaysLbl, styles.textMuted]}>Tage</Text>
                    <TouchableOpacity
                      style={styles.deleteBtn}
                      onPress={() => deleteVacation(vacs.indexOf(v))}
                    >
                      <MaterialIcons name="delete-outline" size={20} color="#6b7280" />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </>
        )}

        {vacs.length === 0 && (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyIcon}>✈️</Text>
            <Text style={styles.emptyText}>Noch kein Urlaub eingetragen</Text>
            <TouchableOpacity
              style={styles.emptyBtn}
              onPress={() => router.push('/(vacation)/add')}
            >
              <Text style={styles.emptyBtnText}>+ Urlaub eintragen</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={{ height: 40 }} />
      </ScrollView>

      <Modal
        visible={showPrintModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowPrintModal(false)}
      >
        <View style={styles.printBackdrop}>
          <View style={styles.printSheet}>
            <Text style={styles.printTitle}>Urlaubs-Gesamtübersicht</Text>
            <Text style={styles.printMeta}>
              Verbraucht: {totalUsed} WT • Verbleibend: {remaining} WT • Anspruch: {maxDays} WT
            </Text>
            <ScrollView style={styles.printList}>
              {vacs.length === 0 ? (
                <Text style={styles.printRowText}>Keine Urlaube eingetragen.</Text>
              ) : (
                vacs.map((v, i) => (
                  <View key={`${v.startDate}-${i}`} style={styles.printRow}>
                    <Text style={styles.printRowDate}>
                      {i + 1}. {formatDate(v.startDate)} – {formatDate(v.endDate)}
                    </Text>
                    <Text style={styles.printRowTitle} numberOfLines={1}>
                      {v.title || 'Urlaub'}
                    </Text>
                    <Text style={styles.printRowDays}>
                      {weekdaysBetween(v.startDate, v.endDate)} WT
                    </Text>
                  </View>
                ))
              )}
            </ScrollView>
            <View style={styles.printBtns}>
              <TouchableOpacity style={styles.printShareBtn} onPress={() => void sharePrintSummary()}>
                <Text style={styles.printShareText}>Teilen / Drucken</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.printCloseBtn} onPress={() => setShowPrintModal(false)}>
                <Text style={styles.printCloseText}>Schließen</Text>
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
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 16, paddingVertical: 12,
    borderBottomWidth: 1, borderColor: palette.outlineVariant,
  },
  backBtn: { padding: 4, marginRight: 8 },
  title: { flex: 1, fontSize: 18, fontWeight: '700', color: palette.onSurface },
  addBtn: { padding: 4 },
  scroll: { padding: 16 },

  statCard: {
    backgroundColor: palette.surfaceContainerHigh,
    borderRadius: 16, padding: 16, marginBottom: 20,
    borderWidth: 1, borderColor: palette.outlineVariant,
  },
  statTitle: { fontSize: 13, color: palette.onSurfaceVariant, marginBottom: 12 },
  statRow: { flexDirection: 'row', marginBottom: 12 },
  statBox: { flex: 1, alignItems: 'center' },
  statBoxMid: {
    borderLeftWidth: 1, borderRightWidth: 1,
    borderColor: palette.outlineVariant,
  },
  statNum: { fontSize: 28, fontWeight: '800', color: palette.onSurface },
  statNumRem: { color: '#22c55e' },
  statLbl: { fontSize: 11, color: palette.onSurfaceVariant, marginTop: 2 },
  barBg: {
    height: 8, borderRadius: 4,
    backgroundColor: palette.surfaceContainer,
    overflow: 'hidden',
  },
  barFill: {
    height: 8, borderRadius: 4,
    backgroundColor: palette.primary,
  },
  barLabel: {
    fontSize: 11, color: palette.onSurfaceVariant,
    textAlign: 'right', marginTop: 4,
  },

  sectionLabel: {
    fontSize: 13, fontWeight: '600',
    color: palette.onSurfaceVariant,
    marginBottom: 8, marginTop: 4,
  },
  vacCard: {
    flexDirection: 'row',
    backgroundColor: palette.surfaceContainerHigh,
    borderRadius: 14, padding: 14, marginBottom: 10,
    borderWidth: 1, borderColor: palette.outlineVariant,
  },
  vacCardActive: { borderColor: '#22c55e', borderWidth: 1.5 },
  vacCardPast: { opacity: 0.6 },
  vacLeft: { flex: 1 },
  vacRight: { alignItems: 'center', justifyContent: 'center', minWidth: 56 },
  vacTitle: { fontSize: 15, fontWeight: '700', color: palette.onSurface, marginBottom: 3 },
  vacDates: { fontSize: 12, color: palette.onSurfaceVariant },
  vacBadge: { fontSize: 12, color: palette.primary, marginTop: 4, fontWeight: '600' },
  vacBadgeActive: { fontSize: 12, color: '#22c55e', marginTop: 4, fontWeight: '700' },
  vacDaysNum: { fontSize: 22, fontWeight: '800', color: palette.onSurface },
  vacDaysLbl: { fontSize: 10, color: palette.onSurfaceVariant },
  deleteBtn: { marginTop: 8, padding: 4 },
  textMuted: { color: palette.onSurfaceVariant },

  emptyBox: { alignItems: 'center', paddingVertical: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyText: { fontSize: 15, color: palette.onSurfaceVariant, marginBottom: 20 },
  emptyBtn: {
    backgroundColor: palette.primary,
    paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12,
  },
  emptyBtnText: { color: palette.background, fontWeight: '700', fontSize: 14 },
  printBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    padding: 16,
  },
  printSheet: {
    backgroundColor: '#ffffff',
    borderRadius: 14,
    padding: 16,
    maxHeight: '80%',
  },
  printTitle: { fontSize: 18, fontWeight: '800', color: '#111827', marginBottom: 4 },
  printMeta: { fontSize: 12, fontWeight: '700', color: '#374151', marginBottom: 12 },
  printList: { maxHeight: 340, borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#e5e7eb' },
  printRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderColor: '#f3f4f6',
    gap: 8,
  },
  printRowDate: { fontSize: 12, fontWeight: '700', color: '#111827' },
  printRowTitle: { flex: 1, fontSize: 12, color: '#4b5563' },
  printRowDays: { fontSize: 12, fontWeight: '800', color: '#1d4ed8' },
  printRowText: { fontSize: 13, color: '#4b5563', paddingVertical: 12 },
  printBtns: { flexDirection: 'row', gap: 10, marginTop: 14 },
  printShareBtn: {
    flex: 1,
    backgroundColor: '#1d4ed8',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  printShareText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
  printCloseBtn: {
    flex: 1,
    backgroundColor: '#e5e7eb',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  printCloseText: { color: '#111827', fontWeight: '700', fontSize: 13 },
});
