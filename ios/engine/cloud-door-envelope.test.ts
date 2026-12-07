// US-25 AC52 (untangle lead I-10, step 5a): the cloud's Promise doors answer the envelope, in the
// built bundle as JavaScriptCore runs it (cloud.test-helpers.ts `phone`): each resolves
// {ok: true, value}, its value exact, or its failure, and never rejects. A cloud the door cannot
// read is `cloud` with the reason Swift words (SyncProblem.swift), a fault `failed`; no cloud door
// answers `refused`. US-25 AC53 (step 5b): cloudErase too, its answer as the value.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type * as z from '../../packages/health-core/src/zod';
import type { FAILURE } from './contract';
import { FakeDropbox, NOW, phone, recordWith } from './cloud.test-helpers';

type Envelope = { ok: true; value: unknown } | z.infer<typeof FAILURE>;
type Doors = Record<string, (...args: unknown[]) => unknown>;

/** What a door's Promise settles to, as the app's reader sees it: a rejection is a test failure. */
async function settled(doors: Doors, name: string, ...args: unknown[]): Promise<Envelope> {
  return await (doors[name](...args) as Promise<Envelope>).catch((error: unknown) => {
    throw new Error(`${name} rejected: ${String(error)}`);
  });
}

/** Dropbox with one record, the bundle's raw doors and the wrapped engine. */
async function cloud() {
  const dropbox = new FakeDropbox();
  dropbox.put(await recordWith(['2026-10-01'], 'web'));
  const parts = await phone(dropbox);
  return { dropbox, ...parts, doors: parts.doors as unknown as Doors };
}

const cloudFailure = (reason: string) => ({ ok: false, kind: 'cloud', reason });
const wrongType = (name: string, arg: string) => ({ ok: false, kind: 'failed', reason: 'engine-error', message: `TypeError: ${name}: ${arg} is not the contract's type` });

