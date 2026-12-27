import * as Localization from 'expo-localization';
import type { HolidayRegionConfig } from './holidayRegion';
import { DEFAULT_HOLIDAY_REGION } from './holidayRegion';

export type ImportModalLang = 'de' | 'tr' | 'en';

export type ImportModalStrings = {
  importTitle: string;
  importAiSubtitle: string;
  importHintAuto: string;
  importHintPersonal: string;
  autoMode: string;
  autoModeSub: string;
  groupMode: string;
  groupModeSub: string;
  personalMode: string;
  personalModeSub: string;
  holidayRegion: string;
  countryLabel: string;
  stateLabel: string;
  quickPick: string;
  holidayRegionHintSuffix: string;
  camera: string;
  gallery: string;
  importStart: string;
  cancel: string;
  chooseGroup: string;
  chooseGroupSub: string;
  chooseGroupHint: string;
  hybridLabel: string;
  hybridSub: string;
  betaLabel: string;
  betaSub: string;
  betaWarn: string;
  hybridHint: string;
  pickGroup: string;
  hybridImportStart: string;
  betaImportStart: string;
  onboardingTitle: string;
  onboardingSub: string;
  onboardingStartDate: string;
  onboardingFirstShift: string;
  onboardingRhythm: string;
  onboardingRhythmKi: string;
  onboardingRhythmFallback: string;
  onboardingHolidays: string;
  onboardingHolidaysEmpty: string;
  onboardingConfirm: string;
  onboardingSegmentDays: string;
  shiftN: string;
  shiftS: string;
  shiftF: string;
  shiftFree: string;
};

