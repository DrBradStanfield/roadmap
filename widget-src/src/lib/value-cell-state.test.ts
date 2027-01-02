/**
 * The saved-value editor's transition table (US-04 AC1, US-05 AC2; H40, T31):
 * every state x event. A pair the table does not name leaves the state as it
 * is, the same object, with no effect: a stale timer, release or result.
 */
import { describe, it, expect } from 'vitest';
import {
  CLOSED, SAVE_ERRORS, UNIT_CHANGED, UNIT_FIRST, isOpen, messageOf, transition,
  type ValueCellEvent, type ValueCellState, type Step, type Verdict,
} from './value-cell-state';

const erasing = 'Your data is being deleted. Try again in a moment.';
const erased = 'That change was not saved: your data was just deleted, here or on another device.';
// openAt: the erase the page showed as the editor opened (US-16 AC2a).
const at = { row: 'r1', unit: 'si' as const, openAt: 'erase-at-open', typed: '3.4' };
const STATES = {
  closed: CLOSED,
  closedSaid: { kind: 'closed', message: UNIT_CHANGED },
  closedRefocus: { kind: 'closed', message: UNIT_CHANGED, refocus: true },
  closedSavedRefocus: { kind: 'closed', refocus: true },
  editing: { kind: 'editing', ...at },
  editingRefused: { kind: 'editing', ...at, error: SAVE_ERRORS.error },
  // US-04 AC7a: a refusal of a save asked by Enter, the focus to go back to the editor.
  editingRefusedRefocus: { kind: 'editing', ...at, error: SAVE_ERRORS.error, refocus: true },
  delay: { kind: 'blurPending', ...at, wait: 'delay' },
  press: { kind: 'blurPending', ...at, wait: 'press' },
  release: { kind: 'blurPending', ...at, wait: 'release' },
  saving: { kind: 'saving', ...at, how: 'leave' },
  savingEnter: { kind: 'saving', ...at, how: 'enter' },
  savingClosed: { kind: 'savingClosed' },
} satisfies Record<string, ValueCellState>;
type S = keyof typeof STATES;

const SAVE = { save: 1.7 };
const EVENTS = {
  opened: { type: 'opened', row: 'r2', unit: 'conventional', openAt: 'erase-2', text: '62' },
  typed: { type: 'typed', text: '3.6' },
  blurred: { type: 'blurred' },
  focused: { type: 'focused' },
  delayDue: { type: 'delayDue', pressed: false, verdict: SAVE },
  delayDuePressed: { type: 'delayDue', pressed: true, verdict: SAVE },
  released: { type: 'released' },
  pressCapDue: { type: 'pressCapDue', verdict: SAVE },
  releaseDue: { type: 'releaseDue', verdict: SAVE },
  pageHidden: { type: 'pageHidden', verdict: SAVE },
  escape: { type: 'escape' },
  enterSave: { type: 'submitted', how: 'enter', verdict: SAVE },
  enterUnusable: { type: 'submitted', how: 'enter', verdict: 'unusable' },
  leaveUnusable: { type: 'submitted', how: 'leave', verdict: 'unusable' },
  submitUnchanged: { type: 'submitted', how: 'enter', verdict: 'unchanged' },
  submitUnitChanged: { type: 'submitted', how: 'enter', verdict: 'unitChanged' },
  ok: { type: 'result', status: 'ok', hadFocus: false },
  okFocused: { type: 'result', status: 'ok', hadFocus: true }, // the editor, or the page, still held the focus
  changed: { type: 'result', status: 'changed', hadFocus: true },
  changedUnfocused: { type: 'result', status: 'changed', hadFocus: false }, // the focus was placed elsewhere
  erasing: { type: 'result', status: 'erasing', hadFocus: true },
  erased: { type: 'result', status: 'erased', hadFocus: true },
  failed: { type: 'result', status: 'error', hadFocus: true },
  failedUnfocused: { type: 'result', status: 'error', hadFocus: false },
  refusedByEngine: { type: 'result', status: { refused: 'The engine said no.' }, hadFocus: true },
  unitSwitched: { type: 'unitSwitched', hadFocus: false },
  unitSwitchedFocused: { type: 'unitSwitched', hadFocus: true },
  leftForUnitEdited: { type: 'leftForUnit', edited: true },
  leftForUnitUntouched: { type: 'leftForUnit', edited: false },
  refocused: { type: 'refocused' },
} satisfies Record<string, ValueCellEvent>;
type E = keyof typeof EVENTS;

