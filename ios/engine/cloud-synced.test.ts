import { describe, expect, it, vi } from 'vitest';
import { CURRENT_SCHEMA_VERSION } from '../../packages/health-core/src/roadmap-file';
import { PhoneCloudAdapter } from './cloud-adapters';
import { add, FakeDropbox, NOW, phone, recordWith } from './cloud.test-helpers';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

/** An open cloud record a minute later, past the five-second pause, with every request counted. */
async function openPhone() {
  const cloud = new FakeDropbox();
  const record = await recordWith(['2026-10-01'], 'web');
  cloud.put(record);
  const { engine, state, advance } = await phone(cloud);
  const { erase } = JSON.parse(await engine.cloudOpen('dropbox', 'ios-1', false, false)) as { erase: string };
  await settle();
  advance(60_000);
  state.events.length = 0;
  let requests = 0;
  cloud.delayFor = () => { requests += 1; return undefined; };
  const words = () => state.events.map(([event]) => event);
  return { cloud, record, engine, state, advance, erase, words, requests: () => requests };
}
type Phone = Awaited<ReturnType<typeof openPhone>>;

const FAILURES: Array<[string, (at: Phone) => void]> = [
  ['offline', ({ cloud }) => { cloud.online = false; }],
  ['signed out', ({ state }) => { state.signedOut = true; }],
  ['a server error', ({ cloud }) => { cloud.answer = () => ({ status: 503, headers: {}, body: '' }); }],
  ['a record from a newer version', ({ cloud, record }) => cloud.put({ ...record, schemaVersion: CURRENT_SCHEMA_VERSION + 1 })],
  ['a damaged file', ({ cloud }) => { cloud.file = { text: '{"meas', rev: 9 }; }],
];

describe('US-34 AC12a: a re-read says synced only when the cloud answered a read', () => {
  it.each(FAILURES)('%s: coming back inside the pause sends nothing, so the failure stays', async (_name, fail) => {
    for (const first of ['pressed', 'automatic'] as const) {
      const at = await openPhone();
      fail(at);
      if (first === 'pressed') await at.engine.cloudRefresh();
      else at.engine.cloudVisible();
      await vi.waitFor(() => expect(at.words()).toEqual(['failed']));
      const asked = at.requests();
      at.advance(2_000);
      at.engine.cloudVisible();
      await settle();
      at.engine.cloudOnline();
      await settle();
      expect(at.words()).toEqual(['failed']);
      expect(at.requests()).toBe(asked);
    }
  });

  it('the next read that works clears the failure: automatic after the pause, pressed inside it', async () => {
    for (const next of ['automatic', 'pressed'] as const) {
      const at = await openPhone();
      at.cloud.online = false;
      await at.engine.cloudRefresh();
      at.cloud.online = true;
      at.advance(next === 'automatic' ? 5_000 : 1_000);
      if (next === 'pressed') await at.engine.cloudRefresh();
      else at.engine.cloudVisible();
      await vi.waitFor(() => expect(at.state.events.at(-1)).toEqual(['synced', 'read']));
      expect(at.requests()).toBe(2);
    }
  });

  it('after a good read, coming back inside the pause sends nothing, so Synced stays', async () => {
    const at = await openPhone();
    await at.engine.cloudRefresh();
    at.engine.cloudVisible();
    await settle();
    expect(at.state.events).toEqual([['synced', 'read']]);
    expect(at.requests()).toBe(1);
  });

  it('coming back while a read is on its way sends nothing for it', async () => {
    const at = await openPhone();
    at.cloud.online = false;
    at.cloud.delayFor = () => 60;
    const pressed = at.engine.cloudRefresh();
    at.engine.cloudVisible();
    await settle();
    expect(at.words()).toEqual([]);
    await pressed;
    expect(at.words()).toEqual(['failed']);
  });

  it('a cloud that answers that it holds no record is a read, each time', async () => {
    const at = await openPhone();
    at.cloud.file = null;
    await at.engine.cloudRefresh();
    at.cloud.online = false;
    await at.engine.cloudRefresh();
    at.cloud.online = true;
    await at.engine.cloudRefresh();
    expect(at.state.events.map(([event, payload]) => (event === 'synced' ? payload : event))).toEqual(['read', 'failed', '']);
  });

  it('an edit made while a read is on its way holds synced back until its save lands', async () => {
    const at = await openPhone();
    at.cloud.delayFor = () => 40;
    const pressed = at.engine.cloudRefresh();
    at.engine.cloudEdit(add('2026-10-06'), at.erase, 'si', NOW);
    await pressed;
    expect(at.words()).not.toContain('synced');
    expect(await at.engine.cloudFlush()).toBe('saved');
    expect(at.words().indexOf('synced')).toBeGreaterThan(at.words().indexOf('saved'));
  });

  it('a read of the chat file is not a read of the record', async () => {
    vi.stubGlobal('__native', { accessToken: (_provider: string, _force: boolean, done: (token: string) => void) => done('test-token-good') });
    vi.stubGlobal('fetch', async () => new Response('{}', { headers: { 'Dropbox-API-Result': '{"rev":"r1"}' } }));
    try {
      const cloud = new PhoneCloudAdapter('dropbox', 1);
      await cloud.read('chat-history.json');
      expect([cloud.recordReads, cloud.lastRecord]).toEqual([0, null]);
      await cloud.read('health-roadmap.json');
      expect([cloud.recordReads, cloud.lastRecord]).toEqual([1, {}]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
