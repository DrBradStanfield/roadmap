import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { FakeDropbox, phone, recordWith } from '../../ios/engine/cloud.test-helpers';
import { engine } from '../../ios/engine/bundle';
import { UPLOAD_TEXT } from '../../packages/health-core/src/upload-text';
import table from '../../packages/health-core/src/__fixtures__/upload-decisions.json';

const host = readFileSync(join(__dirname, '../app/src/main/assets/engine-host.js'), 'utf8');
const now = '2026-11-02T00:00:00.000Z';

const call = (...args: unknown[]) => through(engine, () => null, ...args);

function through(doors: Record<string, unknown>, original: (turn: number, id: string) => Int8Array | null, ...args: unknown[]) {
  return new Promise<string>((resolve, reject) => {
    const kotlin = {
      natives: () => [], take: () => args, original,
      answer(_: number, kind: string, value: string) {
        if (kind === 'text') resolve(value);
        else if (kind !== 'promised') reject(new Error(kind));
      },
    };
    runInNewContext(host + '\n__host.call(1)', { HealthEngine: doors, __kotlin: kotlin, Int8Array });
  });
}

it('US-83 AC20 returns the phone verdicts through the Android host', async () => {
  const files = table.fileSizes.rows.map(({ name, bytes }) => ({ name, bytes }));
  const zipMembers = table.zipMembers.rows.map(r => r.path);
  const result = JSON.parse(await call('uploadVerdictsJson', JSON.stringify({ files, zipMembers })));
  expect(result.limits).toMatchObject(table.limits.phone);
  expect(result.files).toEqual(table.fileSizes.rows.map(r => r.phone === 'fits' ? 'keep' : 'tooLarge'));
  expect(result.zipMembers.map((v: string) => v === 'keep')).toEqual(table.zipMembers.rows.map(r => r.phone));
});

it('US-83 AC20 explains each refused listing and hashes only the accepted file', async () => {
  const start = await call('uploadStartJson', 'phone');
  const file = (id: string, name: string, bytes = 1) => ({ id, name, bytes, kind: 'file', original: false });
  const files = [
    file('a', 'a.other'), file('b', 'b'), file('c', 'c.pdf', table.limits.phone.fileBytes + 1), file('d', 'd.pdf'),
  ];
  const pick = JSON.stringify({ type: 'picked', files, now, needsConsent: false });
  const { state, effects } = JSON.parse(await call('uploadStepJson', start, pick, '', 'phone', true, true, 'split'));
  expect(effects).toEqual([
    { type: 'forget', run: 1, ids: ['a', 'b', 'c'] },
    { type: 'hash', run: 1, id: 'd' },
  ]);
  const view = JSON.parse(await call('uploadViewJson', state, '', now, false, 'phone', true, true));
  expect(view.files.rows.slice(0, 3)).toMatchObject([
    { name: 'a.other', status: UPLOAD_TEXT.statusRefused('unsupported') },
    { name: 'b', status: UPLOAD_TEXT.statusRefused('unsupported') },
    { name: 'c.pdf', status: UPLOAD_TEXT.statusRefused('tooLarge') },
  ]);
});

