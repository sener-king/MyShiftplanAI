import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { palette } from '../../lib/designTokens';
import { loadPayslips, type PayslipRecord } from '../../lib/payslips';
import { formatEuro } from '../../lib/salaryUtils';

export default function PayslipListScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<PayslipRecord[]>([]);

  useFocusEffect(
    useCallback(() => {
      void loadPayslips().then(setItems);
    }, [])
  );

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <MaterialIcons name="arrow-back" size={24} color={palette.primary} />
        </TouchableOpacity>
        <Text style={styles.title}>Lohnabrechnungen</Text>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        {items.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyText}>Noch keine Abrechnungen gespeichert.</Text>
            <TouchableOpacity style={styles.btn} onPress={() => router.push('/(payslip)/scan')}>
              <Text style={styles.btnText}>Lohnzettel scannen</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { marginTop: 8 }]} onPress={() => router.push('/(salary)/check')}>
              <Text style={styles.btnText}>Zur Gehaltsvorschau 2027</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <TouchableOpacity style={[styles.btn, { marginBottom: 12 }]} onPress={() => router.push('/(payslip)/scan')}>
              <Text style={styles.btnText}>Weiteren Lohnzettel scannen</Text>
            </TouchableOpacity>
            {items.map((item) => {
              const scanned = item as PayslipRecord & {
                monat?: string | null;
                netto?: number | null;
                zahlbetrag?: number | null;
                stunden_0401?: number | null;
                mehrarbeit_stunden?: number | null;
                auditHinweis?: string | null;
              };
              const title = scanned.month || scanned.monat || 'Lohnzettel';
              const net = typeof scanned.net === 'number' ? scanned.net : scanned.netto ?? scanned.zahlbetrag ?? 0;
              const gross = typeof scanned.gross === 'number' ? scanned.gross : 0;
              return (
                <View key={item.id} style={styles.card}>
                  <Text style={styles.cardTitle}>{title}</Text>
                  <Text style={styles.cardSub}>
                    {gross > 0 ? `Brutto: ${formatEuro(gross)} • ` : ''}
                    Netto: {formatEuro(net)}
                    {scanned.zahlbetrag != null ? ` • Zahlbetrag: ${formatEuro(scanned.zahlbetrag)}` : ''}
                  </Text>
                  {scanned.stunden_0401 != null || scanned.mehrarbeit_stunden != null ? (
                    <Text style={styles.cardSub}>
                      {scanned.stunden_0401 != null ? `0401: ${scanned.stunden_0401} h` : ''}
                      {scanned.stunden_0401 != null && scanned.mehrarbeit_stunden != null ? ' • ' : ''}
                      {scanned.mehrarbeit_stunden != null ? `Mehrarbeit: ${scanned.mehrarbeit_stunden} h` : ''}
                    </Text>
                  ) : null}
                  {scanned.auditHinweis ? <Text style={styles.cardSub}>{scanned.auditHinweis}</Text> : null}
                </View>
              );
            })}
          </>
        )}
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
  title: { fontSize: 18, fontWeight: '800', color: palette.onSurface },
  scroll: { padding: 16 },
  empty: { alignItems: 'center', paddingVertical: 40 },
  emptyText: { color: palette.onSurfaceVariant, marginBottom: 16 },
  btn: { backgroundColor: palette.primary, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 10 },
  btnText: { color: palette.onPrimary, fontWeight: '700' },
  card: {
    backgroundColor: palette.surfaceContainer,
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  cardTitle: { fontSize: 15, fontWeight: '700', color: palette.onSurface },
  cardSub: { fontSize: 13, color: palette.onSurfaceVariant, marginTop: 4 },
});
