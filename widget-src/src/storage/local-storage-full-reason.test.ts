// @vitest-environment jsdom
/**
 * US-09 AC69 (lead H420): a device write the browser refuses for a full store
 * carries the typed reason `storage-full`, as a full cloud does, so a reader can
 * tell it from a cloud that did not answer without reading the words. Only the
 * browser's own name for a full store sets it: a write refused for another
 * reason (blocked storage) names no reason, as before. The words are unchanged.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROADMAP_FILE_NAME, StorageError } from '@roadmap/health-core/adapter';
import { clearLocalNamedFiles, FULL, LocalStorageAdapter } from './local-storage-adapter';

const RECORD_KEY = 'health_roadmap_file_v2';
const REV_KEY = RECORD_KEY + '_rev';
const full = () => new DOMException('synthetic', 'QuotaExceededError');
const blocked = () => new DOMException('synthetic', 'SecurityError');

/** Every setItem whose key `refuses` names throws `thrown()`; the rest store. */
function refuse(refuses: (key: string) => boolean, thrown: () => DOMException) {
  const real = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
    if (refuses(key)) throw thrown();
    real.call(this, key, value);
  });
}

function caught(run: () => unknown): StorageError {
  try { run(); } catch (error) { return error as StorageError; }
  throw new Error('expected a refusal');
}

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

describe('US-09 AC69: a full device store names its reason', () => {
  it('the record write refused for a full store: storage-full, refused, the same words', () => {
    refuse(() => true, full);
    const error = caught(() => new LocalStorageAdapter().writeSync(ROADMAP_FILE_NAME, { meta: { lamport: 1 } }, null));
    expect({ message: error.message, reason: error.reason, outcome: error.outcome }).toEqual({ message: FULL, reason: 'storage-full', outcome: 'refused' });
  });

  it('the revision refused for a full store after the record stored, the old record put back: storage-full, refused', () => {
    const adapter = new LocalStorageAdapter();
    const { version } = adapter.writeSync(ROADMAP_FILE_NAME, { meta: { lamport: 1 } }, null);
    refuse((key) => key === REV_KEY, full);
    const error = caught(() => adapter.writeSync(ROADMAP_FILE_NAME, { meta: { lamport: 2 } }, version));
    expect({ reason: error.reason, outcome: error.outcome }).toEqual({ reason: 'storage-full', outcome: 'refused' });
  });

  it('the revision refused for a full store and the old record will not go back: storage-full, may have landed', () => {
    const adapter = new LocalStorageAdapter();
    const { version } = adapter.writeSync(ROADMAP_FILE_NAME, { meta: { lamport: 1 } }, null);
    let recordWrites = 0; // the save's own record write stores; putting the old one back is refused
    refuse((key) => key === REV_KEY || (key === RECORD_KEY && ++recordWrites > 1), full);
    const error = caught(() => adapter.writeSync(ROADMAP_FILE_NAME, { meta: { lamport: 2 } }, version));
    expect({ reason: error.reason, outcome: error.outcome }).toEqual({ reason: 'storage-full', outcome: 'may-have-landed' });
  });

  it('a document refused for a full store: storage-full', async () => {
    refuse(() => true, full);
    const error = await new LocalStorageAdapter().writeDocument('a.pdf', new Blob(['%PDF synthetic'])).then(() => null, (e: StorageError) => e);
    expect({ reason: error?.reason, outcome: error?.outcome }).toEqual({ reason: 'storage-full', outcome: 'refused' });
  });

  it('the erase fence refused for a full store: storage-full, refused, its own words', () => {
    refuse(() => true, full);
    const error = caught(() => clearLocalNamedFiles());
    expect({ message: error.message, reason: error.reason, outcome: error.outcome }).toEqual({ message: 'Could not complete on-device history cleanup.', reason: 'storage-full', outcome: 'refused' });
  });

  it('a write refused for another reason (blocked storage) names no reason', async () => {
    refuse(() => true, blocked);
    const record = caught(() => new LocalStorageAdapter().writeSync(ROADMAP_FILE_NAME, { meta: { lamport: 1 } }, null));
    const document = await new LocalStorageAdapter().writeDocument('a.pdf', new Blob(['%PDF synthetic'])).then(() => null, (e: StorageError) => e);
    const fence = caught(() => clearLocalNamedFiles());
    expect([record.reason, document?.reason, fence.reason]).toEqual([undefined, undefined, undefined]);
  });
});
