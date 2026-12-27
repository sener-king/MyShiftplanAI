import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useAppTheme } from '../lib/themeContext';

type Props = {
  visible: boolean;
  onDone: () => void;
  onOpenSetup?: () => void;
  onOpenPayslip?: () => void;
};

export function OnboardingTutorial({ visible, onDone, onOpenSetup, onOpenPayslip }: Props) {
  const { colors } = useAppTheme();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDone}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surfaceContainer, borderColor: colors.outlineVariant },
          ]}
        >
          <Text style={[styles.kicker, { color: colors.primary }]}>Willkommen bei</Text>
          <Text style={[styles.title, { color: colors.onSurface }]}>MyShiftplan AI</Text>
          <Text style={[styles.intro, { color: colors.onSurfaceVariant }]}>
            So startest du in wenigen Sekunden mit deinem eigenen Plan:
          </Text>

          <View style={[styles.featureRow, { borderColor: colors.outlineVariant }]}>
            <MaterialIcons name="calendar-month" size={22} color={colors.primary} />
            <View style={styles.featureText}>
              <Text style={[styles.featureTitle, { color: colors.onSurface }]}>
                Schichtplan einscannen oder selbst eintippen
              </Text>
              <Text style={[styles.featureSub, { color: colors.onSurfaceVariant }]}>
                Tippe im Kalender auf einen beliebigen Tag, nutze deine Rotation oder importiere ein Foto deines Schichtplans.
              </Text>
            </View>
          </View>

          <View style={[styles.featureRow, { borderColor: colors.outlineVariant }]}>
            <MaterialIcons name="receipt-long" size={22} color={colors.primary} />
            <View style={styles.featureText}>
              <Text style={[styles.featureTitle, { color: colors.onSurface }]}>
                Lohnabrechnung scannen oder Foto hochladen
              </Text>
              <Text style={[styles.featureSub, { color: colors.onSurfaceVariant }]}>
                Lade deine Abrechnung hoch oder prüfe Grundlohn, Schichtzuschläge, Überstunden und Minusstunden.
              </Text>
            </View>
          </View>

          {onOpenSetup && (
            <TouchableOpacity
              style={[
                styles.secondaryBtn,
                { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
              ]}
              onPress={() => {
                onDone();
                onOpenSetup();
              }}
            >
              <Text style={[styles.secondaryBtnText, { color: colors.onSurface }]}>
                Schicht-Rotation selbst einrichten
              </Text>
            </TouchableOpacity>
          )}

          {onOpenPayslip && (
            <TouchableOpacity
              style={[
                styles.secondaryBtn,
                { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
              ]}
              onPress={() => {
                onDone();
                onOpenPayslip();
              }}
            >
              <Text style={[styles.secondaryBtnText, { color: colors.onSurface }]}>
                Lohnabrechnung / Gehalt öffnen
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            onPress={onDone}
          >
            <Text style={[styles.primaryBtnText, { color: colors.onPrimary }]}>
              Los geht’s zum Kalender
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
  },
  kicker: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase' },
  title: { fontSize: 22, fontWeight: '800', marginTop: 2, marginBottom: 6 },
  intro: { fontSize: 13, lineHeight: 19, marginBottom: 14 },
  featureRow: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    alignItems: 'flex-start',
  },
  featureText: { flex: 1 },
  featureTitle: { fontSize: 14, fontWeight: '700', marginBottom: 2 },
  featureSub: { fontSize: 12, lineHeight: 17 },
  secondaryBtn: {
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 8,
    borderWidth: 1,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700' },
  primaryBtn: {
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 12,
  },
  primaryBtnText: { fontSize: 14, fontWeight: '800' },
});
