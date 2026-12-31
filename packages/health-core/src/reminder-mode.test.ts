import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { transition, type ReminderEvent, type ReminderMode } from './reminder-mode';

const modes: ReminderMode[] = [
  { kind: 'off' }, { kind: 'asking', attempt: 2 }, { kind: 'on', epoch: 1 },
  { kind: 'paused', epoch: 1 }, { kind: 'paused', epoch: null },
];
const grant = { kind: 'asked', attempt: 2, granted: true, epoch: 1, askedAt: 1, lastRead: null } as const;
const events: ReminderEvent[] = [
  { kind: 'compatible' }, { kind: 'erased' }, { kind: 'tappedOff' }, { kind: 'tappedOn', attempt: 3 },
  ...[null, 0, 1, 2].flatMap(epoch => [{ kind: 'read', epoch }, { kind: 'incompatible', epoch }] as const),
  grant, { ...grant, attempt: 1 }, { ...grant, granted: false }, { ...grant, epoch: null },
  { ...grant, epoch: 0 }, { ...grant, askedAt: 0, lastRead: 1 }, { ...grant, askedAt: null },
  { ...grant, askedAt: null, lastRead: 1 }, { ...grant, askedAt: null, lastRead: 0 },
];

it('US-83 AC9 pins every reminder mode and event including effects', async () => {
  const rows = modes.flatMap(mode => events.map(event => ({ mode, event, ...transition(mode, event) })));
  const table = '[\n' + rows.map(row => '  ' + JSON.stringify(row)).join(',\n') + '\n]\n';
  await expect(table).toMatchFileSnapshot('./__fixtures__/reminder-mode-cases.json');
});

it('both ports pin the committed table', () => {
  const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/reminder-mode-cases.json'))).digest('hex');
  for (const file of [
    'ios/HealthRoadmapTests/ReminderModeTableTests.swift',
    'android/app/src/test/kotlin/com/drstanfield/healthroadmap/reminders/ReminderModeTest.kt',
  ]) {
    expect(readFileSync(join(__dirname, '../../..', file), 'utf8')).toContain(`tableSHA256 = "${hash}"`);
  }
});
