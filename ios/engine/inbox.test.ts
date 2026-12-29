import { describe, expect, it, vi } from 'vitest';
import { cases } from '../../packages/health-core/src/inbox.test-helpers';
import { NOW, phone, recordWith } from './cloud.test-helpers';
import { InboxDropbox, inboxPhone, sha, stateOf, swiftPort, type InboxEngine } from './inbox.test-helpers';

const word = (n: number) => (n === 1 ? '1 new file from your Inbox' : `${n} new files from your Inbox`);

describe('US-82 AC13: the Inbox on the iPhone runs the shared rules', () => {
  it.each([
    { app: 'before folders', reply: { error: 'The Inbox step failed.' }, folders: false },
    { app: 'that says no', reply: { folders: false }, folders: false },
    { app: 'that allows them', reply: { folders: true }, folders: true },
  ])('AC2 lists folders only for an app $app', async ({ reply, folders }) => {
    const swift = swiftPort(), dropbox = new InboxDropbox();
    const answer = vi.spyOn(dropbox, 'answer');
    const p = await inboxPhone(dropbox, { ...swift, port: (request, bytes, done) =>
      JSON.parse(request).kind === 'folders' ? JSON.stringify(reply) : swift.port(request, bytes, done) });
    dropbox.add(1);
    await p.ask('enable');
    const listed = answer.mock.calls.find(([url]) => url.endsWith('/files/list_folder'));
    expect(JSON.parse(listed![2]!)).toEqual({ path: '/Inbox', recursive: folders });
    expect(p.port.reads).toEqual(['file 1']);
  });

  it.each(cases.checks.filter(c => !c.known && !c.failWrite && !c.parallel))('AC2 to AC5, AC11 $name', async c => {
    const p = await inboxPhone();
    p.dropbox.add(...Array.from({ length: c.files }, (_, i) => i + 1));
    expect((await p.ask('auto')).view).toMatchObject({ settings: { checked: true }, ask: !!c.files });
    expect(p.dropbox.calls).toEqual(['list']);
    expect(p.port.reads).toEqual([]);
    const { view } = await p.ask('enable');
    expect(p.port.reads).toHaveLength(c.reads);
    expect(view!.line?.text ?? null).toBe(c.waiting ? word(c.waiting) : null);
  });

  it('AC11 the check it makes by itself sends nothing until the person turned the Inbox on', async () => {
    const p = await inboxPhone();
    p.dropbox.add(1);
    expect((await p.ask('auto')).view!.consent?.accept).toBe('Agree');
    expect(p.dropbox.calls).toEqual(['list']);
    expect(p.port.list).toBeNull();
  });

  it('AC11 a relaunch keeps the list, checks by itself and shows progress', async () => {
    const p = await inboxPhone();
    await p.ask('enable');
    p.dropbox.add(1);
    await p.engine.cloudFlush();
    const next = await inboxPhone(p.dropbox, p.swift);
    p.port.views.length = 0;
    expect((await next.ask('auto')).view!.line).toEqual({ text: word(1), label: 'Review', command: 'show' });
    expect(p.port.views).toContainEqual(expect.objectContaining({ busy: true, view: expect.objectContaining({ line: { text: 'Reading your new files…' } }) }));
  });

  it('AC5 a list another run changed is read again, never written over', async () => {
    const p = await inboxPhone();
    await p.ask('enable');
    p.dropbox.add(1);
    p.port.end = () => {
      const list = JSON.parse(p.port.list!) as object;
      p.port.list = JSON.stringify({ ...list, revision: 'another', limitedDay: '2026-01-01' });
      return { failure: 'unreadable' };
    };
    await p.ask('open');
    expect(JSON.parse(p.port.list!)).toMatchObject({ limitedDay: '2026-01-01' });
  });

  it.each(['not json', '{"kind":"listed"}'])('AC1 a damaged list is cleared and the Inbox stays on: %s', async damaged => {
    const swift = swiftPort();
    swift.state.list = damaged;
    const p = await inboxPhone(new InboxDropbox(), swift);
    expect((await p.ask('auto')).view!.settings.checked).toBe(true);
    expect(swift.state.list).toBeNull();
  });

  it('AC11 a list the phone cannot read or save says so and sends nothing', async () => {
    const p = await inboxPhone();
    p.port.failing = 'load';
    expect((await p.ask('open')).view).toMatchObject({ settings: { checked: true }, message: "We couldn't load your Inbox. Try again." });
    p.port.failing = 'save';
    await p.ask('open');
    expect((await p.ask('enable')).view!.line!.text).toBe("We couldn't save your Inbox changes on this device. Reopen your health plan.");
    expect(p.dropbox.calls).toEqual(['list']);
  });
});

