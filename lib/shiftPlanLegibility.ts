/** Kontrast-Textfarbe für Schichtzellen (#11141a auf hellen Farben, #e3e7f0 auf dunklen). */
export function getContrastTextColor(hexColor: string): string {
  const hex = String(hexColor || '').replace('#', '').trim();
  if (hex.length !== 6) return '#e3e7f0';
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  if ([r, g, b].some((v) => Number.isNaN(v))) return '#e3e7f0';
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.58 ? '#11141a' : '#f8fafc';
}
