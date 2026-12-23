type RowTarget = { full: string; bare: string | null; alone: string | null };

export function printedRange(low: number | null, high: number | null): RowTarget | null {
  if (low == null && high == null) return null;
  const bare = low != null && high != null ? `${low}–${high}` : high != null ? `<${high}` : `>${low}`;
  // full is the grid range without units. A printed "<5" is stored as referenceHigh 5.
  return { full: `Ref: ${low ?? '–'}–${high ?? '–'}`, bare: `Ref ${bare}`, alone: `Ref ${bare}` };
}