const BUSY = { status: 503, body: '{"success":false,"error":"This is not available right now. Please try again later.","reason":"unavailable"}', contentType: 'application/json' };

describe('US-82 AC6 on the iPhone: how a read ends', () => {
  const plain = { body: null, contentType: null };
  it.each([
    ['its time ran out', { status: null, ...plain, local: { kind: 'timeout' } }, false, [{ status: 'retry', failures: 1 }]],
    ['its time ran out in the background', { status: null, ...plain, local: { kind: 'timeout' } }, true, []],
    ['no connection', { status: null, ...plain, local: { kind: 'unreachable' } }, false, []],
    ['the stream stopped', { line: null }, false, []],
    ['the Inbox limit', { status: 429, body: '{"code":"inbox_limit"}', contentType: 'application/json' }, false, []],
    ['the server failed', { line: '{"status":500,"body":{}}' }, false, [{ status: 'retry', failures: 1 }]],
    ['the server is busy', BUSY, false, []],
    ['the server could not take the sign-in', { status: null, ...plain, local: { kind: 'refused', status: 503, message: 'Registration refused' } }, false, []],
    ['the server refused the sign-in', { status: null, ...plain, local: { kind: 'refused', status: 401, message: 'Registration refused' } }, false, []],
    ['the server failed before the read', { status: 500, ...plain }, false, [{ status: 'retry', failures: 1 }]],
    ['a file too large to send', { status: 413, ...plain }, false, [{ status: 'unreadablePending' }]],
    ['a file it cannot open', { failure: 'unreadable' }, false, [{ status: 'unreadablePending' }]],
    ['an answer it cannot read', { surprise: true }, false, []],
  ] as const)('%s', async (_name, end, hidden, entries) => {
    const p = await inboxPhone();
    await p.ask('enable');
    p.dropbox.add(1);
    p.port.end = () => {
      if (hidden) { p.engine.cloudHidden(); p.engine.cloudVisible(); }
      return end;
    };
    await p.ask('open');
    expect(p.port.reads).toEqual(['file 1']);
    expect(p.port.flags, 'the same extras an upload by hand asks for').toEqual([{ ownDates: true, undatedPrev: false, refusedRows: true }]);
    expect(p.entries()).toMatchObject(entries);
    expect(p.entries()).toHaveLength(entries.length);
  });

  it('a busy server is asked once a visit, keeps an earlier count and never makes a file unreadable', async () => {
    const p = await inboxPhone();
    await p.ask('enable');
    await p.engine.cloudFlush();
    const failed = { line: '{"status":500,"body":{}}' }, answered = p.port.end;
    p.dropbox.add(1);
    p.port.end = () => failed;
    await p.ask('open');
    await p.ask('open');
    p.dropbox.add(2);
    p.port.end = () => BUSY;
    let next = p;
    for (let visit = 1; visit <= 4; visit++) {
      next = await inboxPhone(p.dropbox, p.swift);
      p.dropbox.asked = 1; // File 2, which has no count, goes first.
      const { view, busy } = await next.ask('auto');
      expect({ line: view!.line, busy }).toEqual({ line: null, busy: false });
      expect(p.port.reads).toHaveLength(2 + visit);
      expect(p.entries()).toMatchObject([{ status: 'retry', failures: 2 }]);
    }
    p.dropbox.asked = 1;
    p.port.end = n => (p.port.reads.at(-1) === 'file 1' ? failed : answered(n));
    expect((await next.ask('open')).view!.line!.text).toBe("We couldn't read 1.pdf.");
    expect(p.port.reads.slice(-2)).toEqual(['file 2', 'file 1']);
    expect((await next.ask('acknowledge')).view!.line!.text).toBe(word(1));
    await next.ask('open');
    expect(p.port.reads).toHaveLength(8);
  });

  it('AC1 turning it off stops a read, and its late answer changes nothing', async () => {
    const p = await inboxPhone();
    await p.ask('enable');
    p.dropbox.add(1);
    p.port.end = () => undefined;
    const open = p.ask('open');
    await vi.waitFor(() => expect(p.port.ends).toHaveLength(1));
    expect((await p.ask('off')).view!.settings.checked).toBe(false);
    await open;
    expect(p.port.cancelled).toHaveLength(1);
    p.port.ends[0]('{"failure":"unreadable"}');
    expect(p.port.list).toBeNull();
    expect((await p.ask('auto')).view!.settings.checked).toBe(false);
  });
});

