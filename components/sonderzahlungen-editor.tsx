import { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  TextInput,
  Modal,
  Alert,
} from 'react-native';
import type { SonderzahlungEntry } from '../lib/salaryCore';

const MONATE = [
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

type Props = {
  list: SonderzahlungEntry[];
  onPersist: (next: SonderzahlungEntry[]) => void;
  hint?: string;
  /** Standard: „🎁 Sonderzahlungen“ */
  title?: string;
};

export function SonderzahlungenEditor(props: Props) {
  const { list, onPersist, hint, title } = props;
  const heading = title ?? '🎁 Sonderzahlungen';
  const [showSonderModal, setShowSonderModal] = useState(false);
  const [showSonderMonat, setShowSonderMonat] = useState(false);
  const [snName, setSnName] = useState('');
  const [snMonat, setSnMonat] = useState(6);
  const [snBetrag, setSnBetrag] = useState('');
  const [snProzent, setSnProzent] = useState('');

  useEffect(
    function () {
      if (!showSonderModal) return;
      setSnName('');
      setSnBetrag('');
      setSnProzent('');
      setSnMonat(6);
    },
    [showSonderModal]
  );

  function removeSonder(index: number): void {
    const next = list.filter(function (_s, i) {
      return i !== index;
    });
    onPersist(next);
  }

  function saveSonderAusModal(): void {
    if (!snName.trim()) {
      Alert.alert('Fehler', 'Bitte einen Namen eingeben.');
      return;
    }
    const p = parseFloat(String(snProzent).replace(',', '.'));
    const b = parseFloat(String(snBetrag).replace(',', '.'));
    const useP = !isNaN(p) && p > 0;
    const useB = !useP && !isNaN(b) && b > 0;
    if (!useP && !useB) {
      Alert.alert('Fehler', 'Bitte entweder Betrag in € oder Prozent (> 0) angeben.');
      return;
    }
    const entry: SonderzahlungEntry = {
      name: snName.trim(),
      monat: snMonat,
      monat_name: MONATE[snMonat - 1],
      betrag: useB ? b : 0,
      prozent: useP ? p : 0,
    };
    onPersist(list.concat([entry]));
    setShowSonderModal(false);
    Alert.alert('Gespeichert', 'Sonderzahlung wurde hinzugefügt.');
  }

  return (
    <View>
      <Text style={styles.cardTitle}>{heading}</Text>
      <Text style={styles.hint}>
        {hint ?? 'z. B. 13. Gehalt, Urlaubsgeld, Weihnachtsgeld (für Jahresvorschau).'}
      </Text>
      {list.map(function (s, index) {
        const b = typeof s.betrag === 'number' ? s.betrag : 0;
        const betragText =
          s.prozent > 0 ? s.prozent + ' % vom Grundlohn' : b.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
        return (
          <View key={index} style={styles.sonderRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sonderName}>{s.name}</Text>
              <Text style={styles.sonderMeta}>
                {s.monat_name} · {betragText}
              </Text>
            </View>
            <TouchableOpacity
              onPress={function () {
                removeSonder(index);
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={{ color: '#D32F2F', fontSize: 18, fontWeight: '700' }}>✕</Text>
            </TouchableOpacity>
          </View>
        );
      })}
      <TouchableOpacity
        onPress={function () {
          setShowSonderModal(true);
        }}
        style={styles.addButton}
      >
        <Text style={styles.addButtonText}>+ Sonderzahlung hinzufügen</Text>
      </TouchableOpacity>

      <Modal visible={showSonderModal} transparent animationType="slide" onRequestClose={function () { setShowSonderModal(false); }}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>Sonderzahlung</Text>
            <View style={styles.fieldRow}>
              <Text style={styles.label}>Name</Text>
              <TextInput value={snName} onChangeText={setSnName} placeholder="z. B. Urlaubsgeld" style={styles.dateInput} />
            </View>
            <View style={styles.fieldRow}>
              <Text style={styles.label}>Monat der Auszahlung</Text>
              <TouchableOpacity style={styles.landBtn} onPress={function () { setShowSonderMonat(true); }}>
                <Text style={styles.landText}>{MONATE[snMonat - 1]}</Text>
                <Text style={styles.landArrow}>wählen ›</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.fieldRow}>
              <Text style={styles.label}>Betrag (€)</Text>
              <TextInput value={snBetrag} onChangeText={setSnBetrag} keyboardType="decimal-pad" placeholder="oder leer" style={styles.dateInput} />
            </View>
            <View style={styles.fieldRow}>
              <Text style={styles.label}>oder % vom Grundlohn</Text>
              <TextInput value={snProzent} onChangeText={setSnProzent} keyboardType="decimal-pad" placeholder="z. B. 100" style={styles.dateInput} />
            </View>
            <Text style={styles.hint}>Nur eines von Betrag oder Prozent ausfüllen (Prozent hat Vorrang).</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>
              <TouchableOpacity style={[styles.modalClose, { flex: 1 }]} onPress={function () { setShowSonderModal(false); }}>
                <Text style={styles.modalCloseText}>Abbrechen</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.saveBtn, { flex: 1, marginTop: 0 }]} onPress={saveSonderAusModal}>
                <Text style={styles.saveBtnText}>Speichern</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={showSonderMonat} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>Monat wählen</Text>
            <ScrollView style={{ maxHeight: 360 }}>
              {MONATE.map(function (name, i) {
                const m = i + 1;
                return (
                  <TouchableOpacity
                    key={name}
                    style={[styles.landOption, snMonat === m && styles.landOptionActive]}
                    onPress={function () {
                      setSnMonat(m);
                      setShowSonderMonat(false);
                    }}
                  >
                    <Text style={[styles.landOptionText, snMonat === m && { color: '#fff', fontWeight: '700' }]}>{name}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity style={styles.modalClose} onPress={function () { setShowSonderMonat(false); }}>
              <Text style={styles.modalCloseText}>Schließen</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  cardTitle: { fontSize: 16, fontWeight: '700', color: '#37474F', marginBottom: 8 },
  hint: { fontSize: 12, color: '#888', marginBottom: 12 },
  sonderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
    gap: 8,
  },
  sonderName: { fontSize: 14, fontWeight: '600', color: '#37474F' },
  sonderMeta: { fontSize: 12, color: '#888', marginTop: 2 },
  addButton: {
    backgroundColor: '#E8EAF6',
    borderRadius: 10,
    padding: 14,
    alignItems: 'center',
    marginTop: 8,
    borderWidth: 1,
    borderColor: '#9FA8DA',
    borderStyle: 'dashed',
  },
  addButtonText: { color: '#3949AB', fontWeight: '700', fontSize: 14 },
  fieldRow: { paddingVertical: 8 },
  label: { fontSize: 14, flex: 1, color: '#555' },
  dateInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    fontSize: 14,
    backgroundColor: '#f9f9f9',
    marginTop: 4,
  },
  landBtn: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#f5f5f5',
    borderRadius: 10,
    padding: 14,
  },
  landText: { fontSize: 15, fontWeight: '600', color: '#37474F' },
  landArrow: { fontSize: 13, color: '#5C6BC0', fontWeight: '600' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' },
  modalBox: { backgroundColor: '#fff', borderRadius: 16, padding: 20, width: '90%', maxWidth: 400, maxHeight: '80%' },
  modalTitle: { fontSize: 20, fontWeight: '700', color: '#37474F', marginBottom: 16 },
  modalClose: { padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#ddd', alignItems: 'center' },
  modalCloseText: { fontSize: 14, fontWeight: '600', color: '#666' },
  landOption: { padding: 14, borderBottomWidth: 1, borderBottomColor: '#f0f0f0', borderRadius: 8 },
  landOptionActive: { backgroundColor: '#2E7D32' },
  landOptionText: { fontSize: 15, color: '#37474F' },
  saveBtn: { backgroundColor: '#2E7D32', borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 8 },
  saveBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
});
