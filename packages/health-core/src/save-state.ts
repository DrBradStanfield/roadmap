import { StorageError } from './adapter';
import { heldErase, type HeldCause } from './erase-held';

// The session must set and clear `running` in the same turn a pass starts or ends,
// even under an erase, so persist() joins the right pass.
export type SaveCause = 'auth' | 'other';
// `landed` means the write may have reached storage before failing.
// `eraseHeld` means an unreadable Drive copy held up an erase missing from readable copies.
type SaveFailure = { cause: SaveCause; retryCanHelp?: true; landed?: true; eraseHeld?: HeldCause };
// `changes` counts edits, `saved` counts changes written and `from` is the count at pass start.
// The debounce can still be waiting after a pass saved every edit.
export type SaveBase =
  | { mode: 'clean'; changes: number }
  | { mode: 'waiting'; changes: number; saved: number }
  // `armed` means an edit re-armed the debounce during the pass.
  | { mode: 'saving'; changes: number; saved: number; from: number; armed: boolean }
  // Only `mirrored` confirms the device write. The pending marker is set before it lands.
  | ({ mode: 'failed'; changes: number; saved: number; mirrored: boolean } & SaveFailure);
// `asked` means a failed save was asked for again while the erase read.
export type SaveState = SaveBase | { mode: 'erasing'; phase: 'reading' | 'writing'; under: SaveBase; asked?: true };

export type SaveEvent =
  | { type: 'edited' }
  | { type: 'save' }
  // Dispatch before adopt(). Clear running before adopt() unless another pass is due.
  | { type: 'passLanded'; from: number }
  // Clear running on failure before awaiting the device write.
  | ({ type: 'passFailed' } & SaveFailure)
  | { type: 'synced' } // synchronous write landed the whole working copy
  | { type: 'eraseBegan' }
  | { type: 'eraseSwapped' }
  | { type: 'eraseAborted' }
  | { type: 'eraseEnded' }
  | { type: 'mirrored'; changes: number }; // Capture changes before the device write. Report only once it lands.

// `arm` must clear any existing debounce before starting another.
export type SaveEffect = { type: 'arm' } | { type: 'cancel' } | { type: 'pass'; from: number };

export interface SaveStep { state: SaveState; effects: SaveEffect[] }

export const SAVE_START: SaveState = { mode: 'clean', changes: 0 };

const savedOf = (s: SaveBase): number => (s.mode === 'clean' ? s.changes : s.saved);

export function changesOf(s: SaveState): number {
  return s.mode === 'erasing' ? s.under.changes : s.changes;
}

export function debounceArmed(s: SaveState): boolean {
  return s.mode === 'waiting' || (s.mode === 'saving' && s.armed);
}

export function unsaved(s: SaveState): boolean {
  return s.mode === 'erasing' ? unsaved(s.under) : s.changes !== savedOf(s);
}

// A waiting save under an erase still delays refresh. A failed save lets the re-read proceed.
export function writePending(s: SaveState): boolean {
  if (s.mode === 'erasing') return writePending(s.under);
  return s.mode === 'saving' || s.mode === 'waiting';
}

// While an erase reads, no new pass carries an unsaved change (US-11 AC7a).
export function savePaused(s: SaveState): boolean {
  return s.mode === 'erasing' && s.phase === 'reading' && unsaved(s.under);
}

// A refused grant needs a new sign-in. Only promise an upload when retryCanHelp is set.
export function retryOwed(s: SaveState): boolean {
  return s.mode === 'failed' && s.cause === 'other';
}

// A retry that comes due while an erase reads waits for it to stop short (US-11 AC7a).
export function retryHeld(s: SaveState): boolean {
  return s.mode === 'erasing' && s.phase === 'reading' && retryOwed(s.under);
}

export function classifySaveFailure(error: unknown): SaveFailure {
  const held = heldErase(error);
  if (held) return { cause: 'other', eraseHeld: held };
  if (!(error instanceof StorageError)) return { cause: 'other' };
  const { reason, outcome, status } = error;
  // An auth error with may-have-landed has not tried a fresh token yet, so allow one retry.
  if (reason === 'reconnect' || (reason === 'auth' && outcome !== 'may-have-landed')) return { cause: 'auth' };

  // A 403 can be a temporary quota limit, so even a refusal gets a retry.
  if (reason === 'rate-limited') return { cause: 'other', retryCanHelp: true };
  if (reason || outcome === 'refused') return { cause: 'other' };
  // A verify read can wrap a network failure after a write.
  const cause = error.cause instanceof StorageError ? error.cause.cause : error.cause;
  const temporary = status === undefined
    ? cause instanceof TypeError || (cause instanceof Error && cause.name === 'TimeoutError')
    : status === 408 || status === 429 || (status >= 500 && status < 600 && status !== 507); // 507: the store is full
  return temporary ? { cause: 'other', retryCanHelp: true } : { cause: 'other' };
}

export function eraseHeld(s: SaveState): HeldCause | null {
  if (s.mode === 'erasing') return eraseHeld(s.under);
  return s.mode === 'failed' ? s.eraseHeld ?? null : null;
}

/** `not-saved-on-device`: cloud save unconfirmed, changes held on device. */
export type SaveStatus = 'saved' | 'saving' | 'not-saved' | 'not-saved-on-device';

// When true, the failed save’s changes live only in memory.
export function writtenNowhere(s: SaveState): boolean {
  return s.mode === 'failed' && !s.mirrored && !s.landed;
}

