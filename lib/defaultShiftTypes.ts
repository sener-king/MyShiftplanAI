import { shiftCellColors } from './designTokens';

function c(key: string): string {
  return shiftCellColors[key] || shiftCellColors.FREE;
}

/** Zentrale Schicht-Metadaten (Farben aus Stitch-System). */
export const DEFAULT_SHIFTS: Record<
  string,
  { name: string; kuerzel: string; time: string; color: string; stunden: number }
> = {
  F: { name: 'Frühschicht', kuerzel: 'F', time: '06:00-14:00', color: c('F'), stunden: 8 },
  /** Viele Gruppenpläne: „T“ = Tagschicht — Key TAG vermeidet Kollision mit Urlaub (VACATION). */
  TAG: { name: 'Tagschicht', kuerzel: 'T', time: '06:00-14:00', color: c('TAG'), stunden: 8 },
  S: { name: 'Spätschicht', kuerzel: 'S', time: '14:00-22:00', color: c('S'), stunden: 8 },
  N: { name: 'Nachtschicht', kuerzel: 'N', time: '22:00-06:00', color: c('N'), stunden: 8 },
  AZV: { name: 'AZV', kuerzel: 'Z', time: 'Frei', color: c('AZV'), stunden: 0 },
  FREE: { name: 'Frei', kuerzel: '', time: '', color: c('FREE'), stunden: 0 },
  WE: { name: 'Wochenende', kuerzel: 'WE', time: '', color: c('WE'), stunden: 0 },
  VACATION: { name: 'Urlaub', kuerzel: 'Url', time: '', color: c('VACATION'), stunden: 0 },
  TV: { name: 'TV', kuerzel: 'TV', time: '', color: c('TV'), stunden: 0 },
  NS: { name: 'Frei AG', kuerzel: 'NS', time: '', color: c('NS'), stunden: 0 },
  O: { name: 'FN-Frei', kuerzel: 'O', time: '', color: c('O'), stunden: 0 },
  HOLIDAY: { name: 'Feiertag', kuerzel: 'FT', time: '', color: c('HOLIDAY'), stunden: 0 },
  MTV: { name: 'Freischicht MTV', kuerzel: '>', time: '', color: c('AZV'), stunden: 0 },
  FN: { name: 'Freischicht Nacht', kuerzel: '0', time: '', color: c('O'), stunden: 0 },
  MA: { name: 'Mehrarbeit', kuerzel: 'MA', time: 'Variabel', color: c('MA'), stunden: 0 },
  BDAY: { name: 'Geburtstag', kuerzel: 'BD', time: '', color: c('BDAY'), stunden: 0 },
  K: { name: 'Krank', kuerzel: 'K', time: '', color: c('K'), stunden: 0 },
  TU: { name: 'Tarifurlaub', kuerzel: 'TU', time: '', color: c('TU'), stunden: 0 },
  MINUS: { name: 'Minusstunden', kuerzel: 'M-', time: 'Abbau', color: c('MINUS'), stunden: 0 },
  TS: { name: 'Test', kuerzel: 'TS', time: '', color: c('TS'), stunden: 0 },
  PLUS: { name: 'Plusstunden', kuerzel: 'M+', time: 'Aufbau', color: c('PLUS'), stunden: 0 },
};
