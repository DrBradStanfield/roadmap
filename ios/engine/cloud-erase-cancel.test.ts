// US-25 AC16c (US-11 AC4c, AC15): an iPhone erase that stands names the email
// reminders' tokens to stop, as the web's erase cancels them; a refused erase
// names none, and a token still active where the erase stands is live consent.
// The engine runs as in cloud.test.ts (cloud.test-helpers.ts).
import { describe, expect, it } from 'vitest';
import { rowsOf } from '../../packages/health-core/src/reminder-rows';
import type { FileReminderOptIn, RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { FakeDropbox, NOW, phone, recordWith } from './cloud.test-helpers';
import { eraseOnPhone } from './erase';

interface Erased { success: boolean; erased: boolean; cancel?: string[] }

const optIn = (token: string, status: 'active' | 'cancelled' = 'active', updatedAt = '2026-08-01T00:00:00.000Z'): FileReminderOptIn => ({
  status, token, email: 'user@example.com', provider: 'dropbox', updatedAt, lamport: 3,
});

async function openWith(reminderOptIn: FileReminderOptIn) {
  const dropbox = new FakeDropbox();
  const record: RoadmapFile = { ...await recordWith(['2026-10-01'], 'web'), reminderOptIn };
  dropbox.put(record);
  const { engine } = await phone(dropbox);
  await engine.cloudOpen('dropbox', 'ios-1', false, false);
  return { dropbox, engine, record };
}

describe('US-25 AC16c: the erase names the reminders to stop', () => {
  it('an erase that lands names its active opted-in row', async () => {
    const { dropbox, engine } = await openWith({ ...optIn('test-token-good'), tokens: [optIn('test-token-old', 'cancelled')] });
    const result = JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased;
    expect(result).toMatchObject({ success: true, erased: true, cancel: ['test-token-good'] });
    expect(dropbox.record.meta.eraseEpoch).toBe(1);
  });

  it('an erase held for a retry names it too, as the web cancels once its erased copy stands', async () => {
    const { dropbox, engine } = await openWith(optIn('test-token-good'));
    dropbox.uploadsWork = false;
    const result = JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased;
    expect(result).toMatchObject({ success: false, erased: true, cancel: ['test-token-good'] });
  });

  it('a refused erase names none', async () => {
    const { dropbox, engine } = await openWith(optIn('test-token-good'));
    dropbox.online = false;
    const result = JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased;
    expect(result).toMatchObject({ success: false, erased: false });
    expect(result).not.toHaveProperty('cancel');
  });

  it('a record with no reminders names none', async () => {
    const dropbox = new FakeDropbox();
    dropbox.put(await recordWith(['2026-10-01'], 'web'));
    const { engine } = await phone(dropbox);
    await engine.cloudOpen('dropbox', 'ios-1', false, false);
    const result = JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased;
    expect(result).toMatchObject({ success: true, erased: true });
    expect(result).not.toHaveProperty('cancel');
  });

  it('a row opted in again after an erase at the same epoch, still standing, is left alone', async () => {
    const { dropbox, engine, record } = await openWith(optIn('test-token-good'));
    // Another device erases first, to the same epoch, then turns reminders on again with the same token.
    dropbox.beforeNextUpload = () => {
      dropbox.put({ ...record, measurements: [], meta: { ...record.meta, eraseEpoch: 1 }, reminderOptIn: optIn('test-token-good', 'active', '2026-12-01T00:00:00.000Z') });
    };
    const result = JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased;
    expect(result).toMatchObject({ erased: true });
    expect(result).not.toHaveProperty('cancel');
    // The merged record keeps that row active (the erase's marker beside it).
    expect(rowsOf(dropbox.record.reminderOptIn)).toContainEqual(expect.objectContaining({ token: 'test-token-good', status: 'active' }));
  });
});

describe('US-25 AC16c: the phone-only erase cancels nothing', () => {
  // Its rows came from a cloud record copied down on disconnect, which may still stand, with consent, on the web.
  it('a phone-only erase of a record holding an active row names none', async () => {
    const record = await recordWith(['2026-10-01'], 'web');
    const erased = await eraseOnPhone(JSON.stringify({ ...record, reminderOptIn: optIn('test-token-good') }), null, NOW, 'ios-1');
    expect(JSON.parse(erased.record).meta.eraseEpoch).toBe(1);
    expect(erased).not.toHaveProperty('cancel');
  });
});
