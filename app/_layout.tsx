import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';
import { ThemeModeProvider, useAppTheme } from '../lib/themeContext';

function RootNavigator() {
  const { mode, colors } = useAppTheme();
  const baseTheme = mode === 'light' ? DefaultTheme : DarkTheme;
  const navTheme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      background: colors.background,
      card: colors.surfaceContainer,
      text: colors.onSurface,
      border: colors.outlineVariant,
      primary: colors.primary,
    },
  };

  return (
    <ThemeProvider value={navTheme}>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="(calendar)" />
        <Stack.Screen name="(shift)" />
        <Stack.Screen name="(vacation)" />
        <Stack.Screen name="(salary)" />
        <Stack.Screen name="(payslip)" />
        <Stack.Screen name="(optimize)" />
        <Stack.Screen name="(settings)" />
      </Stack>
      <StatusBar style={mode === 'light' ? 'dark' : 'light'} />
    </ThemeProvider>
  );
}

export default function RootLayout() {
  return (
    <ThemeModeProvider>
      <RootNavigator />
    </ThemeModeProvider>
  );
}