const to = (state: ValueCellState): Step => ({ state, effects: [] });
const saving = (how: 'enter' | 'leave'): Step => ({ state: { kind: 'saving', ...at, how }, effects: [{ type: 'save', row: 'r1', value: 1.7, erase: 'erase-at-open' }] });
const saves = saving('leave');
const savesOnEnter = saving('enter');
const editingAgain = { kind: 'editing', ...at } as const;
const closedWith = (message: string): Step => to({ kind: 'closed', message });
// US-04 AC7a: closed from the keyboard, in an editor that held the focus: the focus goes to the cell.
const closedRefocused = (message?: string): Step => to({ kind: 'closed', ...(message ? { message } : {}), refocus: true });

/** Whatever an open editor (editing or blurPending) does with these. */
const leavingOpen: Partial<Record<E, Step>> = {
  unitSwitched: closedWith(UNIT_CHANGED),
  unitSwitchedFocused: to({ kind: 'closed', message: UNIT_CHANGED, refocus: true }),
  leftForUnitEdited: closedWith(UNIT_FIRST),
  leftForUnitUntouched: to(CLOSED),
};
const pendingSubmits: Partial<Record<E, Step>> = {
  escape: closedRefocused(),
  enterSave: savesOnEnter, leaveUnusable: to(CLOSED), submitUnchanged: closedRefocused(), submitUnitChanged: closedRefocused(UNIT_CHANGED),
  pageHidden: saves, // R2: a save already asked for by leaving runs as the page goes away
  focused: to(editingAgain), // PR 1691: coming back cancels the pending save
};

const savingRow: Partial<Record<E, Step>> = {
  ok: to(CLOSED),
  okFocused: to(CLOSED),
  changed: closedWith(SAVE_ERRORS.changed),
  changedUnfocused: closedWith(SAVE_ERRORS.changed),
  erasing: to({ kind: 'editing', ...at, error: erasing }),
  erased: to({ kind: 'editing', ...at, error: erased }),
  failed: to({ kind: 'editing', ...at, error: SAVE_ERRORS.error }),
  failedUnfocused: to({ kind: 'editing', ...at, error: SAVE_ERRORS.error }),
  refusedByEngine: to({ kind: 'editing', ...at, error: 'The engine said no.' }),
  unitSwitched: to({ kind: 'savingClosed' }),
  unitSwitchedFocused: to({ kind: 'savingClosed' }),
};

