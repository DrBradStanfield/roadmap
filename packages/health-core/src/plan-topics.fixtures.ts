import type { LabValueRow } from './lab-series';
import type { PlanTopicFacts, TopicRow } from './plan-topics';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lab tests by name; `core` ones are a blood test's own row (US-66 AC7), never a lab-test row. */
const LABS = ['egfr', 'vitamin_d', 'ferritin', 'tsh'];
const CORE_LABS = ['hba1c', 'ldl'];

export function shuffle<T>(r: () => number, xs: readonly T[]): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function rowFacts(seed: number): PlanTopicFacts {
  const r = mulberry32(seed);
  const coin = (p: number) => r() < p;
  const some = (xs: readonly string[], p: number) => xs.filter(() => coin(p));
  const labValues: Array<LabValueRow & { core?: boolean }> = [...some(LABS, 0.5), ...some(CORE_LABS, 0.5).map((m) => `core:${m}`)].flatMap((name, i) => {
    const metricName = name.replace('core:', '');
    const row = { id: `lab-${i}`, metricName, value: 1 + i, unit: 'u', recordedAt: `2026-0${1 + (i % 9)}-15T00:00:00Z`, status: coin(0.15) ? 'entered-in-error' : 'active' };
    return [name.startsWith('core:') ? { ...row, core: true } : row];
  });
  const facts: PlanTopicFacts = {
    formFull: coin(0.85),
    derived: { whtr: coin(0.5), nonHdl: coin(0.5), egfr: coin(0.5) },
    weightAskedWithHeight: coin(0.3),
    labValues: shuffle(r, labValues),
    deviceHealth: coin(0.5),
    screeningNote: false,
  };
  return facts;
}

export const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);
export const rowName = (row: TopicRow) => (row.kind === 'core' ? row.metric : row.kind === 'lab' ? `lab:${row.seriesKey}` : row.kind);
