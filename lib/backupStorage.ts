import AsyncStorage from '@react-native-async-storage/async-storage';

export type BackupPayload = {
  app: 'MyShiftplanAI';
  version: 1;
  exportedAt: string;
  data: Record<string, string>;
};

export async function exportBackupJson(): Promise<string> {
  const keys = await AsyncStorage.getAllKeys();
  const pairs = await AsyncStorage.multiGet(keys);
  const data: Record<string, string> = {};
  for (const [k, v] of pairs) {
    if (typeof v === 'string') {
      data[k] = v;
    }
  }
  const payload: BackupPayload = {
    app: 'MyShiftplanAI',
    version: 1,
    exportedAt: new Date().toISOString(),
    data,
  };
  return JSON.stringify(payload, null, 2);
}

export async function restoreBackupJson(jsonText: string): Promise<number> {
  const parsed = JSON.parse(jsonText) as Partial<BackupPayload>;
  if (!parsed || parsed.app !== 'MyShiftplanAI' || !parsed.data || typeof parsed.data !== 'object') {
    throw new Error('Ungültige Sicherungsdatei.');
  }
  const entries: [string, string][] = [];
  for (const [k, v] of Object.entries(parsed.data)) {
    if (typeof v === 'string') {
      entries.push([k, v]);
    }
  }
  if (entries.length === 0) {
    throw new Error('Die Sicherungsdatei enthält keine Daten.');
  }
  await AsyncStorage.multiSet(entries);
  return entries.length;
}
