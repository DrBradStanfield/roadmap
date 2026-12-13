// US-10 AC23: a save an unreadable Google Drive copy holds, while the record carries an erase the
// readable copies lack, adds the held-erase words to the failed news as an optional field. Its
// `kind` is what it was, so a build that does not read the field shows what it showed before.
import { describe, expect, it } from 'vitest';
import { StorageError } from '../../packages/health-core/src/adapter';
import { eraseHeldWords, withHeld } from '../../packages/health-core/src/erase-held';
import { SchemaTooNewError } from '../../packages/health-core/src/migrate';
import { CURRENT_SCHEMA_VERSION } from '../../packages/health-core/src/roadmap-file';
import { cloudFailure, failed } from './cloud-adapters';
import { heldEraseNews, recordWith } from './cloud.test-helpers';
import { eventPayloads } from './contract-reader-answers';

const tooNew = (eraseAhead: boolean) => withHeld(new SchemaTooNewError(9, 1), { held: 'too-new', eraseAhead });
const damaged = (eraseAhead: boolean) => withHeld(new StorageError('A copy of the record in Google Drive could not be read, so saving is paused.', undefined, undefined, undefined, undefined, 'refused'), { held: 'damaged', eraseAhead });
const news = (error: Error) => JSON.parse(failed(cloudFailure('google-drive', error), null));

describe('US-10 AC23 the failed news of a held erase', () => {
  it.each([
    ['too-new', tooNew(true), 'too-new'],
    ['damaged', damaged(true), 'unreachable'],
  ] as const)('a %s hold with the erase ahead keeps its kind and adds the words', (cause, error, kind) => {
    const payload = news(error);
    expect(payload).toMatchObject({ kind, eraseHeldWords: eraseHeldWords(cause, 'Google Drive') });
    expect(eventPayloads.failed.parse(payload)).toMatchObject({ kind, eraseHeldWords: eraseHeldWords(cause, 'Google Drive') });
  });

  it.each([['too-new', tooNew(false), 'too-new'], ['damaged', damaged(false), 'unreachable']] as const)('a %s hold with no erase ahead sends no words', (_, error, kind) => {
    const payload = news(error);
    expect(payload.kind).toBe(kind);
    expect('eraseHeldWords' in payload).toBe(false);
  });
});

describe('US-10 AC23 end to end through the phone engine', () => {
  const unreadable = async (schemaVersion: number | null) => {
    const copy = await recordWith([], 'web');
    return JSON.stringify(schemaVersion === null ? { meta: { eraseEpoch: 1 }, measurements: 'not a list' } : { ...copy, schemaVersion, meta: { ...copy.meta, eraseEpoch: 1 } });
  };
  it.each([
    ['too-new', CURRENT_SCHEMA_VERSION + 1, 'too-new'],
    ['damaged', null, 'unreachable'],
  ] as const)('a %s copy holds the erased phone record\'s save: the news carries the words', async (cause, schemaVersion, kind) => {
    const failures = await heldEraseNews(await unreadable(schemaVersion));
    expect(failures.at(-1)).toMatchObject({ kind, eraseHeldWords: eraseHeldWords(cause, 'Google Drive') });
  });
});