const TABLE: Record<S, Partial<Record<E, Step>>> = {
  closed: { opened: to({ kind: 'editing', row: 'r2', unit: 'conventional', openAt: 'erase-2', typed: '62' }) },
  closedSaid: { opened: to({ kind: 'editing', row: 'r2', unit: 'conventional', openAt: 'erase-2', typed: '62' }) },
  closedRefocus: {
    opened: to({ kind: 'editing', row: 'r2', unit: 'conventional', openAt: 'erase-2', typed: '62' }),
    refocused: closedWith(UNIT_CHANGED),
  },
  closedSavedRefocus: {
    opened: to({ kind: 'editing', row: 'r2', unit: 'conventional', openAt: 'erase-2', typed: '62' }),
    refocused: to(CLOSED),
  },
  editing: {
    ...leavingOpen,
    typed: to({ kind: 'editing', ...at, typed: '3.6' }),
    blurred: to({ kind: 'blurPending', ...at, wait: 'delay' }),
    escape: closedRefocused(),
    enterSave: savesOnEnter, leaveUnusable: to(CLOSED), submitUnchanged: closedRefocused(), submitUnitChanged: closedRefocused(UNIT_CHANGED),
    // enterUnusable: stays open for the editor to say why. pageHidden: text
    // left in an open editor, refocused or not, is not saved (US-04 AC1).
  },
  editingRefused: {
    ...leavingOpen,
    typed: to({ kind: 'editing', ...at, typed: '3.6' }), // typing clears the refusal
    blurred: to({ kind: 'blurPending', ...at, error: SAVE_ERRORS.error, wait: 'delay' }),
    escape: closedRefocused(),
    enterSave: savesOnEnter, leaveUnusable: to(CLOSED), submitUnchanged: closedRefocused(), submitUnitChanged: closedRefocused(UNIT_CHANGED),
  },
  editingRefusedRefocus: {
    ...leavingOpen,
    typed: to({ kind: 'editing', ...at, typed: '3.6' }),
    blurred: to({ kind: 'blurPending', ...at, error: SAVE_ERRORS.error, wait: 'delay' }),
    escape: closedRefocused(),
    enterSave: savesOnEnter, leaveUnusable: to(CLOSED), submitUnchanged: closedRefocused(), submitUnitChanged: closedRefocused(UNIT_CHANGED),
    refocused: to({ kind: 'editing', ...at, error: SAVE_ERRORS.error }), // the editor took the focus back
  },
  delay: {
    ...leavingOpen, ...pendingSubmits,
    delayDue: saves,
    delayDuePressed: to({ kind: 'blurPending', ...at, wait: 'press' }),
  },
  press: { ...leavingOpen, ...pendingSubmits, released: to({ kind: 'blurPending', ...at, wait: 'release' }), pressCapDue: saves },
  release: { ...leavingOpen, ...pendingSubmits, releaseDue: saves },
  // A save asked by leaving: the focus had gone, so an ok save closes without taking it back.
  saving: savingRow,
  // US-04 AC7 (H411): a save asked by Enter closes, once ok, with the focus back on the cell if the
  // editor, or the page it dropped to, still held it; the editor that had it is gone.
  // AC7a: the same for a `changed` refusal; any other refusal keeps the editor open and gives it the focus back.
  savingEnter: {
    ...savingRow,
    okFocused: closedRefocused(),
    changed: closedRefocused(SAVE_ERRORS.changed),
    erasing: to({ kind: 'editing', ...at, error: erasing, refocus: true }),
    erased: to({ kind: 'editing', ...at, error: erased, refocus: true }),
    failed: to({ kind: 'editing', ...at, error: SAVE_ERRORS.error, refocus: true }),
    refusedByEngine: to({ kind: 'editing', ...at, error: 'The engine said no.', refocus: true }),
  },
  savingClosed: {
    ok: to(CLOSED),
    okFocused: to(CLOSED),
    changed: closedWith(SAVE_ERRORS.changed),
    changedUnfocused: closedWith(SAVE_ERRORS.changed),
    erasing: closedWith(erasing),
    erased: closedWith(erased),
    failed: closedWith(SAVE_ERRORS.error),
    failedUnfocused: closedWith(SAVE_ERRORS.error),
    refusedByEngine: closedWith('The engine said no.'),
  },
};

describe('US-04 AC9: value-cell-state transition: every state x event', () => {
  for (const s of Object.keys(STATES) as S[]) {
    for (const e of Object.keys(EVENTS) as E[]) {
      const expected = TABLE[s][e];
      it(`${s} x ${e} -> ${expected ? JSON.stringify(expected.state) : 'unchanged'}`, () => {
        const step = transition(STATES[s], EVENTS[e]);
        if (expected) expect(step).toEqual(expected);
        else {
          expect(step.state).toBe(STATES[s]);
          expect(step.effects).toEqual([]);
        }
      });
    }
  }
});

