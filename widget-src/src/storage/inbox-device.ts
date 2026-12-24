import type { InboxPorts } from '@roadmap/health-core/inbox-session';
import { eraseLater } from '@roadmap/health-core/erase-identity';

const inboxDatabase = 'health-plan-inbox';
type Stored = Parameters<InboxPorts['store']>[0];

function transaction<T>(
  work: (stored: Stored | undefined, store: IDBObjectStore) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(inboxDatabase, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('ledger');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('ledger', 'readwrite');
        const store = tx.objectStore('ledger');
        const read = store.get(1);
        let result: T;
        read.onsuccess = () => {
          try { result = work(read.result, store); }
          catch (error) { tx.abort(); reject(error); }
        };
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => resolve(result);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

/** Deletes a list kept under an earlier erase than the record's. */
export const dropInboxBefore = (erase: string) => transaction((stored, store) => {
  if (stored && eraseLater(erase, stored.erase)) store.delete(1);
});

export const inboxDevice: Pick<InboxPorts, 'load' | 'clear' | 'store' | 'revision'> = {
  revision: () => crypto.randomUUID(),
  load: () => transaction(stored => stored),
  store: (book, previous) => transaction((stored, store) => {
    if ((stored == null ? null : stored.revision) !== previous) return false;
    store.put(book, 1);
    return true;
  }),
  clear: consent => transaction((stored, store) => {
    if (!consent || stored?.account === consent.account && stored.erase === consent.erase) store.delete(1);
  }),
};

export async function mayHaveInbox() {
  try {
    return !indexedDB.databases || (await indexedDB.databases()).some(db => db.name === inboxDatabase);
  } catch { return true; }
}
