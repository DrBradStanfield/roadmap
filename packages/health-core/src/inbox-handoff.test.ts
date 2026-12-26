import { expect, it } from 'vitest';
import { device } from './inbox.test-helpers';
import { book, bytes, file, known, now } from './cloud-inbox.test-helpers';
import { inboxView } from './inbox-view';
import { initialUpload, transition } from './upload-flow';
import { uploadSave } from './upload-save';
import { knownAs, knownIndex } from './upload-known';

async function enabled() {
  const d = device(), s = d.session();
  await s.run('open');
  await s.run('enable');
  return { d, s };
}

it('US-82 AC1 waits for sync and a successful load before offering consent', async () => {
  const d = device(), s = d.session();
  const live = d.io.live;
  d.io.live = () => null;
  await s.run('open');
  expect(s.snapshot.phase).toBe('loading');
  d.io.live = live;
  await s.run('enable');
  expect(d.ledger).toBeNull();
  d.io.load = async () => { throw Error(); };
  await s.run('open');
  await s.run('enable');
  expect(s.snapshot.phase).toBe('loadFailed');
  expect(inboxView(s.snapshot).consent).toBeNull();
});

it.each([true,false])('US-82 AC5 compares revisions across two sessions, cleared %s', async clear => {
  const { d, s } = await enabled();
  const other = d.session();
  await other.run('open');
  d.count = 1;
  if (clear) await s.end();
  else await s.run('open');
  await other.run('open');
  expect(d.sent).toHaveLength(clear ? 0 : 1);
  expect(other.snapshot.phase).toBe(clear ? 'stopped' : 'waiting');
  if (clear) expect(d.ledger).toBeNull();
});

it('US-82 AC8 retries a failed clear before loading', async () => {
  const { d, s } = await enabled();
  const clear = d.io.clear;
  d.io.clear = async () => { throw Error(); };
  await s.end();
  expect(inboxView(s.snapshot).storageError).toMatch(/try again/i);
  d.io.clear = clear;
  await s.run('open');
  expect(d.ledger).toBeNull();
});

it('US-82 AC2 ends progress when the first listing fails', async () => {
  const d = device(), s = d.session();
  await s.run('open');
  d.io.list = async () => { throw Error(); };
  await s.run('enable');
  expect(inboxView(s.snapshot).progress).toBeNull();
});

it('US-82 AC6 shows no read action at the limit', async () => {
  const d = device(), s = d.session();
  await s.run('open');
  d.count = 1;
  await s.run('enable');
  d.count++;
  d.failure = 'daily_limit';
  await s.run('open');
  expect(inboxView(s.snapshot).limit).toBeTruthy();
});

it('US-82 AC2 names unsupported and large files once before download', async () => {
  const { d, s } = await enabled();
  d.io.platform = 'phone';
  d.io.list = async () => ({ files: [{ ...file(1), name: 'a.exe' }, { ...file(2), size: 1e9 }] });
  await s.run('open');
  expect(inboxView(s.snapshot).notice?.text).toBe("We couldn't read a.exe and 1 other file.");
  await s.run('acknowledge');
  await s.run('open');
  expect(s.snapshot.phase).toBe('idle');
  expect(d.trace).not.toContain('download');
  expect(JSON.stringify(d.ledger)).not.toContain('name');
});

it('US-82 AC4 reads both PDFs before one OK settles 60 unsupported files', async () => {
  const { d, s } = await enabled();
  d.io.platform = 'phone';
  const scans = Array.from({ length: 60 }, (_, i) => ({ ...file(i + 3), name: i + '.dcm' }));
  d.io.list = async (_, cursor) => cursor ? { files: [...scans.slice(30), file(2)] }
    : { files: [...scans.slice(0, 30), file(1)], cursor: 'next' };
  await s.run('open');
  expect(d.sent).toEqual([bytes(1).sha256, bytes(2).sha256]);
  const notice = { action: 'OK', text: "We couldn't read 0.dcm and 59 other files." };
  expect(inboxView(s.snapshot).notice).toEqual(notice);
  const again = d.session();
  await again.run('open');
  expect(inboxView(again.snapshot).notice).toEqual(notice);
  await again.run('acknowledge');
  expect(inboxView(again.snapshot).results?.count).toBe(2);
  await again.run('open');
  expect(again.snapshot.phase).toBe('waiting');
  expect(d.trace.filter(step => step === 'download')).toHaveLength(2);
  expect(JSON.stringify(d.ledger)).not.toContain('.dcm');
});

it('US-82 AC4 keeps a server read failure separate from files refused before download', async () => {
  const { d, s } = await enabled();
  d.failure = 'unreadable';
  d.io.list = async () => ({ files: [{ ...file(1), size: 1e9 }, file(2)] });
  await s.run('open');
  expect(inboxView(s.snapshot).notice?.text).toBe("We couldn't read 2.pdf.");
  await s.run('acknowledge');
  expect(inboxView(s.snapshot).notice?.text).toBe("We couldn't read 1.pdf.");
  await s.run('acknowledge');
  expect(s.snapshot.phase).toBe('idle');
});

