import { describe, expect, it, vi } from 'vitest';
import { FakeDrive, NOW, phone, recordWith } from './cloud.test-helpers';

const ANSWER = JSON.stringify({ kind: 'medicine', key: 'ezetimibe', status: 'notTolerated', drug: null, dose: null });
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

/** An open Drive record on the phone. For as long as `busy` says, another device's upload replaces each of the phone's. */
async function openPhone(busy: (uploads: number) => boolean) {
  const drive = new FakeDrive();
  const theirs = await recordWith(['2026-10-01'], 'web');
  drive.put(theirs);
  const { engine, state } = await phone(drive);
  const { erase } = JSON.parse(await engine.cloudOpen('google-drive', 'ios-1', false, false)) as { erase: string };
  await settle();
  Object.assign(state, { events: [] });
  drive.patches = 0;
  drive.afterPatch = () => { if (busy(drive.patches)) drive.put({ ...theirs, meta: { ...theirs.meta, lamport: 100 } }); return false; };
  engine.cloudEdit(ANSWER, erase, 'si', NOW);
  return { drive, engine, state, answers: () => drive.record.medications.map((row) => row.drugName), last: () => state.events.at(-1)?.[0] };
}

describe('US-10 AC6a on the iPhone: a medicine answer is synced only once Google Drive holds it', () => {
  it('another device replaces it once: it is sent again, and the last word is synced', async () => {
    const at = await openPhone((uploads) => uploads === 1);
    expect(await at.engine.cloudFlush()).toBe('saved');
    expect([at.drive.patches, at.answers(), at.state.pending]).toEqual([2, ['not_tolerated'], false]);
    expect(at.last()).toBe('synced');
  });

  it('another device replaces it every time: five uploads, not synced, and the next sync sends it', async () => {
    let busy = true;
    const at = await openPhone(() => busy);
    expect(await at.engine.cloudFlush()).toBe('failed');
    expect([at.drive.patches, at.answers(), at.state.pending]).toEqual([5, [], true]);
    expect(at.last()).toBe('failed');
    busy = false;
    await at.engine.cloudRefresh();
    await vi.waitFor(() => expect(at.last()).toBe('synced'));
    expect([at.drive.patches, at.answers()]).toEqual([6, ['not_tolerated']]);
  });
});