export function saveStatus(s: SaveState): SaveStatus {
  if (s.mode === 'erasing') return saveStatus(s.under);
  if (s.mode === 'saving') return 'saving';
  if (!unsaved(s)) return 'saved';
  if (s.mode === 'waiting') return 'saving';
  return s.mode === 'failed' && s.mirrored ? 'not-saved-on-device' : 'not-saved';
}

function settle(changes: number, saved: number, armed: boolean, failure: SaveFailure): SaveBase {
  if (armed) return { mode: 'waiting', changes, saved };
  return changes === saved ? { mode: 'clean', changes } : { mode: 'failed', changes, saved, mirrored: false, ...failure };
}

type BaseEvent = Exclude<SaveEvent, { type: 'eraseBegan' | 'eraseSwapped' | 'eraseAborted' | 'eraseEnded' }>;

function base(s: SaveBase, e: BaseEvent): { state: SaveBase; effects: SaveEffect[] } {
  const saved = savedOf(s);
  const cancel: SaveEffect[] = debounceArmed(s) ? [{ type: 'cancel' }] : [];
  const same = { state: s, effects: [] };
  switch (e.type) {
    case 'edited':
      return { state: s.mode === 'saving' ? { ...s, changes: s.changes + 1, armed: true } : { mode: 'waiting', changes: s.changes + 1, saved }, effects: [{ type: 'arm' }] };
    case 'save':
      if (s.mode === 'saving') return { state: { ...s, armed: false }, effects: cancel };
      if (s.changes === saved) return { state: { mode: 'clean', changes: s.changes }, effects: cancel };
      return { state: { mode: 'saving', changes: s.changes, saved, from: s.changes, armed: false }, effects: [...cancel, { type: 'pass', from: s.changes }] };
    case 'passLanded': {
      if (s.mode !== 'saving' || e.from !== s.from) return same;
      const landed = Math.max(s.saved, e.from); // A sync write during the pass may have landed more.
      if (s.changes > landed) return { state: { ...s, saved: landed, from: s.changes }, effects: [{ type: 'pass', from: s.changes }] };
      return { state: settle(s.changes, landed, s.armed, { cause: 'other' }), effects: [] };
    }
    case 'passFailed': {
      if (s.mode !== 'saving') return same;
      const { type: _type, ...failure } = e;
      return { state: settle(s.changes, s.saved, s.armed, failure), effects: [] };
    }
    case 'synced':
      return { state: s.mode === 'saving' ? { ...s, saved: s.changes, armed: false } : { mode: 'clean', changes: s.changes }, effects: cancel };
    case 'mirrored': // A device write with fewer changes cannot vouch for a later failure.
      return s.mode === 'failed' && e.changes >= s.changes ? { state: { ...s, mirrored: true }, effects: [] } : same;
  }
}

// Until written, the swapped erase counts as a failed save unless a running pass can carry it forward.
function swapped(s: SaveBase): SaveBase {
  return s.mode === 'saving' ? { ...s, changes: s.changes + 1, armed: false } : { mode: 'failed', changes: s.changes + 1, saved: savedOf(s), mirrored: false, cause: 'other' };
}

// Refuse edits and a second erase throughout. Abort only before the swap.
// While reading, no pass starts: a running one ends as it would, and an abort arms one save for what waits or was asked for (US-11 AC7a).
// After the swap, dispatch eraseEnded even if the write fails.
export function transition(s: SaveState, e: SaveEvent): SaveStep {
  if (s.mode !== 'erasing') {
    if (e.type === 'eraseBegan') return { state: { mode: 'erasing', phase: 'reading', under: s }, effects: debounceArmed(s) ? [{ type: 'cancel' }] : [] };
    if (e.type === 'eraseSwapped' || e.type === 'eraseAborted' || e.type === 'eraseEnded') return { state: s, effects: [] };
    return base(s, e);
  }
  const reading = s.phase === 'reading';
  switch (e.type) {
    case 'eraseBegan':
    case 'edited':
      return { state: s, effects: [] };
    case 'eraseSwapped':
      return { state: reading ? { mode: 'erasing', phase: 'writing', under: swapped(s.under) } : s, effects: [] };
    case 'eraseAborted':
      if (!reading) return { state: s, effects: [] };
      if (s.asked && s.under.mode === 'failed') return { state: { mode: 'waiting', changes: s.under.changes, saved: s.under.saved }, effects: [{ type: 'arm' }] };
      return { state: s.under, effects: debounceArmed(s.under) ? [{ type: 'arm' }] : [] };
    case 'eraseEnded':
      return { state: s.under, effects: [] };
    default: {
      if (reading && e.type === 'save') return { state: s.under.mode === 'failed' ? { ...s, asked: true } : s, effects: [] };
      // A pass started before the swap never carried the erase, so strip `landed`.
      const step = base(s.under, e.type === 'passFailed' && e.landed && s.under.mode === 'saving' && s.under.from < s.under.changes ? { type: 'passFailed', cause: e.cause, ...(e.retryCanHelp ? { retryCanHelp: true } : {}) } : e);
      if (reading && step.state.mode === 'saving' && step.effects.some(({ type }) => type === 'pass')) {
        return { state: { ...s, under: { mode: 'waiting', changes: step.state.changes, saved: step.state.saved } }, effects: [] };
      }
      return { state: { ...s, under: step.state }, effects: step.effects };
    }
  }
}