it('US-82 AC2 saves the shorter list before a download reloads it', async () => {
  const { d, s } = await enabled();
  d.ledger = { ...book(s.snapshot), entries: [{ status: 'unreadablePending', file: { ...file(2), name: '.DS_Store' } }] };
  d.count = 1;
  const again = d.session();
  await again.run('open');
  expect(again.snapshot.phase).toBe('waiting');
  expect(JSON.stringify(d.ledger)).not.toContain('.DS_Store');
});

it('US-82 AC4 shares document keys with hand uploads in both directions', async () => {
  const { d, s } = await enabled();
  d.record = known;
  d.count = 2;
  await s.run('open');
  expect(known.documents[0].contentHash).toMatch(/^sha256-/);
  expect(d.sent).toEqual([bytes(2).sha256]);
  await s.run('show');
  const open = transition(initialUpload('web'), d.review!).state;
  const saving = transition(open, { type: 'saveStarted' }).state;
  const save = await uploadSave(saving, d.record, now, true, {
    holds: () => true, original: () => new Uint8Array(2), mimeType: () => 'application/pdf',
    stopped: () => false, write: async () => {},
  });
  if (!save.ok) throw Error(save.message);
  const committed = save.commit(d.record);
  d.record = committed.file;
  expect(knownAs(knownIndex(d.record), bytes(2).sha256)).toBeTruthy();
  await s.run({ type: 'saved', outcome: committed.outcome });
  expect(s.snapshot.phase).toBe('idle');
});

it('US-82 AC7 hands over verified and missing files, keeping failed downloads waiting', async () => {
  const { d, s } = await enabled();
  d.count = 3;
  await s.run('open');
  const download = d.io.download;
  d.io.download = async (account,id) => id === '1' ? 'failed-download' : id === '2' ? 'missing' : download(account,id);
  await s.run('show');
  expect(d.review?.files).toMatchObject([{ original: false }, { hash: bytes(3).sha256 }]);
  for (const extra of [{ unstored: 1 }, { refused: [{ line: 'Unavailable' }] }]) {
    await s.run({ type: 'saved', outcome: { values: 0, documents: 0, archived: 0, ...extra } });
    expect(book(s.snapshot).entries.every(e => e.status === 'waiting')).toBe(true);
    await s.run('show');
  }
  await s.run('declined');
  await s.run('show');
  expect(s.snapshot.phase).toBe('waiting');
  expect(inboxView(s.snapshot).message).toBeTruthy();
});

it('US-82 AC5 a second open during a read shows the stored list', async () => {
  const { d, s } = await enabled();
  d.count = 1;
  const read = d.io.read, other = d.session();
  let opened!: Promise<void>, during = '';
  d.io.read = async (...args) => {
    d.io.read = read;
    opened = other.run('open');
    await new Promise(resolve => setImmediate(resolve));
    during = other.snapshot.phase;
    return read(...args);
  };
  await s.run('open');
  await opened;
  expect(during).toBe('idle');
  expect(d.sent).toHaveLength(1);
  expect(s.snapshot.phase).toBe('waiting');
});

it('US-82 AC8 clearing waits for the device write before deleting results', async () => {
  const { d, s } = await enabled();
  d.count = 1;
  const store = d.io.store;
  let ended!: Promise<void>;
  d.io.store = async (...args) => {
    ended = s.end();
    await new Promise(resolve => setImmediate(resolve));
    expect(d.ledger).not.toBeNull();
    return store(...args);
  };
  await s.run('open');
  await ended;
  expect(d.trace).toContain('results');
  expect(d.ledger).toBeNull();
  expect(d.sent).toHaveLength(1);
});

it('US-82 AC1 missing live data suspends a check until sync resumes', async () => {
  const { d, s } = await enabled();
  d.count = 1;
  const live = d.io.live;
  d.hook = step => { if (step === 'hash') d.io.live = () => null; };
  await s.run('open');
  expect(s.snapshot.phase).toBe('loading');
  expect(d.ledger).toBeTruthy();
  d.hook = () => {};
  d.io.live = live;
  expect(inboxView(s.snapshot).progress).toBeNull();
  await s.run('open');
  expect(s.snapshot.phase).toBe('waiting');
});

it('US-82 AC5 a cleared ledger stops a session even when the folder is empty', async () => {
  const { d, s } = await enabled();
  const other = d.session();
  await other.run('open');
  await s.end();
  await other.run('open');
  expect(other.snapshot.phase).toBe('stopped');
});

