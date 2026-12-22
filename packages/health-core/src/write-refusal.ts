// Restore erased data only if the write certainly did not land and no device copy was saved.
// If any copy holds the erase, the higher cloud epoch will silently drop later edits.
import { ConflictError, type StorageOutcome } from './adapter';

// Only an explicit outcome proves refusal across bundles. Never infer refusal from status, name or text.
function outcomeOf(error: object): StorageOutcome | undefined {
  return (error as { outcome?: StorageOutcome }).outcome;
}

function mark<E extends object>(error: E, outcome: StorageOutcome): E {
  (error as { outcome?: StorageOutcome }).outcome = outcome;
  return error;
}

export function uncertainWrite<E extends object>(error: E): E {
  return mark(error, 'may-have-landed');
}

// False does not prove refusal. An unmarked object also returns false.
export function mayHaveLanded(error: unknown): boolean {
  return typeof error !== 'object' || error === null || outcomeOf(error) === 'may-have-landed';
}

// Preserve the original failure and its message. Conflicts carry the adapter’s own answer.
export function afterWrite<E>(error: E): E {
  if (typeof error === 'object' && error !== null && !(error instanceof ConflictError) && outcomeOf(error) === undefined) uncertainWrite(error);
  return error;
}
