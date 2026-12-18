// US-54 AC14: the iPhone's onboarding plan comes from health-core through the optional door onboardingPlanJson, as
// the app loads it (bundle.ts, the envelope). Every phone.plan row of the shared table answers the same through the
// door as health-core's onboardingSteps; OnboardingStepsTableTests replays the same rows in the app's real engine.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { engine } from './bundle';
import { onboardingSteps, type OnboardingAsk } from '../../packages/health-core/src/onboarding-steps';

const { cases } = JSON.parse(readFileSync(join(__dirname, '../../packages/health-core/src/__fixtures__/onboarding-steps-cases.json'), 'utf8')) as
  { cases: { name: string; ask: OnboardingAsk & Record<string, unknown>; answer: unknown }[] };
const door = engine.onboardingPlanJson as (ask: string) => { ok: boolean; value?: string; reason?: string };
const plans = cases.filter((c) => c.ask.rule === 'phone.plan');

describe('onboardingPlanJson (US-54 AC14)', () => {
  it('holds plan rows, the day boundary in Pacific/Auckland and UTC among them', () => {
    expect(plans.length).toBeGreaterThanOrEqual(6);
    expect(plans.map((c) => c.name).join('\n')).toMatch(/Pacific\/Auckland[\s\S]*UTC/);
  });

  it.each(plans)('$name', ({ ask, answer }) => {
    const { rule, ...sent } = ask;
    expect(rule).toBe('phone.plan');
    const answered = door(JSON.stringify(sent));
    expect(answered.ok).toBe(true);
    expect(JSON.parse(answered.value as string)).toEqual(answer);
    expect(answer).toEqual(onboardingSteps(ask));
  });

  // The phone's day decides: the same Apple Health weight is stale on 26 October (Auckland, already the 26th at 13:00
  // UTC on the 25th), so it is asked, and fresh on 25 October (UTC at that moment), so it is supplied.
  it('reads the day it is given, never the clock', () => {
    const ask = (today: string) => JSON.stringify({ profile: { sex: true, birth: true, height: true }, hasWeight: true, weightDay: '2025-10-25', today, healthAsked: true, onlyMissing: false, fromHealth: ['sex', 'weight'] });
    expect(JSON.parse(door(ask('2026-10-26')).value as string)).toMatchObject({ supplied: ['sex'], first: 'weight' });
    expect(JSON.parse(door(ask('2026-10-25')).value as string)).toMatchObject({ supplied: ['sex', 'weight'], first: 'review' });
  });

  it('refuses an ask that does not read, never guessing a plan', () => {
    for (const bad of ['', '{}', JSON.stringify({ profile: { sex: true, birth: true, height: true }, hasWeight: true, weightDay: null, today: '26/10/2026', healthAsked: true, onlyMissing: false, fromHealth: [] }),
      JSON.stringify({ profile: { sex: true, birth: true, height: true }, hasWeight: true, weightDay: null, today: '2026-10-26', healthAsked: true, onlyMissing: false, fromHealth: ['review'] }),
      JSON.stringify({ profile: { sex: true, birth: true, height: true, weight: 70 }, hasWeight: true, weightDay: null, today: '2026-10-26', healthAsked: true, onlyMissing: false, fromHealth: [] })]) {
      expect(door(bad).ok, bad).toBe(false);
    }
  });
});
