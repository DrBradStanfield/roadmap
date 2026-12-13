import { describe, expect, it } from 'vitest';
import { MAX_COUNTER } from '../../packages/health-core/src/migrate';
import { CURRENT_SCHEMA_VERSION } from '../../packages/health-core/src/roadmap-file';
import { FakeDropbox, phone, recordWith } from './cloud.test-helpers';

describe('US-25 AC12b, AC16j: reminder evidence on a newer cloud schema', () => {
  const schemaVersion = CURRENT_SCHEMA_VERSION + 1;

  it('reports the epoch on open and refresh, then identifies a compatible read', async () => {
    const cloud = new FakeDropbox();
    const record = await recordWith([], 'web');
    const newer = { ...record, schemaVersion, meta: { ...record.meta, eraseEpoch: 3 } };
    const { engine, state } = await phone(cloud, JSON.stringify(record));
    cloud.put(newer);
    expect(JSON.parse(await engine.cloudOpen('dropbox', 'phone', false, false))).toMatchObject({ reason: 'too-new' });
    expect(state.events.map(([event, payload]) => [event, JSON.parse(payload)])).toEqual([
      ['failed', expect.objectContaining({ kind: 'too-new', eraseEpoch: 3, phase: 'open' })],
    ]);
    expect(state.phoneText).toBe(JSON.stringify(record));
    cloud.put(record);
    const view = JSON.parse(await engine.cloudOpen('dropbox', 'phone', false, false));
    cloud.put(newer);
    expect(JSON.parse(await engine.cloudRefresh())).toMatchObject({ reason: 'too-new' });
    expect(state.sessions.at(-1)).toBe(view.session);
    expect(JSON.parse(state.events.at(-1)![1])).toMatchObject({ kind: 'too-new', eraseEpoch: 3 });
    cloud.online = false;
    await engine.cloudRefresh();
    expect(JSON.parse(state.events.at(-1)![1])).toEqual({ kind: 'unreachable', detail: expect.any(String) });
    cloud.online = true;
    cloud.put(record);
    await engine.cloudRefresh();
    expect(state.events.at(-1)).toEqual(['synced', 'read']);
  });

  it.each([undefined, null, -1, 1.5, '3', true, MAX_COUNTER + 1])('omits an unverified epoch (%s)', async eraseEpoch => {
    const cloud = new FakeDropbox();
    const record = await recordWith([], 'web');
    cloud.file = { text: JSON.stringify({ ...record, schemaVersion, meta: { ...record.meta, eraseEpoch } }), rev: 1 };
    const { engine, state } = await phone(cloud);
    await engine.cloudOpen('dropbox', 'phone', false, false);
    expect(JSON.parse(state.events[0][1])).toEqual({ kind: 'too-new', detail: expect.any(String), phase: 'open' });
  });

  it('keeps malformed rows separate from a schema refusal', async () => {
    const cloud = new FakeDropbox();
    cloud.file = { text: JSON.stringify({ schemaVersion, measurements: {}, meta: { eraseEpoch: 3 } }), rev: 1 };
    const { engine, state } = await phone(cloud);
    expect(JSON.parse(await engine.cloudOpen('dropbox', 'phone', false, false))).toMatchObject({ reason: 'unreachable' });
    expect(state.events).toEqual([]);
  });
});
