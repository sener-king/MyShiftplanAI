import Constants from 'expo-constants';
import { NativeModules, Platform } from 'react-native';
import { assertHaikuReachable } from './haikuReachability';

/** Letzter Fallback, wenn weder .env noch Metro-Host ermittelt werden kann. */
const LOCAL_IP_FALLBACK = '192.168.178.35';

function extraApiBaseUrl(): string {
  const raw = Constants.expoConfig?.extra?.apiBaseUrl;
  return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
}

/**
 * Gleiche LAN-IP wie der Metro-Packager (steckt in scriptURL), damit Expo Go und API auf einem Rechner liegen.
 * Ohne das nutzt die App oft eine veraltete feste IP → "KI-Server nicht erreichbar".
 */
function lanHostFromMetroBundle(): string | null {
  if (Platform.OS === 'web') return null;
  try {
    const scriptURL = NativeModules?.SourceCode?.scriptURL;
    if (typeof scriptURL !== 'string') return null;
    const m = scriptURL.match(/^https?:\/\/([^/:?]+)/);
    const host = m?.[1]?.trim();
    if (!host || host === 'localhost' || host === '127.0.0.1') return null;
    return host;
  } catch {
    return null;
  }
}

/** Web: gleicher Host wie die Expo-Seite (localhost oder LAN), damit /health vom PC aus erreichbar ist. Native: EXPO_PUBLIC_API_BASE_URL, sonst Metro-LAN-Host, sonst Fallback-IP. */
function resolveApiBaseUrl(): string {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.location?.hostname) {
      return `http://${window.location.hostname}:3001`;
    }
    return 'http://localhost:3001';
  }
  const fromEnv = extraApiBaseUrl();
  if (fromEnv) {
    return fromEnv;
  }
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    const metroHost = lanHostFromMetroBundle();
    if (metroHost) {
      return `http://${metroHost}:3001`;
    }
  }
  return `http://${LOCAL_IP_FALLBACK}:3001`;
}

export const API_BASE_URL = resolveApiBaseUrl();

export const API_ENDPOINTS = {
  analyzeSalary: `${API_BASE_URL}/api/analyze`,
  analyzeShiftplan: `${API_BASE_URL}/api/analyze/schichtplan`,
  analyzeSondereintraege: `${API_BASE_URL}/api/analyze/sondereintraege`,
  health: `${API_BASE_URL}/health`,
};

export type ServerHealthResult =
  | { ok: true; message: string }
  | { ok: false; message: string };

/** GET /health — für Alerts ohne try/catch im UI (z. B. Import-Modal). */
export async function checkServerHealth(): Promise<ServerHealthResult> {
  try {
    await assertHaikuReachable(API_BASE_URL);
    return { ok: true, message: '' };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, message };
  }
}

/** Vor Schichtplan-Analyse (apiConfig-IP); sofortige Meldung wenn node server.js nicht läuft. */
export function assertShiftplanApiReachable(): Promise<void> {
  return assertHaikuReachable(API_BASE_URL);
}
