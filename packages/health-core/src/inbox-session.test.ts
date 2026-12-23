import { expect, it } from 'vitest';
import { book, known, bytes, file } from './cloud-inbox.test-helpers';
import { cases, device } from './inbox.test-helpers';
import { inboxView } from './inbox-view';

it.each(cases.checks)('US-82 AC2–5, AC11–12 $name', async c => {
  const d = device();
  d.count = c.initial;
  const s = d.session();
  expect(inboxView(s.snapshot).consent?.title).toBe('Read new files from your Inbox');
  await s.run('enable');
  expect(inboxView(s.snapshot).backlog?.count ?? 0).toBe(c.initial);
  expect(d.sent).toEqual([]);
  if (c.known) d.record = known;
  d.failWrite = !!c.failWrite;
  d.count = c.files;
  const session = c.parallel ? d.session() : s;
  const run = session.run(c.press ? 'press' : 'open');
  if (c.parallel) await session.run('open');
  await run;
  if (c.parallel) expect(d.trace.filter(x => x === 'restore')).toHaveLength(1);
  const view = inboxView(session.snapshot);
  expect(view.backlog?.count ?? 0).toBe(c.backlog);
  expect(view.results?.count ?? 0).toBe(c.waiting);
  expect(d.sent).toHaveLength(c.reads);
  expect(d.trace.filter(x => x === 'list')).toHaveLength(c.press ? 1 : 2);
  if (c.failWrite) expect(book(s.snapshot).entries).toEqual([]);
  if (c.press) {
    const next = d.session();
    await next.run('open');
    expect(inboxView(next.snapshot).results?.label).toBe('12 new results from your Inbox');
  }
});

it.each(cases.refused)('US-82 AC6 %s stops at the first file and preserves attempts', async failure => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  d.count = 1;
  d.failure = 'network';
  await s.run('open');
  d.failure = failure;
  d.count = 2;
  await s.run('open');
  expect(book(s.snapshot).entries).toMatchObject([{ status: 'retry', failures: 1 }]);
  expect(d.ledger).toEqual(book(s.snapshot));
  expect(d.trace.filter(x => x === 'download')).toHaveLength(2);
  d.failure = null;
  const next = d.session();
  d.trace.length = 0;
  await next.run('open');
  if (failure.endsWith('limit')) {
    expect(d.trace).not.toContain('download');
    expect(d.trace).not.toContain('read');
    d.now = '2026-12-24T00:00:00Z';
    await next.run('open');
  }
  expect(inboxView(next.snapshot).results?.count).toBe(2);
});

it.each(cases.notices)('US-82 AC6–7 %s survives until acknowledgement', async reason => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  d.count = 1;
  if (reason === 'unreadable') d.failure = reason;
  await s.run('open');
  if (reason === 'changed') {
    d.changed = true;
    await s.run('show');
    await s.run('save');
  }
  expect(d.trace).not.toContain('commit');
  const again = d.session();
  await again.run('open');
  expect(again.snapshot).toMatchObject({ phase: 'notice', reason });
  expect(inboxView(again.snapshot).notice).toEqual({ action: 'OK', text: reason === 'changed'
    ? "1.pdf changed after we read it, so nothing was saved from it. We'll read it again."
    : "We couldn't read 1.pdf." });
  await again.run('acknowledge');
  await again.run('open');
  expect(again.snapshot.phase).toBe('idle');
  if (reason === 'changed') {
    d.io.list = async () => ({ files: [{ ...file(99), id: '1', rev: 'b' }] });
    await again.run('open');
    expect(d.sent).toEqual([bytes(1).sha256, bytes(99).sha256]);
  }
});

it('US-82 AC5 awaits the claim before a read', async () => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  d.count = 1;
  const store = d.io.store;
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let entered!: () => void;
  const pending = new Promise<void>(resolve => { entered = resolve; });
  d.io.store = async (...args) => { entered(); await blocked; await store(...args); };
  const run = s.run('open');
  await pending;
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(s.snapshot.phase).toBe('claiming');
  expect(d.sent).toEqual([]);
  release();
  await run;
  expect(d.trace.slice(-3)).toEqual(['claim', 'read', 'results']);
});

