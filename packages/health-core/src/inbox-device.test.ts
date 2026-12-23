import { expect, it } from 'vitest';
import { book, bytes, file, known } from './cloud-inbox.test-helpers';
import { device } from './inbox.test-helpers';
import { inboxView } from './inbox-view';

it('US-82 AC6 reviews waiting results at the daily limit', async () => {
  const d = device();
  const s = d.session();
  await s.run('open');
  await s.run('enable');
  d.count = 1;
  await s.run('open');
  d.failure = 'daily_limit';
  d.count++;
  await s.run('open');
  await s.run('show');
  await s.run('closed');
  await s.run('show');
  await s.run('declined');
  expect(d.trace).toContain('verify');
  expect(s.snapshot.phase).toBe('idle');
  const { limit, line } = inboxView(s.snapshot);
  expect(limit).toBe("Your Inbox has reached today's limit. We'll read the rest when you open this tomorrow.");
  expect(line).toEqual({ text: limit });
  d.now = '2026-12-24T00:00:00Z';
  d.failure = null;
  await s.run('open');
  expect(inboxView(s.snapshot).limit).toBeNull();
});

it.each(['download','hash'])('US-82 AC6 skips a persistent %s failure', async step => {
  const d = device();
  const s = d.session();
  await s.run('open');
  await s.run('enable');
  const { download, hash } = d.io;
  if (step === 'download') d.io.download = async (account, id, rev) => id === '1' ? 'failed-download' : download(account, id, rev);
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

it.each(['results','acknowledge'])('US-82 AC8 recovers a failed write after %s', async step => {
  const d = device();
  const s = d.session();
  await s.run('open');
  await s.run('enable');
  d.count = 1;
  if (step === 'acknowledge') d.failure = 'unreadable';
  if (step !== 'results') {
    await s.run('open');
    await s.run('show');
  }
  const store = d.io.store;
  d.io.store = async () => { throw Error(); };
  await s.run(step === 'results' ? 'open' : 'acknowledge');
  expect(inboxView(s.snapshot).storageError).toBeTruthy();
  expect(d.review).toBeNull();
  d.io.store = store;
  const next = d.session();
  await next.run('open');
  expect(next.snapshot.phase).toBe(step === 'acknowledge' ? 'notice' : 'waiting');
  expect(d.sent).toHaveLength(step === 'results' ? 2 : 1);
});

it('US-82 AC6 acknowledges a notice while it is being stored and continues once', async () => {
  const d = device();
  const s = d.session();
  await s.run('open');
  await s.run('enable');
  d.count = 2;
  d.failure = 'unreadable';
  const store = d.io.store;
  let acknowledge: Promise<void> | undefined;
  d.io.store = async (b, current) => {
    if (s.snapshot.phase === 'notice') {
      d.failure = null;
      acknowledge = s.run('acknowledge');

    }
    return store(b, current);
  };
  await s.run('open');
  await acknowledge;
  expect(d.sent).toEqual([bytes(1).sha256, bytes(2).sha256]);
  expect(s.snapshot.phase).toBe('waiting');
  expect(d.ledger).toEqual(book(s.snapshot));
});

it.each(['saved', 'declined', 'acknowledge'] as const)('US-82 AC5 preserves concurrent edits on %s', async action => {
  for (let n = 1; n <= 8; n++) {
    const d = device(), s = d.session();
    await s.run('open');
    await s.run('enable');
    d.count = 1;
    if (action === 'acknowledge') d.failure = 'unreadable';
    await s.run('open');
    await s.run('show');
    const store = d.io.store;
    const additions = Array.from({ length: n }, (_, i) => ({ status: 'retry' as const, failures: 1, file: file(i + 2) }));
    let conflicts = 0;
    d.io.store = async (next, revision) => {
      if (conflicts < Math.min(n, 2)) {
        const current = d.ledger as ReturnType<typeof book>;
        const entries = conflicts++ ? [...current.entries].reverse() : [...additions, ...current.entries];
        await store({ ...current, entries, revision: d.io.revision() }, current.revision);
      }
      return store(next, revision);
    };
    await s.run(action === 'saved' ? { type: action, outcome: { values: 1, documents: 0, archived: 0 } } : action);
    expect((d.ledger as ReturnType<typeof book>).entries).toEqual(expect.arrayContaining([
      ...additions, expect.objectContaining({ file: expect.objectContaining({ id: '1' }), status: 'done' }),
    ]));
  }
});

it('US-82 AC5 restores known results to storage and bounds repeated refusals', async () => {
  const d = device(), s = d.session();
  await s.run('open');
  await s.run('enable');
  d.count = 1;
  await s.run('open');
  d.record = known;
  let writes = 0;
  d.io.store = async () => { writes++; return false; };
  await s.run('open');
  expect(s.snapshot.phase).toBe('storageError');
  expect(writes).toBeGreaterThan(1);
  expect(writes).toBeLessThan(10);
});

it('US-82 AC5 skips a file settled during download', async () => {
  const d = device(), s = d.session();
  await s.run('open');
  await s.run('enable');
  d.count = 2;
  d.hook = step => {
    if (step !== 'hash' || d.sent.length) return;
    const { id, rev, contentHash } = file(1);
    d.ledger = { ...book(s.snapshot), revision: d.io.revision(), entries: [{ status: 'done', file: { id, rev, contentHash } }] };
    d.hook = () => {};
  };
  await s.run('open');
  expect(d.sent).toEqual([bytes(2).sha256]);
});

const waitingDevice = async () => {
  const d = device(), s = d.session();
  await s.run('open');
  await s.run('enable');
  d.count = 1;
  await s.run('open');
  expect(s.snapshot.phase).toBe('waiting');
  return { d, s };
};

it.each(['erase', 'account', 'damaged'])('US-82 AC1, AC8 clears a stored list after %s while closed, then follows the record', async how => {
  const { d } = await waitingDevice();
  if (how === 'erase') d.record = { ...d.record, meta: { ...d.record.meta, eraseEpoch: 1 } };
  if (how === 'account') d.account = 'two';
  if (how !== 'damaged') d.record = { ...d.record, profile: { updatedAt: d.now } };
  if (how === 'damaged') d.ledger = { junk: 1 };
  const s = d.session();
  await s.run('open');
  if (how !== 'damaged') {
    expect(d.ledger).toBeNull();
    expect(inboxView(s.snapshot).ask).toBe(true);
    await s.run('enable');
  }
  expect(s.snapshot.phase).toBe('waiting');
});

it.each(['unsynced', 'load failed', 'connection lost'])('US-82 AC1, AC8 clears the list on log off when %s', async how => {
  const { d, s: open } = await waitingDevice();
  const s = how === 'connection lost' ? open : d.session();
  if (how === 'load failed') d.io.load = async () => { throw Error(); };
  else d.io.live = () => null;
  await s.run('open');
  await s.end('logout');
  expect(d.ledger).toBeNull();
});

it.each(['switched off', 'declined'])('US-82 AC7 opens no review when the results were %s elsewhere while preparing', async how => {
  const { d, s } = await waitingDevice();
  d.hook = step => {
    if (step !== 'verify') return;
    d.hook = () => {};
    const { id, rev, contentHash } = file(1);
    d.ledger = how === 'switched off' ? null
      : { ...book(s.snapshot), revision: d.io.revision(), entries: [{ status: 'done', file: { id, rev, contentHash } }] };
  };
  await s.run('show');
  expect(d.review).toBeNull();
  expect(s.snapshot.phase).toBe(how === 'declined' ? 'idle' : 'stopped');
});

it.each(['server_error', 'invalid answer'])('US-82 AC6 a file that always ends in %s never blocks the files after it', async how => {
  const d = device(), s = d.session();
  await s.run('open');
  await s.run('enable');
  d.count = 3;
  const read = d.io.read;
  let bad = 0;
  d.io.read = async (account, f, original, options) => {
    if (f.id !== '1') return read(account, f, original, options);
    bad++;
    return (how === 'server_error' ? { failure: 'server_error' } : { extraction: {} }) as Awaited<ReturnType<typeof read>>;
  };
  await s.run('open');
  expect(d.sent).toEqual([]);
  await s.run('open');
  expect(d.sent).toEqual([bytes(2).sha256, bytes(3).sha256]);
  await s.run('open');
  expect(s.snapshot).toMatchObject({ phase: 'notice', reason: 'unreadable' });
  expect(bad).toBe(3);
});

it.each([true,false])('US-82 AC1 checks Upload labs agreement %s only before any erase', async agreed => {
  const d = device();
  let calls = 0;
  d.io.agreed = () => { calls++; return agreed; };
  d.count = 1;
  const first = d.session();
  await first.run('open');
  expect(first.snapshot.phase).toBe(agreed ? 'waiting' : 'asking');
  expect(calls).toBe(1);
  d.record = { ...d.record, meta: { ...d.record.meta, eraseEpoch: 1 } };
  for (const stored of [d.ledger, null]) {
    d.record = { ...d.record, profile: { updatedAt: d.now } };
    d.ledger = stored;
    const cold = d.session();
    await cold.run('open');
    expect(cold.snapshot.phase).toBe('asking');
    expect(calls).toBe(1);
    await cold.run('enable');
    expect(cold.snapshot.phase).toBe('waiting');
  }
});

it('US-82 AC8 off survives relaunch but belongs to one account', async () => {
  const d = device();
  d.count = 1;
  await d.session().end('off');
  d.io.agreed = () => true;
  for (const eraseEpoch of [0,1]) {
    d.record = { ...d.record, meta: { ...d.record.meta, eraseEpoch } };
    const cold = d.session();
    await cold.run('open');
    expect(cold.snapshot.phase).toBe('off');
    expect(d.trace).not.toContain('list');
  }
  d.record = { ...d.record, profile: { updatedAt: d.now } };
  d.account = 'two';
  const other = d.session();
  await other.run('open');
  expect(other.snapshot.phase).toBe('asking');
  expect(d.ledger).toBeNull();
});

it.each(['empty','missing','denied'])('US-82 AC2 folder is %s', async how => {
  const d = device(), s = d.session();
  d.io.list = async () => {
    if (how === 'denied') throw Error();
    return { files: [], missing: how === 'missing' ? true : undefined };
  };
  await s.run('open');
  expect(s.snapshot.phase).toBe('quiet');
  expect(d.trace.filter(x => x === 'create')).toHaveLength(how === 'missing' ? 1 : 0);
  expect(d.sent).toEqual([]);
});

it.each([0,1])('US-82 AC14 no command bypasses unanswered permission with %i files', async count => {
  const d = device(), s = d.session();
  d.count = count;
  await s.run('open');
  for (const action of ['open','show','switch','closed','declined','acknowledge',
    { type: 'saved', outcome: { values: 0, documents: 0, archived: 0 } }, 'enable'] as const) {
    d.io.write = () => false;
    await s.run(action);
    expect(d.sent).toEqual([]);
    expect(d.trace).not.toContain('download');
    expect(d.review).toBeNull();
  }
  expect(s.snapshot.phase).toBe('storageError');
});

it('US-82 AC14 another tab switches off during conversion', async () => {
  const d = device(), s = d.session();
  d.count = 1;
  d.io.agreed = () => true;
  d.io.read = async (_account, _file, _original, options) => {
    await d.session().end('off');
    expect(await options.permitted()).toBe(false);
    return { failure: 'dropped' };
  };
  await s.run('open');
  expect(d.trace).toContain('hash');
  expect(d.ledger).toBeNull();
  expect(d.sent).toEqual([]);
});

it.each([false, undefined])('US-82 AC14 refreshed permission %s closes review', async inbox => {
  const { d, s } = await waitingDevice();
  await s.run('show');
  expect(d.review).toBeTruthy();
  d.record = { ...d.record, profile: { ...d.record.profile, inbox } };
  expect(s.snapshot.phase).toBe(inbox === false ? 'off' : 'quiet');
  expect(d.review).toBeNull();
  expect(d.ledger).toBeNull();
});

it('US-82 AC14 a failed off write stops the session and reports the error', async () => {
  const { d, s } = await waitingDevice();
  d.io.write = () => false;
  await s.end('off');
  d.count++;
  await s.run('open');
  expect(inboxView(s.snapshot).storageError).toBeTruthy();
  expect(d.sent).toHaveLength(1);
  expect(d.ledger).toBeNull();
});

it('US-82 AC8 the first list must land before downloading', async () => {
  const d = device(), s = d.session();
  d.count = 1;
  d.io.store = async () => { throw Error(); };
  await s.run('open');
  await s.run('enable');
  expect(s.snapshot.phase).toBe('storageError');
  expect(d.trace).not.toContain('download');
});

it.each(['phone', 'web'] as const)('US-82 AC2 unsupported listings do not prompt on %s', async platform => {
  const d = device(), s = d.session();
  d.io.platform = platform;
  d.io.list = async () => ({ files: [{ ...file(1), name: platform === 'phone' ? 'a.exe' : 'a.zip' }, { ...file(2), size: 1e9 }] });
  await s.run('open');
  expect(s.snapshot.phase).toBe('quiet');
  expect(d.trace).not.toContain('download');
});