describe('US-25 AC52: the cloud\'s Promise doors answer the envelope', () => {
  it('each ok answer is {ok: true, value}, its value exactly the door\'s answer', async () => {
    const { doors, dropbox } = await cloud();
    const opened = await settled(doors, 'cloudOpen', 'dropbox', 'ios-1', false, false);
    expect(opened.ok).toBe(true);
    const view = JSON.parse((opened as { value: string }).value) as { record: string; erase: string; session: number };
    expect(Object.keys(view)).toEqual(['record', 'erase', 'session', 'eraseEpoch']);
    expect((JSON.parse(view.record) as { measurements: unknown[] }).measurements).toHaveLength(1);
    await settled(doors, 'cloudRefresh'); // takes in what the open's own save sent
    expect(await settled(doors, 'cloudRefresh')).toEqual({ ok: true, value: 'same' });
    dropbox.put(await recordWith(['2026-10-01', '2026-10-02'], 'web'));
    expect(await settled(doors, 'cloudRefresh')).toEqual({ ok: true, value: 'changed' });
    expect(await settled(doors, 'cloudFlush')).toEqual({ ok: true, value: 'saved' });
    expect(await settled(doors, 'cloudEraseHeld')).toEqual({ ok: true, value: 'none' });
    expect(await settled(doors, 'cloudClose', false)).toEqual({ ok: true, value: 'closed' });
    expect(await settled(doors, 'cloudClose', true)).toEqual({ ok: true, value: 'none' });
  });

  it('a flush the cloud refuses is ok "failed", never "saved" and never a failure', async () => {
    const { doors, engine, dropbox } = await cloud();
    const { erase } = JSON.parse(await engine.cloudOpen('dropbox', 'ios-1', false, false)) as { erase: string };
    engine.cloudEdit(JSON.stringify({ kind: 'add', metric: 'weight', value: 81, day: '2026-10-03' }), erase, 'si', NOW);
    dropbox.uploadsWork = false;
    expect(await settled(doors, 'cloudFlush')).toEqual({ ok: true, value: 'failed' });
  });

  it('documentOriginal\'s value is the original\'s bytes; with none it is the cloud failure no-original', async () => {
    const { doors, engine, dropbox } = await cloud();
    const { erase } = JSON.parse(await engine.cloudOpen('dropbox', 'ios-1', false, false)) as { erase: string };
    const letter = JSON.stringify({ classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], document: { classification: 'clinic_letter', title: 'Letter', documentDate: null, contentMarkdown: '# Letter', metadata: {} } });
    const hash = `sha256-${createHash('sha256').update('%PDF letter').digest('hex')}`;
    const choice = JSON.stringify({ kind: 'document', sourceFileName: 'Letter.pdf', title: 'Letter', documentDate: null, mimeType: 'application/pdf', contentHash: hash });
    const saved = JSON.parse(await engine.documentSave('', letter, choice, new Uint8Array(Buffer.from('%PDF letter')).buffer, erase, NOW, 'ios-1')) as { record: string };
    const [row] = (JSON.parse(saved.record) as { documents: Array<{ id: string }> }).documents;
    expect(dropbox.documents.size).toBe(1);
    const read = await settled(doors, 'documentOriginal', row.id);
    expect(read.ok).toBe(true);
    expect(Buffer.from(new Uint8Array((read as { value: ArrayBuffer }).value)).toString('utf8')).toBe('%PDF letter');
    expect(await settled(doors, 'documentOriginal', 'no-such-id')).toMatchObject(cloudFailure('no-original'));
  });

  it('a cloud it cannot read is cloud with its reason, for Swift to word: never refused, never failed', async () => {
    const offline = await cloud();
    offline.dropbox.online = false;
    expect(await settled(offline.doors, 'cloudOpen', 'dropbox', 'ios-1', false, false)).toMatchObject(cloudFailure('unreachable'));
    const signedOut = await cloud();
    signedOut.state.signedOut = true;
    expect(await settled(signedOut.doors, 'cloudOpen', 'dropbox', 'ios-1', false, false)).toMatchObject(cloudFailure('sign-in'));
    const revoked = await cloud();
    await revoked.engine.cloudOpen('dropbox', 'ios-1', false, false);
    revoked.state.signedOut = true;
    revoked.dropbox.answer = () => ({ status: 401, headers: {}, body: 'invalid_access_token' });
    expect(await settled(revoked.doors, 'cloudRefresh')).toMatchObject(cloudFailure('sign-in'));
    expect(await settled(revoked.doors, 'documentOriginal', 'any')).toMatchObject(cloudFailure('no-original'));
    await revoked.engine.cloudClose(false);
    expect(await settled(revoked.doors, 'documentOriginal', 'any')).toEqual({ ...cloudFailure('not-open'), message: 'The cloud record is not open.' });
  });

  it('a superseded open and a wrong-typed call are failed engine-error, never cloud or refused', async () => {
    const { doors, dropbox } = await cloud();
    dropbox.delay = 50;
    const opening = settled(doors, 'cloudOpen', 'dropbox', 'ios-1', false, false);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await settled(doors, 'cloudClose', true)).toEqual({ ok: true, value: 'none' });
    expect(await opening).toEqual({ ok: false, kind: 'failed', reason: 'engine-error', message: 'Error: superseded' });
    expect(await settled(doors, 'cloudOpen', 'nowhere', 'ios-1', false, false)).toEqual(wrongType('cloudOpen', 'provider'));
    expect(await settled(doors, 'cloudClose', 'yes')).toEqual(wrongType('cloudClose', 'copyDown'));
    expect(await settled(doors, 'documentOriginal', 7)).toEqual(wrongType('documentOriginal', 'id'));
  });

  // US-25 AC53 (step 5b): cloudErase answers it too. An erase's outcome, a cloud it could not
  // reach included, is its value, as its text was; only a fault is a failure.
  it('cloudErase resolves its answer as the value; an unreachable cloud is still its answer; a fault is failed', async () => {
    const { doors, engine } = await cloud();
    await engine.cloudOpen('dropbox', 'ios-1', false, false);
    const erased = await settled(doors, 'cloudErase', null, NOW, () => '');
    expect(erased).toEqual({ ok: true, value: expect.any(String) });
    expect(JSON.parse((erased as { value: string }).value)).toMatchObject({ success: true, erased: true });
    const offline = await cloud();
    await offline.engine.cloudOpen('dropbox', 'ios-1', false, false);
    offline.dropbox.online = false;
    const unsent = await settled(offline.doors, 'cloudErase', null, NOW, () => '');
    expect(unsent).toEqual({ ok: true, value: expect.any(String) });
    expect(JSON.parse((unsent as { value: string }).value)).toMatchObject({ success: false, erased: false });
    expect(await settled(doors, 'cloudErase', null, 7)).toEqual(wrongType('cloudErase', 'nowIso'));
  });
});