describe('US-82 AC12 on the iPhone: the review', () => {
  it('hands the review over once, with its files, and saves through the upload doors', async () => {
    const p = await inboxPhone();
    await p.waiting();
    const shown = await p.ask('show');
    const id = `sha256-${sha('file 1')}`;
    expect(shown.review!.decline).toBe("Don't add these");
    expect(stateOf(shown)).toMatchObject({ phase: 'open', platform: 'phone', inbox: { account: 'one', erase: p.erase }, files: [{ id, name: '1.pdf', hash: id }] });
    expect([...p.port.originals]).toEqual([[id, 'file 1']]);
    p.dropbox.calls.length = 0;
    expect(await p.ask('auto')).toEqual({ view: shown.view, busy: false });
    expect(p.dropbox.calls).toEqual([]);

    const step = (state: string, event: object) => JSON.stringify((JSON.parse(p.engine.uploadStepJson(state, JSON.stringify(event), JSON.stringify(p.dropbox.record), 'phone')) as { state: object }).state);
    const save = (state: string) => p.engine.uploadSaveJson(state, '', p.erase, NOW, 'phone', JSON.stringify({ [id]: 'application/pdf' }), key => new TextEncoder().encode(p.port.originals.get(key)).buffer);
    const saving = step(shown.review!.state, { type: 'saveStarted' });
    p.port.account = 'another';
    expect(JSON.parse(await save(saving))).toMatchObject({ ok: false, reason: 'erased' });
    p.port.account = 'one';
    const saved = JSON.parse(await save(saving)) as { ok: boolean; outcome: object };
    expect(saved).toMatchObject({ ok: true, outcome: { values: 1 } });
    expect([...p.dropbox.documents.values()]).toEqual(['file 1']);
    const { run, attempt } = JSON.parse(saving) as { run: number; attempt: number };
    const done = step(saving, { type: 'saved', run, attempt, outcome: saved.outcome });
    expect((await p.ask('reviewed', { state: done, answer: 'closed' })).view!.line).toBeNull();
    expect(p.entries()).toMatchObject([{ status: 'done' }]);
    expect(p.port.usage.at(-1)).toBe('{"kind":"usage","name":"inbox_saved"}');
  });

  it.each([['closed', word(1), 'waiting'], ['declined', null, 'done']] as const)('%s', async (answer, line, status) => {
    const p = await inboxPhone();
    await p.waiting();
    const { review } = await p.ask('show');
    expect((await p.ask('reviewed', { state: review!.state, answer })).view!.line?.text ?? null).toBe(line);
    expect(p.entries()).toMatchObject([{ status }]);
  });

  it('a phone that cannot hold the files keeps the results waiting', async () => {
    const p = await inboxPhone();
    await p.waiting();
    p.port.failing = 'original';
    const shown = await p.ask('show');
    expect(shown.review).toBeUndefined();
    expect(shown.view!.line!.text).toBe(word(1));
  });

  it('AC1 closing the cloud closes the review and keeps the list for the next open', async () => {
    const p = await inboxPhone();
    await p.waiting();
    await p.ask('show');
    await p.engine.cloudClose(false);
    expect(p.port.originals.size).toBe(0);
    expect(await p.ask('auto')).toEqual({ view: null, busy: false });
    await p.engine.cloudOpen('dropbox', 'phone', false, false);
    expect((await p.ask('auto')).view!.line!.text).toBe(word(1));
  });
});

describe('US-82 AC13: the usage labels', () => {
  it('name what happened, a read once a check however many files, and carry nothing else', async () => {
    const p = await inboxPhone();
    await p.waiting(2);
    expect(p.port.usage).toEqual(['{"kind":"usage","name":"inbox_enabled"}', '{"kind":"usage","name":"inbox_read"}']);
    p.dropbox.add(3);
    await p.ask('open');
    expect(p.port.reads).toHaveLength(3);
    expect(p.port.usage.slice(2)).toEqual(['{"kind":"usage","name":"inbox_read"}']);
  });

  it('that fail change nothing', async () => {
    const p = await inboxPhone();
    p.port.failing = 'usage';
    expect((await p.waiting()).view!.line!.text).toBe(word(1));
  });
});

describe('US-82 AC7 on the iPhone: a review that ends badly', () => {
  it('is closed by a Disconnect after the cloud could not be opened again', async () => {
    const p = await inboxPhone();
    await p.waiting();
    await p.ask('show');
    p.dropbox.online = false;
    await p.engine.cloudOpen('dropbox', 'phone', false, false).catch(() => {});
    expect(await p.engine.cloudClose(true)).toBe('none');
    expect(p.port.originals.size).toBe(0);
  });

  it('ends as the person chose when its state cannot be read', async () => {
    const p = await inboxPhone();
    await p.waiting();
    await p.ask('show');
    await p.ask('reviewed', { state: '{}', answer: 'declined' });
    expect(p.entries()).toMatchObject([{ status: 'done' }]);
  });

  it('comes back at the next check when the phone could not store its ending', async () => {
    const p = await inboxPhone();
    await p.waiting();
    const { review } = await p.ask('show');
    p.port.failing = 'account';
    await p.ask('reviewed', { state: review!.state, answer: 'declined' }).catch(() => {});
    p.port.failing = '';
    expect((await p.ask('open')).view!.line?.text).toBe(word(1));
  });
});

