import { expect, it } from 'vitest';
import * as leave from './cloud-leave';
import * as erase from './erase-machine';
import * as move from './move-test-flow';
import * as reminder from './reminder-mode';
import * as save from './save-state';
import * as units from './units-machine';

function machine<S, E, M extends string>(
  start: S, mode: (state: S) => M, declared: Record<M, true>,
  events: (state: S) => E[], step: (state: S, event: E) => S,
  key: (state: S) => string = JSON.stringify,
) {
  return () => {
    const queue = new Map([[key(start), start]]);
    const reached = new Set<M>();
    for (const state of queue.values()) {
      const here = mode(state);
      reached.add(here);
      let canLeave = false;
      for (const event of events(state)) {
        const next = step(state, event);
        const there = mode(next);
        if (!Object.prototype.hasOwnProperty.call(declared, there)) throw new Error(`${here} returned ${there}`);
        if (there !== here) canLeave = true;
        const id = key(next);
        if (!queue.has(id)) queue.set(id, next);
      }
      expect(canLeave, key(state)).toBe(true);
    }
    expect(reached).toEqual(new Set(Object.keys(declared)));
  };
}

function leaveEvents(): leave.LeaveEvent[] {
  const events: leave.LeaveEvent[] = [{ type: 'confirmed' }, { type: 'cancelled' }];
  const outcomes: leave.LeaveOutcome[] = [
    { kind: 'done', copied: true }, { kind: 'done', copied: false }, { kind: 'refused' },
    { kind: 'failed' }, { kind: 'unreachable' }, { kind: 'eraseUnsent' }, { kind: 'eraseRefused' },
  ];
  for (const connected of [null, 'dropbox', 'google-drive'] as const) {
    events.push({ type: 'providerChanged', connected });
    for (const held of [null, 'none', 'transient', 'definite', 'unknown', 'expired']) {
      events.push({ type: 'answered', connected, held });
    }
    if (!connected) continue;
    const purposes: leave.LeavePurpose[] = [
      { kind: 'disconnect' }, { kind: 'switchTo', provider: connected === 'dropbox' ? 'google-drive' : 'dropbox' },
    ];
    for (const purpose of purposes) {
      events.push({ type: 'tapped', provider: connected, purpose });
      for (const outcome of outcomes) events.push({ type: 'ended', from: connected, purpose, outcome });
    }
  }
  return events;
}

const initial = JSON.stringify([0, null]);
function eraseEvents(s: erase.EraseState): erase.EraseEvent[] {
  const events: erase.EraseEvent[] = [
    { type: 'own-start' }, { type: 'own-failed', message: '' },
    { type: 'loaded', shown: true }, { type: 'loaded', shown: false },
    { type: 'read-failed', id: s.reads }, { type: 'read-failed', id: s.reads - 1 },
  ];
  for (const identity of [initial, JSON.stringify([1, null])]) {
    events.push({ type: 'own-end', identity, message: '' }, { type: 'arrived', identity },
      { type: 'read', identity }, { type: 'refused', askedUnder: identity }, { type: 'committed', identity });
  }
  return events;
}

// Read ids only distinguish the current request from a stale reply.
function eraseKey(s: erase.EraseState) {
  const reach = s.heard?.reach;
  return JSON.stringify([s.phase, s.read, s.shown, s.shownBy, s.heard?.identity, reach?.kind,
    reach?.kind === 'reading' && reach.read === s.reads, [...s.said].sort(), [...s.counted].sort(),
    s.pending, s.phase === 'erasing' && s.refused]);
}

function saveEvents(s: save.SaveState): save.SaveEvent[] {
  const base = s.mode === 'erasing' ? s.under : s;
  const from = base.mode === 'saving' ? base.from : base.changes;
  return [
    { type: 'edited' }, { type: 'save' }, { type: 'synced' }, { type: 'eraseBegan' },
    { type: 'eraseSwapped' }, { type: 'eraseAborted' }, { type: 'eraseEnded' },
    { type: 'passLanded', from }, { type: 'passLanded', from: from - 1 },
    { type: 'mirrored', changes: base.changes }, { type: 'mirrored', changes: base.changes - 1 },
    { type: 'passFailed', cause: 'auth' }, { type: 'passFailed', cause: 'other' },
    { type: 'passFailed', cause: 'other', retryCanHelp: true, landed: true },
    { type: 'passFailed', cause: 'other', eraseHeld: 'damaged' },
    { type: 'passFailed', cause: 'other', eraseHeld: 'too-new' },
  ];
}

