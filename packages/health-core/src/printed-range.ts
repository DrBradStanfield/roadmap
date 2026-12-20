type RowTarget = { full: string; bare: string | null; alone: string | null };

/** A lab's printed range: "Ref: 135–145" in the grid, as the upload review
 *  prints it, and "Ref 135–145", "Ref <5" or "Ref >40" in a row, as labs
 *  mostly print a one-sided range (a printed "<5" is stored as referenceHigh 5). */
export function printedRange(low: number | null, high: number | null): RowTarget | null {
  if (low == null && high == null) return null;
  const bare = low != null && high != null ? `${low}–${high}` : high != null ? `<${high}` : `>${low}`;
  // The range comes without its unit, and a lab test's row always has a value: `alone` is `bare`.
  return { full: `Ref: ${low ?? '–'}–${high ?? '–'}`, bare: `Ref ${bare}`, alone: `Ref ${bare}` };
}
