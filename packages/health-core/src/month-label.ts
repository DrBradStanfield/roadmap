export const MONTHS_FULL = [
  { value: '01', label: 'January' },
  { value: '02', label: 'February' },
  { value: '03', label: 'March' },
  { value: '04', label: 'April' },
  { value: '05', label: 'May' },
  { value: '06', label: 'June' },
  { value: '07', label: 'July' },
  { value: '08', label: 'August' },
  { value: '09', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
] as const;

/** "November 2026" for 2026-11, "15 March 2024" for 2024-03-15; anything else as it is. */
export function monthLabel(value: string): string {
  const m = /^(\d{4})-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/.exec(value);
  if (!m) return value;
  const monthYear = `${MONTHS_FULL[Number(m[2]) - 1].label} ${m[1]}`;
  return m[3] ? `${Number(m[3])} ${monthYear}` : monthYear;
}
