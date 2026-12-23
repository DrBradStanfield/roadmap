/**
 * US-54 (the iPhone's onboarding) and US-62 AC13 / US-01 AC1 / US-01 AC3 (the web's): the step rule each client runs today, one
 * table. Each row asks onboardingSteps one question and names the answer; rows named "difference N" hold the same
 * record on each client where the two differ, so neither is picked. A pin: a later PR replays the table in Swift.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { onboardingSteps, type OnboardingAnswer, type OnboardingAsk } from './onboarding-steps';
import { birthKept } from './validation';

interface Case { name: string; ask: OnboardingAsk; answer: OnboardingAnswer }
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(join(__dirname, '__fixtures__/onboarding-steps-cases.json'), 'utf8'));
const RULES: OnboardingAsk['rule'][] = ['phone.needsFlow', 'phone.erasedSince', 'phone.fresh', 'phone.start', 'phone.first', 'phone.next', 'phone.previous', 'phone.supplied', 'phone.birthFault', 'phone.plan', 'web.step', 'web.reached', 'web.fullForm'];

describe('the onboarding step table (US-54, US-62 AC13)', () => {
  it('names each row once and asks every rule', () => {
    expect(new Set(cases.map((c) => c.name)).size).toBe(cases.length);
    expect([...new Set(cases.map((c) => c.ask.rule))].sort()).toEqual([...RULES].sort());
  });

  it('holds both sides of every named difference', () => {
    const sides = new Map<string, Set<string>>();
    for (const { name } of cases) {
      const m = /^(difference \d+) \([^)]*\), (phone|web):/.exec(name);
      if (m) sides.set(m[1], (sides.get(m[1]) ?? new Set()).add(m[2]));
    }
    expect(sides.size).toBeGreaterThanOrEqual(4);
    // Difference 5, the Apple Health page, has no web side: the web has no such page.
    for (const [difference, clients] of sides) if (difference !== 'difference 5') expect([difference, [...clients].sort()]).toEqual([difference, ['phone', 'web']]);
  });

  // US-54 AC11: the iPhone asks a stored birth again exactly when the web's birth step would not keep it.
  it('finds a birth fault exactly where the web does not keep the birth', () => {
    const births = cases.flatMap(({ ask, answer }) => (ask.rule === 'phone.birthFault' ? [{ ask, answer }] : []));
    expect(births.length).toBeGreaterThanOrEqual(6);
    for (const { ask, answer } of births) expect([ask, answer === null]).toEqual([ask, birthKept({ birthYear: ask.birthYear, birthMonth: ask.birthMonth ?? undefined }, ask.today)]);
  });

  it.each(cases)('$name', ({ ask, answer }) => {
    expect(onboardingSteps(ask)).toEqual(answer);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (OnboardingStepsTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/onboarding-steps-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/OnboardingStepsTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