const STRINGS: Record<ImportModalLang, ImportModalStrings> = {
  de: {
    importTitle: 'Schichtplan importieren',
    importAiSubtitle:
      'KI-gestützt — Ergebnis kann Fehler enthalten. Bitte Kalender prüfen und bei Bedarf korrigieren.',
    importHintAuto: 'Automatik',
    importHintPersonal: 'persönlichen Jahresplan',
    autoMode: 'Automatik (empfohlen)',
    autoModeSub: '',
    groupMode: 'Gruppen-Schichtplan',
    groupModeSub: 'Team-Raster, Hybrid oder Beta',
    personalMode: 'Persönlicher Jahresplan',
    personalModeSub: 'Oft genauer — trotzdem prüfen',
    holidayRegion: 'Feiertage (Land/Region)',
    countryLabel: 'Land',
    stateLabel: 'Bundesland (DE)',
    quickPick: 'Schnellauswahl',
    holidayRegionHintSuffix: '— gesetzliche Feiertage als FT (Rhythmus unverändert).',
    camera: '📷 Kamera',
    gallery: '🖼️ Galerie',
    importStart: 'Import starten',
    cancel: 'Abbrechen',
    chooseGroup: 'Welche Gruppe?',
    chooseGroupSub: 'Gruppen erkannt — genau eine auswählen',
    chooseGroupHint:
      'Wenn die KI eine markierte Zeile erkannt hat, ist sie vorausgewählt — du kannst die Auswahl ändern.',
    hybridLabel: 'Hybrid (empfohlen)',
    hybridSub: 'Rhythmus aus Startdatum',
    betaLabel: 'Beta: Foto komplett',
    betaSub: 'Alle sichtbaren Zellen per KI',
    betaWarn:
      'Beta: KI liest jedes sichtbare Kürzel — Fehler sind häufiger. Danach Kalender Stichprobe prüfen (z. B. 5 Tage/Monat) und unter Bearbeiten korrigieren.',
    hybridHint:
      'Hybrid: KI liefert nur Start + Block-Rhythmus (★F ignoriert). Feiertage berechnet die App nach Land/Region oben.',
    pickGroup: 'Eine Gruppe wählen',
    hybridImportStart: 'Hybrid-Import starten',
    betaImportStart: 'Beta-Import starten',
    onboardingTitle: 'Import bestätigen',
    onboardingSub: 'KI-Ergebnis prüfen — Rhythmus und Feiertage aus dem Foto.',
    onboardingStartDate: 'Startdatum (erste Schicht)',
    onboardingFirstShift: 'Erste Schicht',
    onboardingRhythm: 'Rhythmus (Arbeit + Frei)',
    onboardingRhythmKi: 'Chronologische Blöcke aus dem Raster (KI). Tageszahlen vor dem Bestätigen prüfen und bei Bedarf korrigieren.',
    onboardingRhythmFallback: 'Blocklängen N / S / F (Fallback)',
    onboardingHolidays: 'Erkannte Feiertage (★F)',
    onboardingHolidaysEmpty: 'Keine ★F-Tage im sichtbaren Ausschnitt erkannt.',
    onboardingConfirm: 'Bestätigen & Generieren',
    onboardingSegmentDays: 'Tage',
    shiftN: 'Nacht',
    shiftS: 'Spät',
    shiftF: 'Früh',
    shiftFree: 'Frei',
  },
  tr: {
    importTitle: 'Vardiya planı içe aktar',
    importAiSubtitle:
      'Yapay zeka destekli — sonuç hatalı olabilir. Lütfen takvimi kontrol edin ve gerekirse düzeltin.',
    importHintAuto: 'Otomatik',
    importHintPersonal: 'kişisel yıllık plan',
    autoMode: 'Otomatik (önerilen)',
    autoModeSub: '',
    groupMode: 'Grup vardiya planı',
    groupModeSub: 'Takım tablosu, hibrit veya beta',
    personalMode: 'Kişisel yıllık plan',
    personalModeSub: 'Genelde daha doğru — yine de kontrol edin',
    holidayRegion: 'Resmi tatiller (ülke/bölge)',
    countryLabel: 'Ülke',
    stateLabel: 'Eyalet (DE)',
    quickPick: 'Hızlı seçim',
    holidayRegionHintSuffix: '— resmi tatiller FT olarak (ritim değişmez).',
    camera: '📷 Kamera',
    gallery: '🖼️ Galeri',
    importStart: 'İçe aktarmayı başlat',
    cancel: 'İptal',
    chooseGroup: 'Hangi grup?',
    chooseGroupSub: 'grup algılandı — birini seçin',
    chooseGroupHint:
      'Yapay zeka işaretli bir satır bulduysa önceden seçilidir — seçimi değiştirebilirsiniz.',
    hybridLabel: 'Hibrit (önerilen)',
    hybridSub: 'Başlangıç tarihinden ritim',
    betaLabel: 'Beta: tüm fotoğraf',
    betaSub: 'Görünen tüm hücreler (YZ)',
    betaWarn:
      'Beta: YZ her görünen kodu okur — hata daha sık. Sonra takvimde örnek kontrol (ör. ayda 5 gün) ve düzenlemeden düzeltin.',
    hybridHint:
      'Hibrit: YZ yalnızca başlangıç + blok ritmi verir (★F yok sayılır). Tatilleri uygulama üstteki ülke/bölgeye göre hesaplar.',
    pickGroup: 'Bir grup seçin',
    hybridImportStart: 'Hibrit içe aktarmayı başlat',
    betaImportStart: 'Beta içe aktarmayı başlat',
    onboardingTitle: 'İçe aktarmayı onayla',
    onboardingSub: 'YZ sonucunu kontrol edin — ritim ve tatiller fotoğraftan.',
    onboardingStartDate: 'Başlangıç tarihi (ilk vardiya)',
    onboardingFirstShift: 'İlk vardiya',
    onboardingRhythm: 'Ritim (çalışma + boş)',
    onboardingRhythmKi: 'Kronolojik bloklar (YZ). Onaylamadan önce gün sayılarını kontrol edin ve gerekirse düzeltin.',
    onboardingRhythmFallback: 'N / S / F blok uzunlukları (yedek)',
    onboardingHolidays: 'Algılanan resmi tatiller (★F)',
    onboardingHolidaysEmpty: 'Görünür alanda ★F günü algılanmadı.',
    onboardingConfirm: 'Onayla ve oluştur',
    onboardingSegmentDays: 'Gün',
    shiftN: 'Gece',
    shiftS: 'Akşam',
    shiftF: 'Sabah',
    shiftFree: 'Boş',
  },
  en: {
    importTitle: 'Import shift plan',
    importAiSubtitle:
      'AI-assisted — results may contain errors. Please check the calendar and correct if needed.',
    importHintAuto: 'Automatic',
    importHintPersonal: 'personal annual plan',
    autoMode: 'Automatic (recommended)',
    autoModeSub: '',
    groupMode: 'Group shift plan',
    groupModeSub: 'Team grid, hybrid or beta',
    personalMode: 'Personal annual plan',
    personalModeSub: 'Often more accurate — still verify',
    holidayRegion: 'Public holidays (country/region)',
    countryLabel: 'Country',
    stateLabel: 'State (DE)',
    quickPick: 'Quick pick',
    holidayRegionHintSuffix: '— public holidays as FT (rhythm unchanged).',
    camera: '📷 Camera',
    gallery: '🖼️ Gallery',
    importStart: 'Start import',
    cancel: 'Cancel',
    chooseGroup: 'Which group?',
    chooseGroupSub: 'groups detected — pick exactly one',
    chooseGroupHint:
      'If the AI detected a highlighted row, it is pre-selected — you can change the selection.',
    hybridLabel: 'Hybrid (recommended)',
    hybridSub: 'Rhythm from start date',
    betaLabel: 'Beta: full photo',
    betaSub: 'All visible cells via AI',
    betaWarn:
      'Beta: AI reads every visible code — errors are more common. Then spot-check the calendar (e.g. 5 days/month) and fix under Edit.',
    hybridHint:
      'Hybrid: AI only provides start + block rhythm (★F ignored). Holidays are computed from country/region above.',
    pickGroup: 'Pick a group',
    hybridImportStart: 'Start hybrid import',
    betaImportStart: 'Start beta import',
    onboardingTitle: 'Confirm import',
    onboardingSub: 'Review AI result — rhythm and holidays from the photo.',
    onboardingStartDate: 'Start date (first shift)',
    onboardingFirstShift: 'First shift',
    onboardingRhythm: 'Rhythm (work + off)',
    onboardingRhythmKi: 'Chronological blocks from scan (AI). Check the day counts and correct them before confirming.',
    onboardingRhythmFallback: 'Block lengths N / S / F (fallback)',
    onboardingHolidays: 'Detected holidays (★F)',
    onboardingHolidaysEmpty: 'No ★F days detected in the visible section.',
    onboardingConfirm: 'Confirm & generate',
    onboardingSegmentDays: 'days',
    shiftN: 'Night',
    shiftS: 'Late',
    shiftF: 'Early',
    shiftFree: 'Off',
  },
};

