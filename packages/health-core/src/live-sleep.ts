import { covered, liveDisplay, liveSummary, nightDay } from './live-maths';

const detail = ['rem', 'light', 'deep'];
export const sleepRules = {
  unstaged: 'session', rankSourcesBy: detail, rows: ['awake', ...detail],
  headlines: [
    { field: 'asleep', draw: ['asleep', 'awake'], title: 'timeAsleep', average: 'averageAsleep', summary: 'asleep' },
    { field: 'session', draw: ['session'], title: 'session', average: 'session', summary: 'asleep' },
  ],
  stageSummary: 'average',
} as const;

type Stage = { start: number; end: number; type: string; day?: string; hour?: number };
type Session = { start: number; end: number; day: string; hour: number; source: string; stages: Stage[] };
type Segment = Stage & { source: string; group: string };
const groups: Record<string, string> = liveDisplay.stages;
const { sleeping } = liveDisplay.stages;
const lengthOf = (rows: Segment[]) => covered(rows.map(s => [s.start, s.end]));

function segments(session: Session): Segment[] {
  const { source, start, end, stages } = session;
  if (!stages.length) return [{ source, start, end, type: sleepRules.unstaged, group: sleepRules.unstaged }];
  return stages.flatMap(stage => {
    const group = Object.prototype.hasOwnProperty.call(groups, stage.type) ? groups[stage.type] : undefined;
    if (!group || stage.end <= stage.start) return [];
    const type = detail.includes(stage.type) ? stage.type : group;
    return [{ ...stage, type, group, source }];
  });
}

function night(day: string, all: Segment[]) {
  const ranked = all.filter(s => sleepRules.rankSourcesBy.includes(s.type));
  const sources = [...new Set(ranked.map(s => s.source))].sort();
  const winner = sources.map(source => ({ source, score: lengthOf(ranked.filter(s => s.source === source)) }))
    .sort((a, b) => b.score - a.score)[0]?.source;
  const chosen = winner === undefined ? all : all.filter(s => s.source === winner).map(s =>
    s.type === sleepRules.unstaged ? { ...s, type: sleeping, group: sleeping } : s);
  for (const rule of sleepRules.headlines) {
    const duration = lengthOf(chosen.filter(s => s.group === rule.field));
    if (!duration) continue;
    const stages = Object.fromEntries((winner === undefined ? [] : sleepRules.rows)
      .map(type => [type, lengthOf(chosen.filter(s => s.type === type))]));
    return { day, field: rule.field, duration, stages };
  }
  return undefined;
}

export function sleepNights(sessions: Session[], today: string) {
  const days = new Map<string, Segment[]>();
  for (const session of sessions) {
    if (session.end <= session.start) continue;
    for (const segment of segments(session)) {
      const day = nightDay(segment.day ?? session.day, segment.hour ?? session.hour);
      if (day > today) continue;
      const rows = days.get(day) ?? [];
      rows.push(segment);
      days.set(day, rows);
    }
  }
  return [...days.keys()].sort().flatMap(day => night(day, days.get(day)!) ?? []);
}

export function sleepAverage(nights: ReturnType<typeof sleepNights>) {
  for (const rule of sleepRules.headlines) {
    const held = nights.filter(n => n.field === rule.field);
    const duration = liveSummary(held.map(n => n.duration), rule.summary);
    if (duration === null) continue;
    const stages = Object.fromEntries(sleepRules.rows.flatMap(type => {
      const average = liveSummary(held.map(n => n.stages[type] ?? null), sleepRules.stageSummary);
      return average === null ? [] : [[type, average]];
    }));
    return { field: rule.field, duration, stages };
  }
  return undefined;
}