it('US-82 AC5 concurrent opens list once', async () => {
  const { d, s } = await enabled();
  const other = d.session();
  await other.run('open');
  d.count = 1;
  d.trace.length = 0;
  await Promise.all([s.run('open'), other.run('open')]);
  expect(d.sent).toHaveLength(1);
  expect(d.trace.filter(t => t === 'list')).toHaveLength(1);
  expect(other.snapshot.phase).toBe('idle');
});

it('US-82 AC5 switching off also stops a waiting review in another session', async () => {
  const { d, s } = await enabled();
  d.count = 1;
  await s.run('open');
  const other = d.session();
  await other.run('open');
  await s.end();
  await other.run('show');
  expect(d.review).toBeNull();
  expect(other.snapshot.phase).toBe('stopped');
});

it('US-82 AC1 loading and load failure default to on', async () => {
  const d = device(), s = d.session();
  expect(inboxView(s.snapshot).settings.checked).toBe(true);
  d.io.load = async () => { throw Error(); };
  await s.run('open');
  expect(inboxView(s.snapshot).settings.checked).toBe(true);
});

it('US-82 AC7 changes are named once while the other files reach review', async () => {
  const { d, s } = await enabled();
  d.count = 2;
  await s.run('open');
  const download = d.io.download;
  d.io.download = async (account, id) => {
    const got = await download(account, id);
    if (id === '1' && typeof got !== 'string') got.bytes[0] = 99;
    return got;
  };
  await s.run('show');
  expect(s.snapshot).toMatchObject({ phase: 'notice', name: '1.pdf' });
  await s.run('acknowledge');
  expect(d.review?.files.map(f => f.hash)).toEqual([bytes(2).sha256]);
  await s.run('closed');
  await s.run('show');
  expect(s.snapshot.phase).toBe('reviewing');
});

it('US-82 AC1 waits for the pinned account before enabling or showing the switch', async () => {
  const d = device(), s = d.session();
  await s.run('open');
  d.io.live = () => null;
  await s.run('enable');
  expect(s.snapshot.phase).toBe('loading');
  expect(d.ledger).toBeNull();
});

it('US-82 AC7 gives upload the pinned bytes and keeps a mismatched id waiting', async () => {
  const { d, s } = await enabled();
  const list = d.io.list, read = d.io.read, download = d.io.download;
  const accounts: string[] = [];
  d.io.list = (account, cursor) => { accounts.push(account); return list(account, cursor); };
  d.io.read = (account, ...args) => { accounts.push(account); return read(account, ...args); };
  d.io.download = (account, id, rev) => {
    accounts.push(account);
    return download(account, id === '1' && !rev ? 'other' : id, rev);
  };
  d.count = 2;
  await s.run('open');
  await s.run('show');
  expect(accounts).toEqual(Array(7).fill(d.account));
  expect(d.review?.files.map(f => f.hash)).toEqual([bytes(2).sha256]);
  expect(s.snapshot).toMatchObject({ originals: { [bytes(2).sha256]: { id: '2', rev: 'b', bytes: Uint8Array.of(2, 1) } } });
  await s.run({ type: 'saved', outcome: { values: 1, documents: 0, archived: 0 } });
  expect(book(s.snapshot).entries.map(e => e.status)).toEqual(['waiting', 'done']);
});

it('US-82 AC5 stops before sending or storing the next file after switch off', async () => {
  const { d, s } = await enabled(), other = d.session();
  await other.run('open');
  d.count = 2;
  const download = d.io.download;
  d.io.download = async (...args) => {
    if (args[1] === '2') { await other.end(); d.trace.length = 0; }
    return download(...args);
  };
  await s.run('open');
  expect(s.snapshot.phase).toBe('stopped');
  expect(d.sent).toHaveLength(1);
  expect(d.trace).toEqual(['download', 'hash', 'restore']);
  expect(d.ledger).toBeNull();
});

it('US-82 AC8 a stale stop preserves renewed consent', async () => {
  const { d, s } = await enabled(), other = d.session();
  await other.run('open');
  await other.end();
  d.record = { ...d.record, meta: { ...d.record.meta, eraseEpoch: 1 } };
  const next = d.session();
  await next.run('open');
  await next.run('enable');
  await s.end();
  expect(d.ledger).toEqual(book(next.snapshot));
});

it('US-82 AC7 a busy picker leaves results waiting and a stop discards one open review', async () => {
  const { d, s } = await enabled();
  d.count = 1;
  await s.run('open');
  let discarded = 0;
  d.io.discardReview = () => { discarded++; };
  d.io.openReview = () => false;
  await s.run('show');
  expect(s.snapshot.phase).toBe('waiting');
  d.io.openReview = () => true;
  await s.run('show');
  expect(s.snapshot.phase).toBe('reviewing');
  await s.end();
  await s.end();
  expect(discarded).toBe(1);
});
