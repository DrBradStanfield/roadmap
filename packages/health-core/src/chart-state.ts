/** Reading days exclude corrections no longer active and medication markers (US-77 AC47). */
export function chartState(readingDays: string[], metric: string) {
  if (!readingDays.length) return { kind: 'empty' } as const;
  if (new Set(readingDays).size > 1) return { kind: 'chart' } as const;
  const word = metric === 'blood_pressure' ? 'reading' : 'value';
  return { kind: 'single', line: `A trend shows once there is another ${word}.` } as const;
}
