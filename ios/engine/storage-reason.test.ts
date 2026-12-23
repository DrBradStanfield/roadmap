import { describe, expect, it } from 'vitest';
import { StorageError } from '../../packages/health-core/src/adapter';
import { cloudFailure } from './cloud-adapters';

const kindOf = (error: unknown) => cloudFailure('dropbox', error).reason;

describe('US-09 AC38 (#979): a full Dropbox is read by its reason', () => {
  it('a StorageError with reason storage-full is storage-full, whatever it says', () => {
    expect(kindOf(new StorageError('Dropbox has no room left', undefined, undefined, 409, 'storage-full', 'refused'))).toBe('storage-full');
  });

  it('the save’s rewrap of a full Dropbox, after an earlier write may have landed, is storage-full', () => {
    const full = new StorageError('Dropbox has no room left', undefined, undefined, 409, 'storage-full', 'refused');
    expect(kindOf(new StorageError(full.message, 'Read the record again.', full, 409, undefined, 'may-have-landed'))).toBe('storage-full');
  });

  it('the words alone, with no reason, are not a full Dropbox', () => {
    expect(kindOf(new StorageError('Dropbox is full', undefined, undefined, 409, undefined, 'refused'))).toBe('unreachable');
  });
});
