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

function leaveStep(s: leave.LeaveAsk, e: leave.LeaveEvent) {
  const next = leave.transition(s, e);
  if (s.kind === 'idle') return next;
  if (e.type === 'providerChanged' && e.connected !== s.provider) expect(next.kind).toBe('idle');
  if (s.kind === 'checking' && e.type === 'answered') {
    expect(next.kind).toBe(e.connected !== s.provider ? 'idle' : e.held === 'definite' ? 'notErased' : 'confirm');
  }
  if (s.kind === 'confirm' || s.kind === 'notErased') {
    if (e.type === 'cancelled') expect(next.kind).toBe('idle');
    if (e.type === 'confirmed') expect(next.kind).toBe('closing');
  }
  if (s.kind === 'closing' && e.type === 'ended' && e.from === s.provider && e.purpose.kind === s.purpose.kind) {
    expect(next.kind).toBe(e.outcome.kind === 'eraseRefused' ? 'notErased' : 'idle');
  }
  return next;
}

function eraseStep(s: erase.EraseState, e: erase.EraseEvent) {
  const { state } = erase.transition(s, e);
  if (s.phase === 'erasing' && (e.type === 'own-end' || e.type === 'own-failed')) {
    expect(state.phase, e.type).toBe('idle');
  }
  return state;
}

function saveStep(s: save.SaveState, e: save.SaveEvent) {
  const { state, effects } = save.transition(s, e);
  if (s.mode === 'erasing') {
    if (e.type === 'eraseEnded') expect(state).toEqual(s.under);
    if (s.phase === 'reading' && e.type === 'eraseAborted') expect(state.mode).not.toBe('erasing');
    if (s.phase === 'reading' && e.type === 'eraseSwapped') expect(state).toMatchObject({ phase: 'writing' });
  } else if (s.mode === 'saving') {
    if (e.type === 'edited') expect(state).toMatchObject({ mode: 'saving', changes: s.changes + 1 });
    if (e.type === 'passFailed') expect(state.mode).toBe(s.armed ? 'waiting' : s.saved === s.changes ? 'clean' : 'failed');
    if (e.type === 'passLanded' && e.from === s.from) {
      if (s.changes > Math.max(s.saved, s.from)) expect(effects).toContainEqual({ type: 'pass', from: s.changes });
      else expect(state.mode).toBe(s.armed ? 'waiting' : 'clean');
    }
  } else if (s.mode !== 'clean' && e.type === 'save') {
    expect(state.mode).toBe(s.saved === s.changes ? 'clean' : 'saving');
    if (s.saved !== s.changes) expect(effects).toContainEqual({ type: 'pass', from: s.changes });
  }
  return state;
}

function moveStep(s: move.MoveTestState, e: move.MoveTestEvent) {
  const next = move.transition(s, e);
  if (s.phase === 'saving' && e.type === 'landed' && s.opened === e.opened) {
    const done = e.outcome.status === 'ok' || e.outcome.status === 'changed';
    expect(next.phase, e.outcome.status).toBe(done ? 'closed' : 'open');
  }
  return next;
}

function unitsStep(s: units.Units, e: units.UnitsEvent) {
  const { state } = units.transition(s, e);
  if (s.mode === 'holding' && e.type === 'left' && !e.typing) expect(state.mode).toBe('following');
  if (s.mode === 'pressing' && (e.type === 'clicked' || e.type === 'cancelled')) expect(state.mode).not.toBe('pressing');
  if (s.mode === 'switching' && e.type === 'saved' && e.system === s.shown) expect(state.mode).toBe('following');
  if ((s.mode === 'switching' || s.mode === 'holding') && e.type === 'erased') expect(state.mode).toBe('following');
  return state;
}

function reminderStep(s: reminder.ReminderMode, e: reminder.ReminderEvent) {
  const { next } = reminder.transition(s, e);
  if (s.kind === 'asking') {
    if (e.kind === 'asked' && e.attempt === s.attempt) {
      const before = e.askedAt ?? e.lastRead;
      const granted = e.granted && e.epoch !== null && before !== null && before >= e.epoch;
      expect(next.kind).toBe(granted ? 'on' : 'off');
    }
    if (e.kind === 'tappedOff' || e.kind === 'erased') expect(next.kind).toBe('off');
    if (e.kind === 'incompatible' && e.epoch === null) expect(next.kind).toBe('paused');
  }
  if (s.kind === 'paused' && e.kind === 'compatible') expect(next.kind).toBe(s.epoch === null ? 'off' : 'on');
  return next;
}

const machines = {
  'cloud-leave': machine({ kind: 'idle' }, (s: leave.LeaveAsk) => s.kind,
    { idle: true, checking: true, confirm: true, notErased: true, closing: true }, leaveEvents, leaveStep),
  'erase-machine': machine(erase.initialEraseState(initial), s => s.phase,
    { idle: true, erasing: true }, eraseEvents, eraseStep, eraseKey),
  'save-state': machine(save.SAVE_START, s => s.mode,
    { clean: true, waiting: true, saving: true, failed: true, erasing: true },
    saveEvents, saveStep, saveKey),
  'move-test-flow': machine(move.MOVE_UNASKED, s => s.phase,
    { unasked: true, closed: true, open: true, saving: true }, moveEvents, moveStep,
    s => JSON.stringify({ ...s, opened: 0 })),
  'units-machine': machine({ mode: 'following', shown: 'si' }, (s: units.Units) => s.mode,
    { following: true, holding: true, pressing: true, switching: true }, unitsEvents, unitsStep),
  'reminder-mode': machine({ kind: 'off' }, (s: reminder.ReminderMode) => s.kind,
    { off: true, asking: true, on: true, paused: true }, reminderEvents, reminderStep),
};

for (const [name, walk] of Object.entries(machines)) it(`US-64 walks ${name}`, walk);
