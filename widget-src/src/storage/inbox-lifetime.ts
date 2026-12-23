import type { StorageAdapter } from '@roadmap/health-core/adapter';
import type { DropboxAdapter } from './dropbox';
import type { RoadmapStore } from './roadmap-store';
import { BACKEND_KEY, safeGetItem, healthWritesAllowed } from '../lib/storage';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { dropInboxBefore, inboxDatabase, inboxDevice } from './inbox-device';

export async function mayHaveInbox() {
  try {
    return !indexedDB.databases || (await indexedDB.databases()).some(db => db.name === inboxDatabase);
  } catch { return true; }
}

let stop: ((reason: 'erase' | 'logout') => Promise<void>) | undefined;
export function onInboxEnd(end: typeof stop) { stop = end; }

const here = () => SHOPIFY_SURFACE && typeof indexedDB !== 'undefined';

export async function clearInbox(reason: 'logout') {
  if (!here()) return;
  if (stop) return stop(reason);
  if (await mayHaveInbox()) await inboxDevice.clear(null);
}

/** The record holds this erase. Ends an open review from before it, and drops what this browser kept,
 *  whether the erase was made here, in another tab or on another device. */
export async function eraseInbox(erase: string, moved: boolean) {
  if (!here()) return;
  if (moved && stop) await stop('erase');
  if (await mayHaveInbox()) await dropInboxBefore(erase);
}

let source: { store: RoadmapStore; adapter: DropboxAdapter } | null = null;
export function setInboxSource(store: RoadmapStore | null, adapter?: StorageAdapter) {
  source = store && adapter?.id === 'dropbox' && 'connected' in adapter
    ? { store, adapter: adapter as DropboxAdapter } : null;
}

export function inboxSource() {
  return source && healthWritesAllowed() && safeGetItem(BACKEND_KEY) === source.adapter.id && source.adapter.connected() ? source : null;
}
