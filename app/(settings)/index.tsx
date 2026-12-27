import { useCallback, useState } from 'react';
import { Alert, Platform, ScrollView, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IS_STORE_RELEASE } from '../../lib/appMode';
import ImportPlanModal from '../../components/ImportPlanModal';
import { OnboardingTutorial } from '../../components/OnboardingTutorial';
import { exportBackupJson, restoreBackupJson } from '../../lib/backupStorage';
import { loadPreset2027Plan, PRESET_GROUP_2027 } from '../../lib/presetShiftPlan2027';
import { clearAllAppData } from '../../lib/clearAppData';
import { useAppTheme } from '../../lib/themeContext';

export default function SettingsIndex() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { mode, colors, setMode } = useAppTheme();
  const [group, setGroup] = useState(IS_STORE_RELEASE ? 'Mein Plan' : PRESET_GROUP_2027);
  const [showOnboardingPreview, setShowOnboardingPreview] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void AsyncStorage.getItem('@shift_group').then((g) => {
        if (g) setGroup(g);
      });
    }, [])
  );

  function showInfo(title: string, msg: string) {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') window.alert(`${title}\n\n${msg}`);
      return;
    }
    Alert.alert(title, msg);
  }

  async function handleExportBackup() {
    try {
      const json = await exportBackupJson();
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `myshiftplan-backup-${dateStr}.json`;
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showInfo('Sicherung gespeichert', `Die Datei "${filename}" wurde in deinen Downloads gespeichert.`);
        return;
      }
      await Share.share({ message: json, title: filename });
    } catch (e) {
      showInfo('Fehler', e instanceof Error ? e.message : 'Sicherung fehlgeschlagen.');
    }
  }

  async function handleRestoreBackup() {
    try {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.onchange = () => {
          const file = input.files?.[0];
          if (!file) return;
          void file.text().then(async (text) => {
            try {
              const count = await restoreBackupJson(text);
              const g = await AsyncStorage.getItem('@shift_group');
              if (g) setGroup(g);
              showInfo('Wiederhergestellt', `${count} Datensätze (Schichtplan, Urlaub, Zeitkonten) wurden geladen.`);
            } catch (err) {
              showInfo('Fehler', err instanceof Error ? err.message : 'Datei konnte nicht geladen werden.');
            }
          });
        };
        input.click();
        return;
      }
      const res = await DocumentPicker.getDocumentAsync({ type: 'application/json', copyToCacheDirectory: true });
      if (res.canceled || !res.assets?.[0]?.uri) return;
      const resp = await fetch(res.assets[0].uri);
      const text = await resp.text();
      const count = await restoreBackupJson(text);
      const g = await AsyncStorage.getItem('@shift_group');
      if (g) setGroup(g);
      showInfo('Wiederhergestellt', `${count} Datensätze wurden geladen.`);
    } catch (e) {
      showInfo('Fehler', e instanceof Error ? e.message : 'Wiederherstellung fehlgeschlagen.');
    }
  }

  async function handleLoad2027() {
    await loadPreset2027Plan();
    setGroup(PRESET_GROUP_2027);
    if (Platform.OS === 'web') {
      showInfo('Geladen', 'Schichtplan 2027 (Gruppe 3R6C 02) wurde gespeichert.');
      router.replace('/(calendar)/year-view?year=2027');
      return;
    }
    Alert.alert('Geladen', 'Schichtplan 2027 (Gruppe 3R6C 02) wurde gespeichert.', [
      { text: 'Zum Kalender', onPress: () => router.replace('/(calendar)/year-view?year=2027') },
    ]);
  }

  function handleClearAllData() {
    const msg =
      'Schichtplan, Überstunden, Urlaub, Lohnzettel und Gehaltswerte werden gelöscht. Theme und API-Key bleiben. Der 2027-Plan wird danach nicht automatisch neu geladen.';
    const performClear = async () => {
      await clearAllAppData();
      setGroup(IS_STORE_RELEASE ? 'Mein Plan' : 'Kein Plan');
      showInfo('Gelöscht', 'Alle App-Daten sind weg. Du kannst den Test neu starten.');
    };
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(`Alle Daten löschen?\n\n${msg}`)) {
        void performClear();
      }
      return;
    }
    Alert.alert(
      'Alle Daten löschen',
      msg,
      [
        { text: 'Abbrechen', style: 'cancel' },
        {
          text: 'Löschen',
          style: 'destructive',
          onPress: () => {
            void performClear();
          },
        },
      ]
    );
  }

  const menuItems: {
    title: string;
    sub: string;
    icon: keyof typeof MaterialIcons.glyphMap;
    route: string;
  }[] = [
    {
      title: 'Jahresübersicht (12 Monate)',
      sub: 'Komplettes Jahr auf einem Bildschirm',
      icon: 'grid-view',
      route: '/(calendar)/full-year',
    },
    {
      title: 'Zeitkonten & Überstunden',
      sub: 'Minusstunden-Abbau, Plusstunden & Überstunden (Monat/Jahr)',
      icon: 'more-time',
      route: '/(shift)/overtime',
    },
    {
      title: 'Feiertage (NRW)',
      sub: 'Alle gesetzlichen Feiertage inkl. Schicht-Status',
      icon: 'event',
      route: '/(settings)/holidays',
    },
    {
      title: 'Schicht-Statistik',
      sub: 'Jahres- & Monatsübersicht (F, S, N, Frei, Feiertage)',
      icon: 'bar-chart',
      route: '/(shift)/stats',
    },
    {
      title: 'Urlaubsplaner',
      sub: 'Urlaubstage verwalten & Brückentage 2027 prüfen',
      icon: 'beach-access',
      route: '/(vacation)/list',
    },
    {
      title: 'Lohnabrechnung scannen / hochladen',
      sub: 'Foto, Galerie oder PDF — Abgleich mit Plan und Überstunden',
      icon: 'document-scanner',
      route: '/(payslip)/scan',
    },
    {
      title: 'Gespeicherte Lohnabrechnungen',
      sub: 'Hochgeladene Abrechnungen ansehen',
      icon: 'receipt-long',
      route: '/(payslip)/list',
    },
    {
      title: 'Gehalt & Zuschläge',
      sub: 'Monatliche Brutto-/Netto-Vorschau 2027',
      icon: 'payments',
      route: '/(salary)/check',
    },
    {
      title: 'Schicht-Rotation konfigurieren',
      sub: 'MGB-Muster, Startdatum & Werktage',
      icon: 'autorenew',
      route: '/(settings)/setup',
    },
    {
      title: 'Gehalts-Einstellungen',
      sub: 'Stundenlohn, Schichtzuschläge & Sonderzahlungen',
      icon: 'tune',
      route: '/(salary)/setup',
    },
  ];

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={[styles.header, { borderColor: colors.outlineVariant }]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={colors.primary} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: colors.onSurface }]}>MyShiftplan AI • Menü</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
          ]}
        >
          <Text style={[styles.cardTitle, { color: colors.onSurfaceVariant }]}>Darstellung</Text>
          <View style={styles.themeRow}>
            <TouchableOpacity
              style={[
                styles.themeBtn,
                { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainer },
                mode === 'light' && { backgroundColor: colors.primary, borderColor: colors.primary },
              ]}
              onPress={() => setMode('light')}
            >
              <MaterialIcons
                name="light-mode"
                size={18}
                color={mode === 'light' ? colors.onPrimary : colors.onSurface}
              />
              <Text
                style={[
                  styles.themeBtnText,
                  { color: mode === 'light' ? colors.onPrimary : colors.onSurface },
                ]}
              >
                Hell
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.themeBtn,
                { borderColor: colors.outlineVariant, backgroundColor: colors.surfaceContainer },
                mode === 'dark' && { backgroundColor: colors.primary, borderColor: colors.primary },
              ]}
              onPress={() => setMode('dark')}
            >
              <MaterialIcons
                name="dark-mode"
                size={18}
                color={mode === 'dark' ? colors.onPrimary : colors.onSurface}
              />
              <Text
                style={[
                  styles.themeBtnText,
                  { color: mode === 'dark' ? colors.onPrimary : colors.onSurface },
                ]}
              >
                Dunkel
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {!IS_STORE_RELEASE && (
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.onSurfaceVariant }]}>
              Aktive Schichtgruppe
            </Text>
            <Text style={[styles.cardValue, { color: colors.onSurface }]}>{group}</Text>
            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              onPress={handleLoad2027}
            >
              <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
                Schichtplan 2027 (3R6C 02) neu laden
              </Text>
            </TouchableOpacity>
          </View>
        )}

        <TouchableOpacity
          style={[
            styles.rowCard,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
          ]}
          onPress={() => setShowOnboardingPreview(true)}
        >
          <MaterialIcons name="help-outline" size={22} color={colors.primary} />
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: colors.onSurface }]}>
              Willkommens-Anleitung anzeigen
            </Text>
            <Text style={[styles.rowSub, { color: colors.onSurfaceVariant }]}>
              Start-Info für neue App-Nutzer ansehen
            </Text>
          </View>
          <MaterialIcons name="chevron-right" size={22} color={colors.onSurfaceVariant} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.rowCard,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
          ]}
          onPress={() => setShowImportModal(true)}
        >
          <MaterialIcons name="photo-camera" size={22} color={colors.primary} />
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: colors.onSurface }]}>
              Schichtplan-Foto scannen / importieren
            </Text>
            <Text style={[styles.rowSub, { color: colors.onSurfaceVariant }]}>
              Werksplan abfotografieren oder aus Galerie wählen (KI-Vorschlag)
            </Text>
          </View>
          <MaterialIcons name="chevron-right" size={22} color={colors.onSurfaceVariant} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.rowCard,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
          ]}
          onPress={() => void handleExportBackup()}
        >
          <MaterialIcons name="save-alt" size={22} color="#22c55e" />
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: colors.onSurface }]}>
              Sicherung speichern (Backup)
            </Text>
            <Text style={[styles.rowSub, { color: colors.onSurfaceVariant }]}>
              Schichtplan, Urlaub & Zeitkonten als Datei im Handy sichern
            </Text>
          </View>
          <MaterialIcons name="chevron-right" size={22} color={colors.onSurfaceVariant} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.rowCard,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
          ]}
          onPress={() => void handleRestoreBackup()}
        >
          <MaterialIcons name="restore" size={22} color={colors.primary} />
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: colors.onSurface }]}>
              Sicherung wiederherstellen
            </Text>
            <Text style={[styles.rowSub, { color: colors.onSurfaceVariant }]}>
              Gespeicherte Backup-Datei (.json) wieder in die App laden
            </Text>
          </View>
          <MaterialIcons name="chevron-right" size={22} color={colors.onSurfaceVariant} />
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.rowCard,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
          ]}
          onPress={handleClearAllData}
        >
          <MaterialIcons name="delete-forever" size={22} color="#FF3B30" />
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: colors.onSurface }]}>Alle Daten löschen</Text>
            <Text style={[styles.rowSub, { color: colors.onSurfaceVariant }]}>
              Plan, Überstunden, Urlaub und Lohnzettel für einen sauberen Test entfernen
            </Text>
          </View>
        </TouchableOpacity>

        {menuItems.map((item) => (
          <TouchableOpacity
            key={item.route}
            style={[
              styles.rowCard,
              { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
            ]}
            onPress={() => router.push(item.route as never)}
          >
            <MaterialIcons name={item.icon} size={22} color={colors.primary} />
            <View style={styles.rowText}>
              <Text style={[styles.rowTitle, { color: colors.onSurface }]}>{item.title}</Text>
              <Text style={[styles.rowSub, { color: colors.onSurfaceVariant }]}>{item.sub}</Text>
            </View>
            <MaterialIcons name="chevron-right" size={22} color={colors.onSurfaceVariant} />
          </TouchableOpacity>
        ))}
      </ScrollView>

      <OnboardingTutorial
        visible={showOnboardingPreview}
        onDone={() => setShowOnboardingPreview(false)}
        onOpenSetup={() => router.push('/(settings)/setup')}
        onOpenPayslip={() => router.push('/(payslip)/scan')}
      />

      <ImportPlanModal
        visible={showImportModal}
        onClose={() => setShowImportModal(false)}
        year={2027}
        onApplied={() => {
          setShowImportModal(false);
          router.replace('/(calendar)/year-view');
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
    padding: 16,
    borderBottomWidth: 1,
  },
  backBtn: { marginRight: 12 },
  title: { fontSize: 18, fontWeight: '800' },
  scroll: { padding: 16, paddingBottom: 40 },
  card: {
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
  },
  cardTitle: { fontSize: 12, fontWeight: '600', marginBottom: 8 },
  themeRow: { flexDirection: 'row', gap: 10 },
  themeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  themeBtnText: { fontSize: 14, fontWeight: '700' },
  cardValue: { fontSize: 22, fontWeight: '800', marginBottom: 12 },
  primaryBtn: {
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryBtnText: { fontWeight: '700', fontSize: 14 },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
  },
  rowText: { flex: 1, marginLeft: 12 },
  rowTitle: { fontSize: 15, fontWeight: '700' },
  rowSub: { fontSize: 12, marginTop: 2 },
});
