// US-54 AC13: the profile write judges a birth year on the day it is given, not the device's clock.
import { afterEach, expect, it, vi } from 'vitest';
import { updateProfile } from './profile-edits';
import { createEmptyFile } from './roadmap-file';
import { validateHealthInputs } from './validation';

const before = '2026-12-31T09:59:59.000Z';
const after = '2026-12-31T10:00:00.000Z';
const file = () => createEmptyFile({ deviceId: 'synthetic', now: '2026-09-01T08:00:00.000Z' });

afterEach(() => vi.useRealTimers());

it('refuses next year on the day before the latest zone turns, whatever the device says', () => {
  vi.useFakeTimers({ now: new Date(after), toFake: ['Date'] });
  const outcome = updateProfile(file(), { birthYear: 2027 }, before);
  expect(outcome).toMatchObject({ status: 'rejected', reason: 'out-of-range', message: 'Birth year cannot be in the future.' });
});

it('takes the new year once the latest zone has turned, whatever the device says', () => {
  vi.useFakeTimers({ now: new Date(before), toFake: ['Date'] });
  expect(updateProfile(file(), { birthYear: 2027 }, after).status).toBe('ok');
});

it('a day that cannot be read does not stop a check with no birth in it', () => {
  expect(validateHealthInputs({ heightCm: 178 }, 'not a day').success).toBe(true);
});