describe('every leave from blurPending judges the text as a leave', () => {
  const leaves: [ValueCellState, (verdict: Verdict) => ValueCellEvent][] = [
    [STATES.delay, verdict => ({ type: 'delayDue', pressed: false, verdict })],
    [STATES.press, verdict => ({ type: 'pressCapDue', verdict })],
    [STATES.release, verdict => ({ type: 'releaseDue', verdict })],
    [STATES.delay, verdict => ({ type: 'pageHidden', verdict })],
  ];
  for (const [state, make] of leaves) {
    const type = make('unusable').type;
    it(`US-03 AC7 ${type} leaves a unit question open`, () => {
      expect(transition(state, make({ check: { question: 'Unit?', stated: 'mg/dL' } }))).toEqual(to(STATES.editing));
    });
    it(`${state.kind}(${'wait' in state ? state.wait : ''}) x ${type}: text it cannot save closes the editor, never a half-open form`, () => {
      expect(transition(state, make('unusable'))).toEqual(to(CLOSED));
      const kept = transition(state, make({ refused: 'why' }));
      expect([kept, messageOf(kept.state)]).toEqual([to({ kind: 'closed', refused: 'why' }), 'why']);
      expect(transition(kept.state, { type: 'shownChanged' })).toEqual(to(CLOSED));
      expect(transition(STATES.closedSaid, { type: 'shownChanged' }).state).toBe(STATES.closedSaid);
    });
    it(`${state.kind}(${'wait' in state ? state.wait : ''}) x ${type}: a unit changed since the open saves nothing and says so`, () => {
      expect(transition(state, make('unitChanged'))).toEqual(closedWith(UNIT_CHANGED));
      expect(transition(state, make('unchanged'))).toEqual(to(CLOSED));
    });
  }
});

describe('blurPending keeps a refusal the editor showed', () => {
  it('coming back shows it again', () => {
    const pending: ValueCellState = { kind: 'blurPending', ...at, error: SAVE_ERRORS.error, wait: 'delay' };
    expect(transition(pending, EVENTS.focused).state).toEqual({ kind: 'editing', ...at, error: SAVE_ERRORS.error });
  });
});

describe('US-16 AC2a: a correction is written under the erase the editor opened at', () => {
  it('every save, however late it comes due, names the open\'s erase, carried through each wait', () => {
    let state = transition(CLOSED, EVENTS.opened).state;
    for (const e of [EVENTS.typed, EVENTS.blurred, EVENTS.delayDuePressed, EVENTS.released] as ValueCellEvent[]) state = transition(state, e).state;
    expect(transition(state, EVENTS.releaseDue).effects).toEqual([{ type: 'save', row: 'r2', value: 1.7, erase: 'erase-2' }]);
  });
});

describe('stale events', () => {
  it('a click-away timer due after a refocus does nothing', () => {
    const back = transition(STATES.delay, EVENTS.focused).state;
    expect(transition(back, EVENTS.delayDue)).toEqual(to(back));
    expect(transition(back, EVENTS.pressCapDue).state).toBe(back);
  });
  it('a release, or the release task, in the wrong wait does nothing', () => {
    expect(transition(STATES.delay, EVENTS.released).state).toBe(STATES.delay);
    expect(transition(STATES.delay, EVENTS.releaseDue).state).toBe(STATES.delay);
    expect(transition(STATES.release, EVENTS.pressCapDue).state).toBe(STATES.release);
  });
  it('a correction answering after the editor closed another way changes nothing', () => {
    const closed = transition(STATES.editing, EVENTS.escape).state;
    expect(transition(closed, EVENTS.failed).state).toBe(closed);
  });
});

describe('isOpen and messageOf', () => {
  it('the editor shows in editing, blurPending and saving', () => {
    expect((Object.keys(STATES) as S[]).filter(s => isOpen(STATES[s]))).toEqual(['editing', 'editingRefused', 'editingRefusedRefocus', 'delay', 'press', 'release', 'saving', 'savingEnter']);
  });
  it('says the closed message or the open refusal, nothing while saving', () => {
    expect(messageOf(STATES.closedSaid)).toBe(UNIT_CHANGED);
    expect(messageOf(STATES.editingRefused)).toBe(SAVE_ERRORS.error);
    expect(messageOf(STATES.saving)).toBeUndefined();
    expect(messageOf(STATES.savingClosed)).toBeUndefined();
  });
});

it.each(['editing', 'delay', 'press', 'release'] as const)('US-03 AC7 a unit question from %s keeps the edit without saving', key => {
  expect(transition(STATES[key], { type: 'submitted', how: 'enter', verdict: { check: { question: 'Unit?', stated: 'mg/dL' } } })).toEqual(to(STATES.editing));
});
