import * as Sentry from '@sentry/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/react-router', () => ({ captureMessage: vi.fn() }));

const WARNING = ['Lab file machine cap reached', { level: 'warning', tags: { feature: 'rate_limit', map: 'machine files per day' } }];
const LOG = ['Lab file machine cap reached: this machine refuses lab files until its day resets'];
const warnings = () => vi.mocked(Sentry.captureMessage).mock.calls;

async function load(cap: string) {
  vi.stubEnv('AI_DAILY_FILE_CAP', cap);
  vi.resetModules();
  return (await import('./rate-limiter')).machineFiles;
}

describe('US-12 AC17c: the machine spending its last lab file of the day is reported once', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 1, 7) });
    vi.mocked(Sentry.captureMessage).mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it.each(['3', '3.5'])('with a cap of %s, the third file sends one warning and one log line, and refusals send none', async (cap) => {
    const files = await load(cap);
    files.take('machine', 1);
    files.reserve('machine', 1);
    expect(warnings()).toEqual([]);
    expect(files.take('machine', 1)).toBe(true);
    for (let i = 0; i < 5; i++) expect(files.take('machine', 1)).toBe(false);
    expect(files.reserve('machine', 1)).toBeNull();
    expect(warnings()).toEqual([WARNING]);
    expect(vi.mocked(console.error).mock.calls).toEqual([LOG]);
  });

  it('a file handed back and spent again in the same day is not reported again', async () => {
    const files = await load('2');
    files.take('machine', 1);
    files.reserve('machine', 1)!();
    expect(files.take('machine', 1)).toBe(true);
    files.refund('machine', 1);
    expect(files.take('machine', 1)).toBe(true);
    expect(warnings()).toHaveLength(1);
  });

  it('a later day that fills is reported again', async () => {
    const files = await load('1');
    files.take('machine', 1);
    vi.setSystemTime(Date.UTC(2026, 11, 2, 7) - 1);
    expect(files.take('machine', 1)).toBe(false);
    expect(warnings()).toHaveLength(1);
    vi.setSystemTime(Date.UTC(2026, 11, 2, 7));
    expect(files.take('machine', 1)).toBe(true);
    expect(warnings()).toHaveLength(2);
  });

  it('a cap of 0, which switches lab reads off on purpose, sends nothing', async () => {
    const files = await load('0');
    expect(files.take('machine', 1)).toBe(false);
    expect(warnings()).toEqual([]);
  });
});
