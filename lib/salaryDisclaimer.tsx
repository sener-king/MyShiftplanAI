import { View, Text, StyleSheet } from 'react-native';

/**
 * Pflicht-Hinweis: keine professionelle Lohnabrechnung, nur Schätzung aus Schichtplan.
 */
export function SalaryDisclaimer() {
  return (
    <View style={styles.box}>
      <Text style={styles.title}>⚠️ Wichtiger Hinweis</Text>
      <Text style={styles.body}>
        Diese Berechnung ist eine Schätzung basierend auf deinem Schichtplan. Abweichungen zur echten Abrechnung sind
        möglich durch:{'\n'}• Vormonat-Korrekturen{'\n'}• Steuerliche Änderungen{'\n'}• Betriebliche Sonderfaktoren
        {'\n\n'}Für rechtliche Fragen wende dich an dein Personalbüro.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: '#FFF3E0',
    borderRadius: 10,
    padding: 12,
    marginBottom: 15,
    borderLeftWidth: 4,
    borderLeftColor: '#FF9800',
  },
  title: { fontWeight: 'bold', color: '#E65100' },
  body: { color: '#BF360C', marginTop: 5, fontSize: 12, lineHeight: 18 },
});
