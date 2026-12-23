import { expect, it } from 'vitest';
import { book, bytes } from './cloud-inbox.test-helpers';
import { device } from './inbox.test-helpers';
import { inboxView } from './inbox-view';

it('US-82 AC6 saves waiting results at the daily limit', async () => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  d.count = 1;
  await s.run('open');
  d.failure = 'daily_limit';
  d.count++;
  await s.run('open');
  await s.run('show');
  await s.run('close');
  await s.run('show');
  await s.run('save');
  expect(d.trace).toContain('verify');
  expect(d.trace).toContain('commit');
  expect(inboxView(s.snapshot).limit).toBe("Your Inbox has reached today's limit. We'll read the rest when you open this tomorrow.");
  d.now = '2026-12-24T00:00:00Z';
  d.failure = null;
  await s.run('open');
  expect(inboxView(s.snapshot).limit).toBeNull();
});

it.each(['download','hash'])('US-82 AC6 skips a persistent %s failure', async step => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  const { download, hash } = d.io;
  if (step === 'download') d.io.download = async (id, rev) => id === '1' ? 'failed-download' : download(id, rev);
  else d.io.hash = async data => {
    if (data[0] === 1) throw Error();
    return hash(data);
  };
  for (d.count = 2; d.count <= 4; d.count++) {
    await s.run('open');
    expect(d.sent).toHaveLength(d.count - 1);
    expect(book(s.snapshot).entries.some(e => e.file.id === '1')).toBe(false);
  }
});

it('US-82 AC5 stores three quick choices before saving', async () => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  d.count = 4;
  await s.run('open');
  await s.run('show');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writes: number[] = [];
  const store = d.io.store;
  d.io.store = async (b, current) => {
    if (b.kind === 'listed') writes.push(b.entries.filter(e => e.status === 'waiting' && Object.keys(e.result.choices.ticks).length).length);
    await gate;
    await store(b, current);
  };
  const choices = s.review!.review.labFiles.slice(0, 3).map(({ ticked }, i) =>
    s.run({ id: bytes(i + 1).sha256, change: { tick: ticked[0], on: false } }));
  expect(s.review!.review.labFiles.slice(0, 3).map(f => f.ticked)).toEqual([[], [], []]);
  const close = s.run('close');
  expect(s.snapshot.phase).toBe('waiting');
  const show = s.run('show');
  const save = s.run('save');
  expect(s.snapshot.phase).toBe('saving');
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(writes).toEqual([1]);
  expect(d.trace).not.toContain('verify');
  release();
  await Promise.all([...choices, close, show, save]);
  expect(writes).toEqual([1, 2, 3, 0]);
  expect(d.record.labValues).toHaveLength(1);
});

it.each(['results','choice','landed','acknowledge'])('US-82 AC8 recovers a failed write after %s', async step => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  d.count = 1;
  if (step === 'acknowledge') d.failure = 'unreadable';
  if (step !== 'results') {
    await s.run('open');
    await s.run('show');
  }
  const store = d.io.store;
  d.io.store = async (b, current) => {
    if (b.kind === 'listed' && b.entries[0]?.status === 'claimed') return store(b, current);
    throw Error();
  };
  await s.run(step === 'results' ? 'open' : step === 'landed' ? 'save' : step === 'choice'
    ? { id: bytes(1).sha256, change: { tick: s.review!.review.labFiles[0].ticked[0], on: false } } : 'acknowledge');
  expect(inboxView(s.snapshot).storageError).toBeTruthy();
  expect(s.review).toBeNull();
  d.io.store = store;
  const next = d.session();
  await next.run('open');
  expect(next.snapshot.phase).toBe(step === 'landed' ? 'idle' : step === 'acknowledge' ? 'notice' : 'waiting');
  expect(d.sent).toHaveLength(step === 'results' ? 2 : 1);
  if (step === 'choice') {
    await next.run('show');
    expect(next.review!.review.labFiles[0].ticked).toHaveLength(1);
  }
});

it.each([1, 2])('US-82 AC1, AC2 renews consent with a backlog of %i', async count => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  if (count === 1) s.end();
  else d.account = 'two';
  const view = inboxView(s.snapshot);
  expect(view.settings).toEqual({ label: 'Read new files from your Inbox', checked: false });
  expect(view.consent?.accept).toBe('Turn on');
  d.count = count;
  const next = d.session();
  await next.run('enable');
  expect(inboxView(next.snapshot).backlog).toMatchObject(count === 1
    ? { text: '1 file was already in your Inbox.', label: 'Read it' }
    : { text: '2 files were already in your Inbox.', label: 'Read them' });
  expect(d.sent).toEqual([]);
});

it('US-82 AC6 acknowledges a notice while it is being stored and continues once', async () => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  d.count = 2;
  d.failure = 'unreadable';
  const store = d.io.store;
  let acknowledge: Promise<void> | undefined;
  d.io.store = async (b, current) => {
    if (s.snapshot.phase === 'notice') {
      d.failure = null;
      acknowledge = s.run('acknowledge');
      expect(s.snapshot.phase).toBe('checking');
    }
    await store(b, current);
  };
  await s.run('open');
  await acknowledge;
  expect(d.sent).toEqual([bytes(1).sha256, bytes(2).sha256]);
  expect(s.snapshot.phase).toBe('waiting');
  expect(d.ledger).toEqual(book(s.snapshot));
});
