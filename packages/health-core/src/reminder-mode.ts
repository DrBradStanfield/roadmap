export type ReminderMode =
  | { kind: 'off' }
  | { kind: 'asking'; attempt: number }
  | { kind: 'on'; epoch: number }
  | { kind: 'paused'; epoch: number | null };

export type ReminderEvent =
  | { kind: 'incompatible' | 'read'; epoch: number | null }
  | { kind: 'compatible' | 'tappedOff' | 'erased' }
  | { kind: 'tappedOn'; attempt: number }
  | { kind: 'asked'; attempt: number; granted: boolean; epoch: number | null; askedAt: number | null; lastRead: number | null };

type Effect = { kind: 'refresh' } | { kind: 'askPermission' | 'resnapshotAndAsk'; attempt: number };

const off = { kind: 'off' } as const;
const refresh = { kind: 'refresh' } as const;

export function transition(mode: ReminderMode, event: ReminderEvent): { next: ReminderMode; effect: Effect | null } {
  const same = { next: mode, effect: null };
  const saved = 'epoch' in mode ? mode.epoch : null;
  const paused = { kind: 'paused', epoch: null } as const;
  switch (event.kind) {
    case 'erased':
      return { next: off, effect: null };
    case 'incompatible':
      if (event.epoch === null) return { next: { kind: 'paused', epoch: saved }, effect: null };
      if (saved === null) return same;
      return { next: event.epoch > saved ? paused : { kind: 'on', epoch: saved }, effect: null };
    case 'compatible':
      if (mode.kind !== 'paused') return same;
      return { next: saved === null ? off : { kind: 'on', epoch: saved }, effect: null };
    case 'read':
      if (event.epoch === null || saved === null) return same;
      if (mode.kind === 'on' && event.epoch !== saved) return { next: off, effect: null };
      return event.epoch > saved ? { next: paused, effect: null } : same;
    case 'tappedOff':
      if (mode.kind === 'off') return same;
      return { next: mode.kind === 'paused' ? paused : off, effect: refresh };
    case 'tappedOn': {
      const { attempt } = event;
      if (mode.kind === 'off') return { next: { kind: 'asking', attempt }, effect: { kind: 'resnapshotAndAsk', attempt } };
      if (mode.kind === 'on') return { next: mode, effect: { kind: 'askPermission', attempt } };
      return same;
    }
    case 'asked': {
      if (mode.kind === 'on') return { next: mode, effect: refresh };
      if (mode.kind !== 'asking' || event.attempt !== mode.attempt) return same;
      const before = event.askedAt ?? event.lastRead;
      const { granted, epoch } = event;
      return { next: granted && epoch !== null && before !== null && before >= epoch ? { kind: 'on', epoch } : off, effect: refresh };
    }
  }
}
