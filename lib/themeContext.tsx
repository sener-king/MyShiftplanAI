import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemeMode = 'dark' | 'light';

export const STORAGE_THEME_MODE = '@theme_mode';

export type AppPalette = {
  background: string;
  surface: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  onSurface: string;
  onSurfaceVariant: string;
  primary: string;
  onPrimary: string;
  outlineVariant: string;
  success: string;
  warning: string;
  error: string;
};

export const DARK_PALETTE: AppPalette = {
  background: '#11141a',
  surface: '#171a21',
  surfaceContainer: '#1d2027',
  surfaceContainerHigh: '#262a33',
  onSurface: '#e3e7f0',
  onSurfaceVariant: '#9ba3b4',
  primary: '#adc6ff',
  onPrimary: '#0e244d',
  outlineVariant: '#313642',
  success: '#4ade80',
  warning: '#fbbf24',
  error: '#f87171',
};

export const LIGHT_PALETTE: AppPalette = {
  background: '#f4f6fa',
  surface: '#ffffff',
  surfaceContainer: '#ffffff',
  surfaceContainerHigh: '#e9eef6',
  onSurface: '#111827',
  onSurfaceVariant: '#4b5563',
  primary: '#1d4ed8',
  onPrimary: '#ffffff',
  outlineVariant: '#d1d9e6',
  success: '#15803d',
  warning: '#b45309',
  error: '#dc2626',
};

type ThemeContextValue = {
  mode: ThemeMode;
  colors: AppPalette;
  toggleMode: () => void;
  setMode: (next: ThemeMode) => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  colors: DARK_PALETTE,
  toggleMode: () => {},
  setMode: () => {},
});

export function ThemeModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('dark');

  useEffect(() => {
    void AsyncStorage.getItem(STORAGE_THEME_MODE).then((raw) => {
      if (raw === 'light' || raw === 'dark') {
        setModeState(raw);
      }
    });
  }, []);

  function setMode(next: ThemeMode) {
    setModeState(next);
    void AsyncStorage.setItem(STORAGE_THEME_MODE, next);
  }

  function toggleMode() {
    setMode(mode === 'dark' ? 'light' : 'dark');
  }

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      colors: mode === 'light' ? LIGHT_PALETTE : DARK_PALETTE,
      toggleMode,
      setMode,
    }),
    [mode]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useAppTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
