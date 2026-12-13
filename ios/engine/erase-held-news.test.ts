// US-10 AC23: a save an unreadable Google Drive copy holds, while the record carries an erase the
// readable copies lack, adds the held-erase words to the failed news as an optional field. Its
// `kind` is what it was, so a build that does not read the field shows what it showed before.
import { describe, expect, it } from 'vitest';
import { StorageError } from '../../packages/health-core/src/adapter';
import { eraseHeldWords, withHeld } from '../../packages/health-core/src/erase-held';
import { MAX_COUNTER, SchemaTooNewError } from '../../packages/health-core/src/migrate';
import { CURRENT_SCHEMA_VERSION } from '../../packages/health-core/src/roadmap-file';
import { cloudFailure, failed } from './cloud-adapters';
import { damagedCopy, FakeDrive, heldEraseNews, NOW, phone, recordWith, withOtherCopy } from './cloud.test-helpers';
import { eventPayloads } from './contract-reader-answers';

const paused = () => new StorageError('A copy of the record in Google Drive could not be read, so saving is paused.', undefined, undefined, undefined, undefined, 'refused');
const news = (error: Error) => JSON.parse(failed(cloudFailure('google-drive', error), null));
/** A copy a newer version wrote, at erase epoch `epoch`. */
const newerCopy = async (epoch: number) => {
  const copy = await recordWith([], 'web');
  return JSON.stringify({ ...copy, schemaVersion: CURRENT_SCHEMA_VERSION + 1, meta: { ...copy.meta, eraseEpoch: epoch } });
};

describe('US-10 AC23 the failed news of a held erase', () => {
  it.each([
    ['too-new', withHeld(new SchemaTooNewError(9, 1), 'too-new'), 'too-new'],
    ['damaged', withHeld(paused(), 'damaged'), 'unreachable'],
  ] as const)('a %s hold keeps its kind and adds the words', (cause, error, kind) => {
    const payload = news(error);
    expect(payload).toMatchObject({ kind, eraseHeldWords: eraseHeldWords(cause, 'Google Drive') });
    expect(eventPayloads.failed.parse(payload)).toMatchObject({ kind, eraseHeldWords: eraseHeldWords(cause, 'Google Drive') });
  });

  it.each([['too-new', new SchemaTooNewError(9, 1)], ['unreachable', paused()]] as const)('a refusal with no hold sends %s and no words', (kind, error) => {
    const payload = news(error);
    expect(payload.kind).toBe(kind);
    expect('eraseHeldWords' in payload).toBe(false);
  });
});

describe('US-10 AC23 end to end through the phone engine', () => {
  it.each([
    ['too-new', () => newerCopy(1), 'too-new'],
    ['damaged', async () => damagedCopy(1), 'unreachable'],
  ] as const)('a %s copy holds the erased phone record\'s save: the news carries the words', async (cause, copy, kind) => {
    const failures = await heldEraseNews(await copy());
    expect(failures.at(-1)).toMatchObject({ kind, eraseHeldWords: eraseHeldWords(cause, 'Google Drive') });
  });

  it('the erase\'s own save, refused at the erase counter\'s cap, sends no held-erase words', async () => {
    const drive = withOtherCopy(new FakeDrive(), await newerCopy(MAX_COUNTER));
    drive.put(await recordWith(['2026-10-01'], 'web'));
    const answer = drive.answer.bind(drive); // no chat history: this fake has one file, the record
    drive.answer = (url, headers, body, method) => (new URL(url).searchParams.get('q')?.includes('chat-history.json')
      ? { status: 500, headers: {}, body: '' } : answer(url, headers, body, method));
    const { engine, state } = await phone(drive);
    await engine.cloudOpen('google-drive', 'phone', false, false);
    const before = drive.file!.text;
    state.events.length = 0;
    expect(JSON.parse(await engine.cloudErase(null, NOW, () => ''))).toMatchObject({ success: false });
    expect([drive.patches, drive.file!.text]).toEqual([0, before]);
    const failures = state.events.filter(([event]) => event === 'failed').map(([, payload]) => JSON.parse(payload) as Record<string, unknown>);
    expect(failures).toEqual([{ kind: 'too-new', detail: expect.any(String) }]);
  });
});
