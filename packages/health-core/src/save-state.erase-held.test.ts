// US-10 AC23: a save an unreadable Drive copy holds, while the record carries an erase the readable
// copies lack, is data on the existing `failed` case: no new mode. The table runs it through `transition`.
import { describe, expect, it } from 'vitest';
import { StorageError } from './adapter';
import { withHeld } from './erase-held';
import { SchemaTooNewError } from './migrate';
import { classifySaveFailure, eraseHeld, saveStatus, transition, type SaveBase, type SaveEvent, type SaveState } from './save-state';

const saving: SaveBase = { mode: 'saving', changes: 6, saved: 4, from: 6, armed: false };
const held: SaveBase = { mode: 'failed', changes: 6, saved: 4, mirrored: false, cause: 'other', eraseHeld: 'too-new' };
const plain: SaveBase = { mode: 'failed', changes: 6, saved: 4, mirrored: false, cause: 'other' };

describe('US-10 AC23 a held erase in the save state', () => {
  it('classifies the hold\'s refusal by cause, only when its erase is ahead', () => {
    expect(classifySaveFailure(withHeld(new SchemaTooNewError(9, 1), { held: 'too-new', eraseAhead: true }))).toEqual({ cause: 'other', eraseHeld: 'too-new' });
    expect(classifySaveFailure(withHeld(new StorageError('paused', undefined, undefined, undefined, undefined, 'refused'), { held: 'damaged', eraseAhead: true })))
      .toEqual({ cause: 'other', eraseHeld: 'damaged' });
    expect(classifySaveFailure(withHeld(new SchemaTooNewError(9, 1), { held: 'too-new', eraseAhead: false }))).toEqual({ cause: 'other' });
    expect(classifySaveFailure(withHeld(new StorageError('paused', undefined, undefined, undefined, undefined, 'refused'), { held: 'damaged', eraseAhead: false })))
      .toEqual({ cause: 'other' });
  });

  // state, event -> next state
  it.each<[string, SaveState, SaveEvent, SaveState]>([
    ['a held pass fails', saving, { type: 'passFailed', cause: 'other', eraseHeld: 'too-new' }, held],
    ['a plain pass fails', saving, { type: 'passFailed', cause: 'other' }, plain],
    ['the device copy lands', held, { type: 'mirrored', changes: 6 }, { ...held, mirrored: true }],
    ['an edit arms the debounce', held, { type: 'edited' }, { mode: 'waiting', changes: 7, saved: 4 }],
    ['a retry starts', held, { type: 'save' }, saving],
    ['a held pass fails under an erase', { mode: 'erasing', phase: 'reading', under: saving }, { type: 'passFailed', cause: 'other', eraseHeld: 'damaged' },
      { mode: 'erasing', phase: 'reading', under: { ...held, eraseHeld: 'damaged' } }],
  ])('%s', (_, state, event, next) => {
    expect(transition(state, event).state).toEqual(next);
  });

  it('reads the held erase from the state, under an erase too, and keeps the status words\' status', () => {
    expect(eraseHeld(held)).toBe('too-new');
    expect(eraseHeld({ mode: 'erasing', phase: 'writing', under: held })).toBe('too-new');
    expect(eraseHeld(plain)).toBeNull();
    expect(eraseHeld(saving)).toBeNull();
    expect(saveStatus(held)).toBe(saveStatus(plain));
  });
});
