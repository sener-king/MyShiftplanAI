/**
 * Europa-weite Beträge/Std. aus OCR-Text → Zahl (nur JS, keine KI).
 * DE/TR/AT: "3.534,00" | UK/US: "3,534.00" | FR-Leerzeichen: "3 534,00"
 */
export function parseEuroFloat(text: string | null | undefined): number {
  if (text == null) return 0;
  let s = String(text).trim();
  if (s === '' || s === '-' || s === '—') return 0;
  s = s.replace(/\u00a0/g, '').replace(/\u202f/g, '').replace(/\s/g, '');

  const hasComma = s.indexOf(',') >= 0;
  const hasDot = s.indexOf('.') >= 0;

  if (hasComma && hasDot) {
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    const normalized = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    const n = parseFloat(normalized);
    return Number.isFinite(n) ? n : 0;
  }
  if (hasComma && !hasDot) {
    const n = parseFloat(s.replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

export function parseGermanFloat(value: string | number | null | undefined): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  const raw = String(value ?? '').trim();
  if (!raw) return 0;
  const normalized = raw
    .replace(/\s+/g, '')
    .replace(/\.(?=\d{3}(?:\D|$))/g, '')
    .replace(',', '.');
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function formatEuro(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString('de-DE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + ' €';
}
