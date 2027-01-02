import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readCode } from './source-code.mjs';
import { chatContextJson } from '../ios/engine/app-doors';
import { chatRecords } from '../packages/health-core/src/chat-records.test-helpers';
import { derivePlanInputs } from '../packages/health-core/src/plan-inputs';
import { rawDose } from '../packages/health-core/src/mappings';

const swift = readCode(join(__dirname, '../ios/HealthRoadmap/Chat/ChatClient.swift'));
const keys = swift.split('static let contextKeys')[1].split(']')[0];
const android = JSON.parse(readFileSync(join(__dirname, '../packages/health-core/src/__fixtures__/shared-chat.json'), 'utf8'));

it.each(['current', 'outdated'] as const)('US-15 AC110 phone context with a %s lab result', (key) => {
  const records = chatRecords();
  const record = records[key];
  const now = record.meta.updatedAt;
  const { inputs } = derivePlanInputs(record, rawDose, new Date(now));
  expect(inputs.highPotassium).toBe(true);
  const sent = JSON.parse(chatContextJson(JSON.stringify(record), now, ''));
  if (key === 'current') expect(sent).toEqual(JSON.parse(chatContextJson(JSON.stringify(records.baseline), now, '')));
  expect(sent.labEgfr).toBeDefined();
  expect(sent).not.toHaveProperty('highPotassium');
  expect(sent.labEgfrOutdated).toBe(key === 'outdated' ? true : undefined);
  for (const field of Object.keys(sent)) {
    expect(keys).toContain(`"${field}"`);
    expect(android.keys).toContain(field);
  }
});