// Preserve the ordering of the three counters, which can grow without bound.
function saveKey(s: save.SaveState): string {
  if (s.mode === 'erasing') return JSON.stringify([s.phase, s.asked, saveKey(s.under)]);
  if (s.mode === 'clean') return s.mode;
  const from = s.mode === 'saving' ? s.from : s.changes;
  return JSON.stringify({ ...s, changes: 0, saved: Math.sign(s.saved - s.changes),
    from: Math.sign(from - s.changes), savedFrom: Math.sign(s.saved - from) });
}

function moveEvents(s: move.MoveTestState): move.MoveTestEvent[] {
  const events: move.MoveTestEvent[] = [
    { type: 'pick', from: 'a', to: 'b' }, { type: 'pick', from: 'b', to: 'a' },
    { type: 'answer', heldId: 'x', keep: 'moving' }, { type: 'answer', heldId: 'x', keep: 'held' },
    { type: 'press' }, { type: 'close' },
  ];
  const current = s.phase === 'unasked' ? 0 : s.opened;
  const outcomes: move.MoveLanding[] = [
    { status: 'ok' }, { status: 'changed' }, { status: 'error' },
    { status: 'invalid', refusal: { ok: false, reason: 'same-day', message: '' } },
  ];
  for (const outcome of outcomes) {
    for (const opened of [current, current - 1]) events.push({ type: 'landed', opened, outcome });
  }
  return events;
}

function unitsEvents(): units.UnitsEvent[] {
  const events: units.UnitsEvent[] = [
    { type: 'pointed' }, { type: 'clicked', control: 'all' }, { type: 'clicked', control: 'row' }, { type: 'erased' },
  ];
  for (const typing of [true, false]) events.push({ type: 'left', typing }, { type: 'cancelled', typing });
  for (const system of [undefined, 'si', 'conventional'] as const) {
    events.push({ type: 'shown', system }, { type: 'saved', system });
    for (const typing of [true, false]) events.push({ type: 'offered', system, typing });
  }
  return events;
}

function reminderEvents(): reminder.ReminderEvent[] {
  const events: reminder.ReminderEvent[] = [
    { kind: 'compatible' }, { kind: 'tappedOff' }, { kind: 'erased' }, { kind: 'tappedOn', attempt: 1 },
  ];
  const epochs = [null, 0, 1];
  for (const epoch of epochs) {
    events.push({ kind: 'read', epoch }, { kind: 'incompatible', epoch });
    for (const attempt of [0, 1]) for (const granted of [true, false]) {
      for (const askedAt of epochs) for (const lastRead of epochs) {
        events.push({ kind: 'asked', attempt, granted, epoch, askedAt, lastRead });
      }
    }
  }
  return events;
}

const machines = {
  'cloud-leave': machine({ kind: 'idle' }, (s: leave.LeaveAsk) => s.kind,
    { idle: true, checking: true, confirm: true, notErased: true, closing: true }, leaveEvents, leave.transition),
  'erase-machine': machine(erase.initialEraseState(initial), s => s.phase,
    { idle: true, erasing: true }, eraseEvents, (s, e) => erase.transition(s, e).state, eraseKey),
  'save-state': machine(save.SAVE_START, s => s.mode,
    { clean: true, waiting: true, saving: true, failed: true, erasing: true },
    saveEvents, (s, e) => save.transition(s, e).state, saveKey),
  'move-test-flow': machine(move.MOVE_UNASKED, s => s.phase,
    { unasked: true, closed: true, open: true, saving: true }, moveEvents, move.transition,
    s => JSON.stringify({ ...s, opened: 0 })),
  'units-machine': machine({ mode: 'following', shown: 'si' }, (s: units.Units) => s.mode,
    { following: true, holding: true, pressing: true, switching: true }, unitsEvents, (s, e) => units.transition(s, e).state),
  'reminder-mode': machine({ kind: 'off' }, (s: reminder.ReminderMode) => s.kind,
    { off: true, asking: true, on: true, paused: true }, reminderEvents, (s, e) => reminder.transition(s, e).next),
};

for (const [name, walk] of Object.entries(machines)) it(`US-64 walks ${name}`, walk);
