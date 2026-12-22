import { StorageError, type StorageAdapter } from './adapter';
import { appleHealthSpec, emptied, readable } from './apple-health-file';
import type { AppleHealthEraseOutcome as Outcome } from './erase-outcome';
import { SchemaTooNewError } from './migrate';
import { SyncManager } from './sync-manager';

type Store = StorageAdapter & { appleHealthCopies?(): Promise<StorageAdapter[]> };

async function eraseCopy(store: StorageAdapter, identity: string): Promise<Outcome> {
  const empty = emptied(identity);
  const skip = new Error();
  const sync = new SyncManager(store, 'apple-health-erase', {
    ...appleHealthSpec,
    migrate: (raw, ctx) => raw == null ? empty : appleHealthSpec.migrate(raw, ctx),
    merge: (_, base) => {
      if (!readable(base, identity).stale) throw skip;
      return empty;
    },
  });
  try {
    await sync.save(empty);
    return 'erased';
  } catch (error) {
    const cause = error instanceof StorageError && error.cause ? error.cause : error;
    if (cause === skip) return 'erased';
    return cause instanceof SchemaTooNewError || cause instanceof SyntaxError ? 'unread' : 'unreached';
  }
}

export async function eraseAppleHealth(store: Store, identity: string): Promise<Outcome> {
  try {
    const copies = await store.appleHealthCopies?.() ?? [store];
    let outcome: Outcome = 'erased';
    for (const copy of copies) {
      const result = await eraseCopy(copy, identity);
      if (result !== 'erased' && outcome !== 'unread') outcome = result;
    }
    return outcome;
  } catch {
    return 'unreached';
  }
}
