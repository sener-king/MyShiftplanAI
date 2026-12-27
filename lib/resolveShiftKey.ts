/**
 * Löst gespeicherte Plan-Werte (Key oder Kürzel/Name) in einen bekannten Schicht-Key auf.
 * Bei mehrdeutigem Kürzel-Match (mehrere Treffer gleicher Stufe) → undefined, damit nicht
 * stillschweigend z. B. Urlaub vs. Tagschicht verwechselt wird.
 */
export function resolveShiftKey(
  rawShiftKey: string | undefined,
  allShifts: Record<string, { kuerzel?: string; name?: string } | undefined>
): string | undefined {
  if (!rawShiftKey) return undefined;
  if (allShifts[rawShiftKey]) return rawShiftKey;

  const normalizedRaw = String(rawShiftKey).trim().toLowerCase();
  type Rank = 0 | 1 | 2;
  const matches: { key: string; rank: Rank }[] = [];

  for (const [key, shift] of Object.entries(allShifts)) {
    if (!shift) continue;
    const nk = String(key).trim().toLowerCase();
    const ku = String(shift.kuerzel || '').trim().toLowerCase();
    const nm = String(shift.name || '').trim().toLowerCase();
    if (normalizedRaw === nk) matches.push({ key, rank: 0 });
    else if (ku && normalizedRaw === ku) matches.push({ key, rank: 1 });
    else if (nm && normalizedRaw === nm) matches.push({ key, rank: 2 });
  }

  if (matches.length === 0) return undefined;
  if (matches.length === 1) return matches[0].key;

  const byRank = (r: Rank) => matches.filter((m) => m.rank === r);
  const r0 = byRank(0);
  if (r0.length === 1) return r0[0].key;
  const r1 = byRank(1);
  if (r1.length === 1) return r1[0].key;
  const r2 = byRank(2);
  if (r2.length === 1) return r2[0].key;

  return undefined;
}
