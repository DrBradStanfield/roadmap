import { expect, it, vi } from 'vitest';
import { bytes } from './cloud-inbox.test-helpers';
import { device } from './inbox.test-helpers';
import { InboxController } from './inbox-controller';

const deferred = () => {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
};

async function waitingReview() {
  const d = device();
  const source = { connected: () => true, setting: () => d.io.live()?.record.profile.inbox, identify: async () => d.account as string | null, refresh: vi.fn(async () => true) };
  const c = new InboxController(d.io, source);
  await c.run('enable');
  d.count = 1;
  await c.run('open');
  expect(c.view.results?.count).toBe(1);
  const show = async () => { await c.run('show'); expect(d.review?.files[0].id).toBe(bytes(1).sha256); };
  return { d, c, source, show };
}

const saved = { type: 'saved' as const, outcome: { values: 1, documents: 0, archived: 0 } };
it.each([['closed', 'waiting'], ['declined', 'done'], [saved, 'done']] as const)('US-82 AC7 %j waits for a running command and is never dropped', async (answer, status) => {
  const { d, c } = await waitingReview();
  const gate = deferred();
  const { openReview, download } = d.io;
  let ended: Promise<void> | undefined;
  // The person answers before the command that opened the review has finished.
  d.io.openReview = (event, originals) => { ended = c.run(answer); return openReview(event, originals); };
  d.io.download = async (...args) => { await gate.wait; return download(...args); };
  const showing = c.run('show');
  expect(c.pending).toBe(true);
  gate.release();
  await showing;
  await ended;
  expect(c.pending).toBe(false);
  expect(d.ledger).toMatchObject({ entries: [{ status }] });
  expect(c.view.results?.count ?? 0).toBe(status === 'waiting' ? 1 : 0);
});

it('US-82 AC12 never checks by itself while a review is open, and checks again after', async () => {
  const { d, c, source, show } = await waitingReview();
  await show();
  source.refresh.mockClear();
  d.trace.length = 0;
  await c.auto();
  expect(source.refresh).not.toHaveBeenCalled();
  expect(d.trace).toEqual([]);
  await c.run('closed');
  await c.auto();
  expect(d.trace).toContain('list');
});

it('US-82 AC11 checks by itself unless the record says off', async () => {
  const d = device();
  const refresh = vi.fn(async () => true);
  const c = new InboxController(d.io, { connected: () => true, setting: () => d.io.live()?.record.profile.inbox, identify: async () => 'one', refresh });
  await c.end('off');
  await c.auto();
  expect(c.view.settings.checked).toBe(false);
  expect(refresh).toHaveBeenCalled();
  expect(d.trace).not.toContain('list');
});

it('US-82 AC11 keeps the results on screen when a later check is offline', async () => {
  const { c, source } = await waitingReview();
  source.refresh.mockResolvedValue(false);
  await c.auto();
  expect(c.view.results?.count).toBe(1);
  expect(c.view.message).toBeNull();
});

it('US-82 AC1 forgets an open review with its connection, keeps the list and ignores the old run', async () => {
  const { d, c, show } = await waitingReview();
  await show();
  c.forget();
  expect(d.review).toBeNull();
  await c.auto();
  expect(c.view.results?.count).toBe(1);
  const gate = deferred();
  const { list } = d.io;
  const listing = vi.fn();
  d.io.list = async (...args) => { listing(); await gate.wait; return list(...args); };
  d.count = 2;
  const old = c.run('open');
  await vi.waitFor(() => expect(listing).toHaveBeenCalled());
  c.forget();
  expect(c.pending).toBe(false);
  const sent = d.sent.length;
  gate.release();
  await old;
  expect(d.sent).toHaveLength(sent);
});

it('US-82 AC14 another device answers while the question is open', async () => {
  const d = device();
  d.count = 1;
  const c = new InboxController(d.io, { connected: () => true, setting: () => d.io.live()?.record.profile.inbox, identify: async () => d.account, refresh: async () => true });
  await c.auto();
  expect(c.view.ask).toBe(true);
  const other = d.session();
  await other.run('open');
  await other.run('enable');
  const list = d.ledger;
  c.refreshed();
  expect(c.view.ask).toBe(false);
  expect(d.ledger).toBe(list);
  await c.auto();
  expect(d.sent).toHaveLength(1);
  expect(c.view.results?.count).toBe(1);
});

it('US-82 AC14 Agree pressed while a check runs waits its turn', async () => {
  const d = device(), held = deferred();
  d.count = 1;
  let slow = false;
  const c = new InboxController(d.io, { connected: () => true, setting: () => d.io.live()?.record.profile.inbox, identify: async () => d.account,
    refresh: async () => { if (slow) await held.wait; return true; } });
  await c.auto();
  expect(c.view.ask).toBe(true);
  slow = true;
  const check = c.auto(), agree = c.run('enable');
  held.release();
  await Promise.all([check, agree]);
  expect(d.io.live()!.record.profile.inbox).toBe(true);
  expect(c.view.ask).toBe(false);
});

it.each(['web', 'phone'] as const)('US-82 AC1, AC8 on the %s a check after a restart follows a setting changed on another device', async platform => {
  const { d, source } = await waitingReview();
  d.io.platform = platform;
  const restart = () => new InboxController(d.io, source);
  d.record.profile.inbox = false;
  d.trace.length = 0;
  const off = restart();
  await off.auto();
  expect(off.view.settings.checked).toBe(false);
  expect(off.view.results).toBe(null);
  expect(d.ledger).toBe(null);
  expect(d.trace).not.toContain('list');
  // The record another device switched on arrives with the refresh.
  source.refresh.mockImplementationOnce(async () => { d.record.profile.inbox = true; return true; });
  await off.auto();
  expect(off.view.settings.checked).toBe(true);
  expect(d.trace).toContain('list');
});
