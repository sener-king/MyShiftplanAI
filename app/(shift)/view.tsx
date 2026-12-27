import { useEffect } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { palette } from '../../lib/designTokens';

export default function ViewScreen() {
  const router = useRouter();

  useEffect(function () {
    router.replace('/(calendar)/year-view');
  }, [router]);

  return (
    <View style={styles.root}>
      <ActivityIndicator size="large" color={palette.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: palette.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
