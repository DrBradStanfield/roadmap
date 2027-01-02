// US-07 AC39a: no answer to a phone holds the lab facts. Synthetic data only.
import { expect, it } from 'vitest';
import { rawDose } from '../../packages/health-core/src/mappings';
import { derivePlanInputs } from '../../packages/health-core/src/plan-inputs';
import { createEmptyFile, createLabValue } from '../../packages/health-core/src/roadmap-file';
import { chatContextJson } from './app-doors';
import { planJson, remindersJson, screenJson } from './entry';

it('the plan, the screen, the reminders and the chat hold no lab facts', () => {
  const now = '2026-09-01T12:00:00.000Z';
  const file = createEmptyFile({ deviceId: 'facts', now });
  Object.assign(file.profile, { sex: 'female', heightCm: 165, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
  file.labValues = [createLabValue({ id: 'k', metricName: 'Potassium', value: 5.87, unit: 'mmol/L', recordedAt: '2026-08-03T00:00:00.000Z', createdAt: now })];
  const text = JSON.stringify(file);
  const chat = chatContextJson(text, now, 'facts');
  expect(derivePlanInputs(file, rawDose, new Date(now)).labFacts.potassium).toEqual({ day: '2026-08-03', value: 5.87 });
  expect(chat).not.toMatch(/5\.87|2026-08-03/);
  for (const answer of [chat, planJson(text, now, 'facts'), screenJson(text, now, 'facts', undefined, true, 'USA', true), remindersJson(text, now, 'facts')]) {
    expect(answer).not.toContain('labFacts');
  }
});
