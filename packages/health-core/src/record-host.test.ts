import { expect, it } from 'vitest';
import { contextOf } from './record-host';

it('reads the current device and clock for each sync context', () => {
  let device = 'first';
  let time = 0;
  const host = { deviceId: () => device, clock: { now: () => time } };
  expect(contextOf(host)).toEqual({ deviceId: 'first', now: '1970-01-01T00:00:00.000Z' });
  device = 'second';
  time += 1234;
  expect(contextOf(host)).toEqual({ deviceId: 'second', now: '1970-01-01T00:00:01.234Z' });
});
