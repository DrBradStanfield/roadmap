
// 'defer' means advance after a short pause unless another key arrives.
// Never jump into a diastolic that holds text.
export const BP_ADVANCE_WORDS = ['advance', 'defer', 'stay'] as const;
export type BpAdvance = typeof BP_ADVANCE_WORDS[number];
export const ADVANCE_PAUSE_MS = 800;
export function bpSysAdvance(typed: string, diastolic = ''): BpAdvance {
  const t = typed.trim();
  if (diastolic !== '' || !/^\d+$/.test(t)) return 'stay';
  const n = Number(t);
  if (t.length >= 3) return n >= 100 && n <= 250 ? 'advance' : 'stay';
  if (t.length === 2) return n >= 60 && n <= 99 ? 'defer' : 'stay';
  return 'stay';
}

export function bpDiaAdvance(typed: string): Exclude<BpAdvance, 'defer'> {
  const t = typed.trim();
  if (!/^\d{2,3}$/.test(t)) return 'stay';
  const n = Number(t);
  return n >= 40 && n <= 150 ? 'advance' : 'stay';
}
