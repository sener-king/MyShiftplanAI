import AsyncStorage from '@react-native-async-storage/async-storage';
import { shiftCellColors } from './designTokens';

export const STORAGE_CUSTOM_SHIFT_COLORS = '@custom_shift_colors';

export const COLOR_SWATCHES = [
  '#90CAF9', // Hellblau
  '#3B82F6', // Blau
  '#FFB74D', // Orange
  '#F59E0B', // Bernstein
  '#B39DDB', // Lila
  '#8B5CF6', // Violett
  '#881337', // Rubinrot
  '#EF4444', // Rot
  '#66BB6A', // Grün
  '#10B981', // Smaragd
  '#80DEEA', // Türkis
  '#F48FB1', // Pink
  '#2B303B', // Dunkelgrau
  '#546E7A', // Schiefer
  '#FFF176', // Gelb
  '#EF9A9A', // Koralle
];

export async function loadShiftColors(): Promise<Record<string, string>> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_CUSTOM_SHIFT_COLORS);
    if (!raw) return { ...shiftCellColors };
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...shiftCellColors };
    }
    return { ...shiftCellColors, ...(parsed as Record<string, string>) };
  } catch {
    return { ...shiftCellColors };
  }
}

export async function saveShiftColor(code: string, hexColor: string): Promise<Record<string, string>> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_CUSTOM_SHIFT_COLORS);
    const current =
      raw && typeof JSON.parse(raw) === 'object' ? (JSON.parse(raw) as Record<string, string>) : {};
    const nextOverrides = { ...current, [code]: hexColor };
    await AsyncStorage.setItem(STORAGE_CUSTOM_SHIFT_COLORS, JSON.stringify(nextOverrides));
    return { ...shiftCellColors, ...nextOverrides };
  } catch {
    return { ...shiftCellColors, [code]: hexColor };
  }
}

export async function resetShiftColors(): Promise<Record<string, string>> {
  await AsyncStorage.removeItem(STORAGE_CUSTOM_SHIFT_COLORS);
  return { ...shiftCellColors };
}