export function resolveImportModalLang(languageCode?: string | null): ImportModalLang {
  const lc = String(languageCode ?? '')
    .toLowerCase()
    .split('-')[0];
  if (lc === 'de') return 'de';
  if (lc === 'tr') return 'tr';
  return 'en';
}

export function getImportModalStrings(lang: ImportModalLang): ImportModalStrings {
  return STRINGS[lang] ?? STRINGS.de;
}

export type DeviceLocaleSnapshot = {
  lang: ImportModalLang;
  languageCode: string;
  regionCode?: string;
  timeZone?: string;
};

/** Safe on web when native locale APIs are missing. */
export function detectDeviceLocale(): DeviceLocaleSnapshot {
  try {
    const locales = Localization.getLocales();
    const primary = locales?.[0];
    const calendars = Localization.getCalendars();
    const cal = calendars?.[0];
    const languageCode = primary?.languageCode ?? primary?.languageTag?.split('-')[0] ?? 'de';
    return {
      lang: resolveImportModalLang(languageCode),
      languageCode,
      regionCode: primary?.regionCode ?? undefined,
      timeZone: cal?.timeZone ?? undefined,
    };
  } catch {
    return {
      lang: 'de',
      languageCode: 'de',
      regionCode: 'DE',
      timeZone: 'Europe/Berlin',
    };
  }
}

const HOLIDAY_COUNTRY_BY_REGION: Record<string, string> = {
  DE: 'DE',
  AT: 'AT',
  NL: 'NL',
  TR: 'TR',
};

/** Initial holiday region from device locale (TR/DE/AT/NL presets). */
export function detectHolidayRegionFromDevice(snapshot?: DeviceLocaleSnapshot): HolidayRegionConfig {
  try {
    const { regionCode, timeZone } = snapshot ?? detectDeviceLocale();
    const cc = String(regionCode ?? '')
      .trim()
      .toUpperCase();
    const country = HOLIDAY_COUNTRY_BY_REGION[cc];
    if (country === 'TR' || country === 'AT' || country === 'NL') {
      return { country };
    }
    if (country === 'DE') {
      const state = timeZone === 'Europe/Berlin' ? 'NW' : 'NW';
      return { country: 'DE', state };
    }
    return { ...DEFAULT_HOLIDAY_REGION };
  } catch {
    return { ...DEFAULT_HOLIDAY_REGION };
  }
}

export function formatChooseGroupSub(count: number, lang: ImportModalLang): string {
  if (lang === 'de') return `${count} Gruppen erkannt — genau eine auswählen`;
  if (lang === 'tr') return `${count} grup algılandı — birini seçin`;
  return `${count} groups detected — pick exactly one`;
}

export function buildImportHint(
  lang: ImportModalLang,
  strings: ImportModalStrings,
  personalPlanHint: string,
): string {
  if (lang === 'de') {
    return `Standard ist ${strings.importHintAuto}: Die KI erkennt Gruppen-Schichtplan (mehrere Team-Zeilen) oder ${strings.importHintPersonal} (Monate als Zeilen, Tage 1–31). ${personalPlanHint}`;
  }
  if (lang === 'tr') {
    return `Varsayılan ${strings.importHintAuto}: YZ grup planı (birden fazla takım satırı) veya ${strings.importHintPersonal} (aylar satır, günler 1–31) algılar. ${personalPlanHint}`;
  }
  return `Default is ${strings.importHintAuto}: AI detects group shift plan (multiple team rows) or ${strings.importHintPersonal} (months as rows, days 1–31). ${personalPlanHint}`;
}