async function reviewedLetter(record = '', connected = false) {
  let state = await call('uploadStartJson', 'phone');
  const step = async (event: object) => {
    const answer = JSON.parse(await call('uploadStepJson', state, JSON.stringify(event), record, 'phone', true, true, 'split'));
    expect(typeof answer.state).toBe('string');
    state = answer.state;
    return answer;
  };
  const view = async (door = 'uploadViewJson') => JSON.parse(await call(door, state, record, now, connected, 'phone', true, true));
  const save = () => call('uploadSaveJson', state, '', '', now, 'phone', '{}', null, true, true);
  await expect(save()).rejects.toThrow('failure');
  const file = { id: 'f', name: 'a.pdf', kind: 'file', bytes: 1 };
  expect((await step({ type: 'picked', files: [file], now, needsConsent: true })).effects).toEqual([]);
  expect((await view()).phase).toBe('consent');
  const ref = { run: 1, id: file.id };
  expect((await step({ type: 'consented' })).effects).toEqual([{ type: 'hash', ...ref }]);
  expect((await step({ type: 'hashed', ...ref, hash: 'h' })).effects[0].type).toBe('convert');
  expect((await step({ type: 'converted', ...ref, pages: 1, truncated: false })).effects[0].type).toBe('send');
  const data = {
    classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [],
    document: { classification: 'clinic_letter', title: 'Letter', documentDate: '2026-01-01', contentMarkdown: '## Plan', metadata: {} },
  };
  const line = JSON.stringify({ status: 200, body: { success: true, data } });
  expect((await step({ type: 'streamEnded', ...ref, line, now })).answered).toEqual(['f']);
  expect((await view('uploadSavePlanJson')).documents[0].fields.contentMd).toContain('Plan');
  const event = { type: 'saveStarted', reviewed: (await view()).reviewed, reviewedFits: [], reviewedLetters: [] };
  const edit = { type: 'chose', id: file.id, now, change: { document: { title: 'Revised' } } };
  expect((await step(edit)).effects).toEqual([]);
  expect((await step(event)).effects).toEqual([{ type: 'save', run: 1, attempt: 1 }]);
  expect((await step(event)).effects).toEqual([]);
  return { state, save, step, view };
}

it('US-83 AC20 keeps state opaque, waits for consent and saves a reviewed letter once', async () => {
  const { save, step, view } = await reviewedLetter();
  const saved = JSON.parse(await save());
  expect(saved.outcome.documents).toBe(1);
  expect(JSON.parse(saved.record).documents).toMatchObject([{ title: 'Revised' }]);
  const done = await step({ type: 'saved', run: 1, attempt: 1, outcome: saved.outcome });
  expect((await view()).phase).toBe('done');
  expect(JSON.parse(await call('uploadUsageJson', done.state))).toBeDefined();
});

it('US-83 AC20 a bad photo leaves the next file in the read queue', async () => {
  const start = await call('uploadStartJson', 'phone');
  const files = [
    { id: 'a', name: 'Photo.jpg', kind: 'file', bytes: 0, original: false },
    { id: 'b', name: 'b.pdf', kind: 'file', bytes: 1 },
  ];
  const step = async (state: string, event: object) =>
    JSON.parse(await call('uploadStepJson', state, JSON.stringify(event), '', 'phone', true, true, 'split'));
  const picked = await step(start, { type: 'picked', files, now, needsConsent: false });
  const next = await step(picked.state, { type: 'hashFailed', run: 1, id: 'a' });
  expect([...picked.effects, ...next.effects]).toContainEqual({ type: 'hash', run: 1, id: 'b' });
  const converted = await step(next.state, { type: 'hashed', run: 1, id: 'b', hash: 'h' });
  expect(converted.effects).toContainEqual({ type: 'convert', run: 1, id: 'b' });
});

it.each([true, false])('US-83 AC20 saves through the open session with Dropbox online = %s', async online => {
  const box = new FakeDropbox();
  box.put(await recordWith([], 'phone'));
  const session = await phone(box);
  const { erase, record } = JSON.parse(await session.engine.cloudOpen('dropbox', 'phone', false, false));
  const { state } = await reviewedLetter(record, true);
  const reads: [number, string][] = [];
  box.online = online;
  const result = await through(session.doors, (turn, id) => {
    reads.push([turn, id]);
    return new Int8Array([65]);
  }, 'uploadSaveJson', state, '', erase, now, 'phone', '{"f":"application/pdf"}', null, true, true);
  expect(reads).toEqual([[1, 'f']]);
  expect(JSON.parse(result)).toMatchObject({ ok: true, erase, outcome: { documents: 1 } });
  expect(session.state.phoneText).toContain('Revised');
  expect(session.state.phoneText).toContain('## Plan');
  expect(await session.engine.cloudFlush()).toBe(online ? 'saved' : 'failed');
  expect(session.state.pending).toBe(!online);
  expect([...box.documents.values()]).toEqual(online ? ['A'] : []);
  expect(box.record.documents).toHaveLength(online ? 1 : 0);
});