describe('US-82 AC10 on the iPhone: an erase', () => {
  it('made here ends the review and deletes the list', async () => {
    const p = await inboxPhone();
    await p.waiting();
    await p.ask('show');
    expect(JSON.parse(await p.engine.cloudErase(null, NOW, () => ''))).toMatchObject({ view: expect.anything() });
    expect(p.port.list).toBeNull();
    expect(p.port.originals.size).toBe(0);
    expect((await p.ask('auto')).view!.settings.checked).toBe(true);
  });

  it('made on another device ends the review and deletes the list, trying again after a failure', async () => {
    const p = await inboxPhone();
    await p.waiting();
    await p.ask('show');
    const other = await phone(p.dropbox);
    await other.engine.cloudOpen('dropbox', 'other', false, false);
    await other.engine.cloudErase(null, NOW, () => '');
    p.port.failing = 'remove';
    await p.engine.cloudRefresh();
    expect(p.port.originals.size).toBe(0);
    expect(p.port.list).not.toBeNull();
    p.port.failing = '';
    await p.engine.cloudRefresh();
    expect(p.port.list).toBeNull();
  });

  it('deletes a damaged list, whose erase nobody can read', async () => {
    const p = await inboxPhone();
    p.port.list = '{"results":';
    await p.engine.cloudErase(null, NOW, () => '');
    expect(p.port.list).toBeNull();
  });

  it('deletes the list and ends the review when the cloud refuses the write', async () => {
    const p = await inboxPhone();
    await p.waiting();
    await p.ask('show');
    p.dropbox.uploadsWork = false;
    expect(JSON.parse(await p.engine.cloudErase(null, NOW, () => ''))).toMatchObject({ erased: true, success: false });
    expect(p.port.list).toBeNull();
    expect(p.port.originals.size).toBe(0);
  });

  it('takes the line about waiting files away', async () => {
    const p = await inboxPhone();
    p.dropbox.add(1, 2);
    expect((await p.ask('enable')).view!.line).not.toBeNull();
    await p.engine.cloudErase(null, NOW, () => '');
    await vi.waitFor(() => expect(p.port.views.at(-1)!.view!.line).toBeNull());
  });

  it('a list kept since the erase stays, in any session that opens', async () => {
    const p = await inboxPhone();
    await p.engine.cloudErase(null, NOW, () => '');
    await p.waiting();
    const kept = p.port.list;
    await p.engine.cloudRefresh();
    await inboxPhone(p.dropbox, p.swift);
    expect(p.port.list).toBe(kept);
  });
});

it('US-82 AC13 an app without the Inbox opens, saves and erases as before', async () => {
  const dropbox = new InboxDropbox();
  dropbox.put(await recordWith(['2026-10-01'], 'web'));
  const { engine, state } = await phone(dropbox);
  await engine.cloudOpen('dropbox', 'phone', false, false);
  await engine.cloudFlush();
  await engine.cloudRefresh();
  expect(JSON.parse(await engine.cloudErase(null, NOW, () => ''))).toMatchObject({ view: expect.anything() });
  await engine.cloudClose(false);
  expect(state.events.filter(([event]) => event === 'failed')).toEqual([]);
  expect(dropbox.calls).toEqual([]);
});

it('US-82 AC13 another provider shows no Inbox, and an unknown step fails without repeating it', async () => {
  const p = await inboxPhone(new InboxDropbox(), swiftPort(), 'google-drive');
  expect(await p.ask('enable')).toEqual({ view: null, busy: false });
  const failed = await (p.engine as InboxEngine).inboxRunJson('{"kind":"open","note":"private words"}');
  expect(JSON.parse(failed)).toMatchObject({ ok: false, kind: 'failed' });
  expect(failed).not.toContain('private words');
});

it('US-82 AC14 accepts earlier Upload labs permission once and ignores it on a second phone after erase', async () => {
  const p = await inboxPhone();
  p.port.agreed = true;
  p.dropbox.add(1);
  await p.ask('auto');
  expect(p.port.reads).toHaveLength(1);
  await p.engine.cloudErase(null, NOW, () => '');
  const other = await inboxPhone(p.dropbox);
  other.port.agreed = true;
  expect((await other.ask('auto')).view?.ask).toBe(true);
  expect(other.port.reads).toEqual([]);
  await other.engine.cloudClose(false);
  other.port.list = 'damaged';
  expect((await other.ask('off')).view).toBeNull();
  expect(other.port.list).toBeNull();
});
