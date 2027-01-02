// Parsed cells are strings, finite numbers, booleans or null. Key order can differ across clients.
export const labRowKey = <T extends object>(row: T, fields?: (keyof T & string)[]): string => JSON.stringify(row, fields ?? Object.keys(row).sort());

export function distinctLabRows<T extends object>(rows: readonly T[], fields?: (keyof T & string)[]): T[] {
  const seen = new Set<string>();
  return rows.filter(row => {
    const key = labRowKey(row, fields);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
