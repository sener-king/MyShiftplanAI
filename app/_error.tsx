import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { palette } from '../lib/designTokens';

type ErrorProps = {
  error: Error;
  retry: () => void;
};

/** Ersetzt die generische Expo-Meldung durch verständliche deutsche Hinweise. */
export function ErrorBoundary({ error, retry }: ErrorProps) {
  const router = useRouter();
  const message = String(error?.message ?? error ?? 'Unbekannter Fehler').trim();

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Es ist ein Fehler aufgetreten</Text>
      <Text style={styles.body}>
        {message ||
          'Die App ist an einer unerwarteten Stelle abgebrochen. Bitte erneut versuchen oder den Import neu starten.'}
      </Text>
      <TouchableOpacity style={styles.btnPrimary} onPress={retry}>
        <Text style={styles.btnText}>Erneut versuchen</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.btnSecondary} onPress={() => router.replace('/')}>
        <Text style={styles.btnTextSecondary}>Zur Startseite</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
    backgroundColor: palette.surface,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: palette.onSurface,
    marginBottom: 12,
  },
  body: {
    fontSize: 15,
    lineHeight: 22,
    color: palette.onSurfaceVariant,
    marginBottom: 24,
  },
  btnPrimary: {
    backgroundColor: palette.primary,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  btnSecondary: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },
  btnText: {
    color: palette.onPrimary,
    fontWeight: '700',
    fontSize: 16,
  },
  btnTextSecondary: {
    color: palette.onSurface,
    fontWeight: '600',
    fontSize: 16,
  },
});

export default ErrorBoundary;