it.each(['web', 'phone'] as const)('US-82 AC7, AC12 one %s review saves only chosen results without missing originals', async platform => {
  const d = device();
  d.io.platform = platform;
  const s = d.session();
  await s.run('enable');
  d.count = 2;
  await s.run('open');
  await s.run('show');
  expect(s.review?.review.labFiles).toHaveLength(2);
  const tick = s.review!.review.labFiles[0].ticked[0];
  await s.run({ id: bytes(1).sha256, change: { tick, on: false } });
  await s.run('close');
  const next = d.session();
  await next.run('open');
  await next.run('show');
  expect(next.review?.review.labFiles[0].ticked).toEqual([]);
  expect(next.review?.review.classification.rows).toHaveLength(1);
  d.missing = true;
  await next.run('save');
  expect(d.trace.filter(x => x === 'verify')).toHaveLength(2);
  expect(d.trace).not.toContain('original');
  expect(d.trace.filter(x => x === 'commit')).toHaveLength(1);
  expect(d.record.labValues).toHaveLength(1);
  expect(d.record.documents).toHaveLength(0);
  expect(next.snapshot.phase).toBe('idle');
});

it('US-82 AC1, AC3, AC5 preserves waiting hashes across generated command sequences', async () => {
  for (let seed = 1; seed <= 100; seed++) {
    const d = device();
    let s = d.session();
    await s.run('enable');
    d.io.list = async () => ({ files: [file(1), file(2), file(3)] });
    const download = d.io.download;
    d.io.download = (id, rev) => download(id, rev).then(original => {
      if (id === '3' && typeof original !== 'string') original.bytes[0] = 1;
      return original;
    });
    let n = seed;
    let ended = false;
    for (let i = 0; i < 30; i++) {
      n = (n * 16807) % 2147483647;
      const command = (['open','show','close','reopen','open','press','acknowledge','off'] as const)[n % 8];
      const prior = d.sent.length;
      if (command === 'off') { s.end(); ended = true; }
      else if (command === 'reopen') { s = d.session(); await s.run('open'); }
      else await s.run(command);
      if (ended) expect(d.sent).toHaveLength(prior);
      expect(new Set(d.sent).size).toBe(d.sent.length);
      if (!ended) expect(book(s.snapshot).entries.flatMap(e => e.status === 'waiting' ? [e.sha256] : [])).toEqual(d.sent);
    }
  }
});

it('US-82 AC5 a refused save and closing keep every review, declining retires the batch', async () => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  d.count = 2;
  await s.run('open');
  await s.run('show');
  d.io.commit = async () => false;
  await s.run('save');
  expect(inboxView(s.snapshot).results?.count).toBe(2);
  const next = d.session();
  await next.run('open');
  await next.run('show');
  await next.run('decline');
  await next.run('open');
  expect(next.snapshot.phase).toBe('idle');
  expect(d.sent).toHaveLength(2);
});

it('US-82 AC10–12 shows the approved card, progress and settings action', async () => {
  const d = device();
  const s = d.session();
  const card = inboxView(s.snapshot).consent!;
  expect(card.paragraphs).toHaveLength(3);
  expect([card.accept, card.cancel]).toEqual(['Turn on', 'Not now']);
  const progress: (string | null)[] = [];
  d.hook = () => progress.push(inboxView(s.snapshot).progress);
  await s.run('enable');
  d.count = 1;
  await s.run('open');
  expect(progress).toContain('Checking your Inbox…');
  expect(progress).toContain('Reading your new files…');
  expect(inboxView(s.snapshot)).toMatchObject({ consent: null, settings: { label: card.title, checked: true }, results: { label: '1 new result from your Inbox' } });
  await s.run('show');
  await s.run('save');
  expect(progress).toContain('Saving…');
});

it('US-82 AC1 a load started on another account cannot resume a check', async () => {
  const d = device();
  await d.session().run('enable');
  d.account = 'another';
  d.count = 1;
  d.hook = step => { if (step === 'restore') d.account = 'one'; };
  const s = d.session();
  await s.run('open');
  expect(s.snapshot.phase).toBe('stopped');
  expect(d.sent).toEqual([]);
});

it('US-82 AC5 skips a report already saved while Dropbox verified it', async () => {
  const d = device();
  const s = d.session();
  await s.run('enable');
  d.count = 1;
  await s.run('open');
  await s.run('show');
  d.hook = step => { if (step === 'rehash') d.record = known; };
  await s.run('save');
  expect(d.trace).not.toContain('commit');
  expect(s.snapshot.phase).toBe('idle');
});

it('US-82 AC12 counts results across a report with more than one test', async () => {
  const d = device();
  const read = d.io.read;
  d.io.read = async (...args) => {
    const answer = await read(...args);
    if ('extraction' in answer) answer.extraction.values.push({ ...answer.extraction.values[0], metric: 'hdl' });
    return answer;
  };
  const s = d.session();
  await s.run('enable');
  d.count = 1;
  await s.run('open');
  expect(inboxView(s.snapshot).results?.label).toBe('2 new results from your Inbox');
});
