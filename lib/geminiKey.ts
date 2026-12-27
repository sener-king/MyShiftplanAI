import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

const STORAGE_GEMINI_KEY = '@gemini_api_key';

export async function getGeminiApiKey(): Promise<string> {
  const stored = await AsyncStorage.getItem(STORAGE_GEMINI_KEY);
  if (stored?.trim()) return stored.trim();
  const extraKey = Constants.expoConfig?.extra?.geminiApiKey;
  if (typeof extraKey === 'string' && extraKey.trim()) return extraKey.trim();
  return (process.env.EXPO_PUBLIC_GEMINI_API_KEY || '').trim();
}

export async function setGeminiApiKey(key: string): Promise<void> {
  await AsyncStorage.setItem(STORAGE_GEMINI_KEY, key.trim());
}
