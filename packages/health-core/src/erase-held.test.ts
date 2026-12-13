// US-10 AC23: one text for both apps while an unreadable Google Drive copy holds a save that
// carries an erase the readable copies lack.
import { describe, expect, it } from 'vitest';
import { StorageError } from './adapter';
import { eraseHeldLead, eraseHeldWords, heldErase, withHeld } from './erase-held';
import { SchemaTooNewError } from './migrate';

describe('US-10 AC23 the held-erase words', () => {
  it('says the decided words for each cause, with no device-place sentence', () => {
    expect(eraseHeldWords('too-new', 'Google Drive')).toBe('Your erase has not reached Google Drive yet. A newer version of this app wrote a copy of your record there. Update the app to send the erase. Until then, the copy in Google Drive is unchanged.');
    expect(eraseHeldWords('damaged', 'Google Drive')).toBe('Your erase has not reached Google Drive yet. A copy of your record there cannot be read, so saving is paused. The copy in Google Drive is unchanged.');
    expect(eraseHeldLead('Google Drive')).toBe('Your erase has not reached Google Drive yet.');
  });

  it('reads the cause only from a refusal whose erase is ahead', () => {
    expect(heldErase(withHeld(new SchemaTooNewError(9, 1), { held: 'too-new', eraseAhead: true }))).toBe('too-new');
    expect(heldErase(withHeld(new StorageError('paused', undefined, undefined, undefined, undefined, 'refused'), { held: 'damaged', eraseAhead: true }))).toBe('damaged');
    expect(heldErase(withHeld(new StorageError('paused', undefined, undefined, undefined, undefined, 'refused'), { held: 'damaged', eraseAhead: false }))).toBeNull();
    expect(heldErase(new StorageError('paused', undefined, undefined, undefined, undefined, 'refused'))).toBeNull();
    expect(heldErase(Object.assign(new Error('x'), { held: 'other', eraseAhead: true }))).toBeNull();
    expect(heldErase({ held: 'damaged', eraseAhead: true })).toBeNull();
  });
});
