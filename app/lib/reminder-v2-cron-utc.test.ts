/**
 * US-23 AC6b — the cron's re-send cooldown counts UTC days, so it gives the
 * same answer whatever zone the machine runs in (Fly runs in UTC; a laptop
 * running the cron or this suite need not). Pinned to Pacific/Auckland, whose
 * daylight saving starts inside a 90-day cooldown from 1 September; a local
 * `setDate` there lands an hour short, on the previous UTC day.
 */
process.env.TZ = 'Pacific/Auckland';

import { describe, it, expect, vi } from 'vitest';

vi.mock('./supabase-cron-lock.server', () => ({ tryAcquireCronLock: vi.fn() }));
vi.mock('./email.server', () => ({ buildReminderV2EmailHtml: vi.fn(), sendReminderEmail: vi.fn() }));
vi.mock('./reminder-v2.server', () => ({
  buildUnsubscribeUrl: vi.fn(), getOptinsBatch: vi.fn(), inQuietPeriod: vi.fn(),
  purgeTombstones: vi.fn(), recordSent: vi.fn(),
}));
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn() }));
vi.mock('./product-events.server', () => ({ recordServerEvent: vi.fn() }));

import { dueItemsFor } from './reminder-v2-cron.server';
import type { ReminderV2Optin } from './reminder-v2.server';

const optin: ReminderV2Optin = {
  id: 'o1', email: 'synthetic@example.com', provider: 'typed', token: 't', created_at: '2026-01-01T00:00:00Z',
  schedule: [{ category: 'screening_colorectal', label: 'Colonoscopy', dueAt: '2026-08-01' }],
  last_sent: { screening_colorectal: '2026-09-01' },
};

describe('the cron cooldown counts UTC days (US-23 AC6b)', () => {
  it('runs in Auckland, ahead of UTC', () => {
    expect(new Date('2026-06-15T12:00:00Z').getDate()).toBe(16);
  });

  it('re-sends a screening 90 UTC days after the last send, not a day early', () => {
    expect(dueItemsFor(optin, '2026-11-29').due).toEqual([]);
    expect(dueItemsFor(optin, '2026-11-30').due).toEqual(optin.schedule);
  });

  it('US-17 AC15: a follow-up to organize, due at its past screening month, goes on the next run, then waits out the 90 days', () => {
    const followup = { ...optin, schedule: [{ ...optin.schedule[0], dueAt: '2026-09-01' }], last_sent: {} };
    expect(dueItemsFor(followup, '2026-11-05').due).toHaveLength(1);
    const sent = { ...followup, last_sent: { screening_colorectal: '2026-11-05' } };
    expect(dueItemsFor(sent, '2027-02-02').due).toEqual([]);
    expect(dueItemsFor(sent, '2027-02-03').due).toHaveLength(1);
  });

  it('US-17 AC15: the cooldown is per category, so a routine send within 90 days holds the follow-up until it ends', () => {
    // A routine colonoscopy reminder went on 1 October; the abnormal result recorded since waits for 30 December.
    const followup = { ...optin, schedule: [{ ...optin.schedule[0], dueAt: '2026-09-01' }], last_sent: { screening_colorectal: '2026-10-01' } };
    expect(dueItemsFor(followup, '2026-11-05').due).toEqual([]);
    expect(dueItemsFor(followup, '2026-12-29').due).toEqual([]);
    expect(dueItemsFor(followup, '2026-12-30').due).toHaveLength(1);
  });
});

describe('US-06 AC41 PSA email schedule and rendered reminder', () => {
  it.each([
    [69, 3, '2026-07-01'], [70, 3, '2027-04-01'], [79, 6.4, '2027-04-01'],
    [79, 6.5, '2026-07-01'], [80, 6.4, null], [80, 6.5, null],
  ] as const)('age %i, PSA %s', async (age, value, dueAt) => {
    const { buildReminderV2EmailHtml } = await vi.importActual<typeof import('./email.server')>('./email.server');
    const { createEmptyFile, createMeasurement } = await import('../../packages/health-core/src/roadmap-file');
    const { computeReminderSchedule } = await import('../../packages/health-core/src/reminder-schedule');
    const now = '2026-06-01T00:00:00Z';
    const file = createEmptyFile({ deviceId: 'email', now });
    Object.assign(file.profile, { sex: 'male', birthYear: 2026 - age, birthMonth: 1 });
    file.screenings.prostateDiscussion = 'will_screen';
    file.measurements = [createMeasurement({ id: 'p', metricType: 'psa', value, recordedAt: '2026-04-01', createdAt: now })];
    const schedule = computeReminderSchedule(file, new Date(now));
    const { due } = dueItemsFor({ ...optin, schedule }, dueAt ?? '2028-01-01');
    expect(due.filter(i => i.category === 'screening_prostate').map(i => i.dueAt)).toEqual(dueAt ? [dueAt] : []);
    const html = buildReminderV2EmailHtml(due, 'https://example.com', { fullSchedule: schedule });
    expect(html.includes('PSA test, due')).toBe(!!dueAt);
    expect(html).not.toMatch(/Repeat PSA|ng\/mL/);
  });
});

it('US-17 AC15: the lung reminder email falls 12 months after the follow-up CT', async () => {
  const { buildReminderV2EmailHtml } = await vi.importActual<typeof import('./email.server')>('./email.server');
  const { createEmptyFile } = await import('../../packages/health-core/src/roadmap-file');
  const { computeReminderSchedule } = await import('../../packages/health-core/src/reminder-schedule');
  const now = '2026-12-15T12:00:00Z';
  const file = createEmptyFile({ deviceId: 'email', now });
  Object.assign(file.profile, { sex: 'female', birthYear: 1958, birthMonth: 1 });
  Object.assign(file.screenings, {
    lungSmokingHistory: 'former_smoker', lungPackYears: 30, lungScreening: 'annual_ldct',
    lungLastDate: '2025-11', lungResult: 'abnormal', lungFollowupStatus: 'completed', lungFollowupDate: '2026-05',
  });
  const schedule = computeReminderSchedule(file, new Date(now));
  const email = (day: string) => buildReminderV2EmailHtml(dueItemsFor({ ...optin, schedule }, day).due,
    'https://example.com', { fullSchedule: schedule });
  expect.soft(email('2027-04-30')).not.toContain('Lung screening (low-dose CT), due');
  expect(email('2027-05-01')).toContain('Lung screening (low-dose CT), due May 2027');
});
