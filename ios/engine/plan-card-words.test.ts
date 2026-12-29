import { readCode } from '../../tests/source-code.mjs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evidenceHeading, PRIORITY_WORDS, SOURCES_ONLY, WHY_THIS_SUGGESTION } from '../../packages/health-core/src/plan-card-words';

const swift = readCode(join(__dirname, '../HealthRoadmap/Plan/PlanCardView.swift'));
const table = swift.slice(swift.indexOf('enum PlanCardWords'), swift.indexOf('}', swift.indexOf('enum PlanCardWords')));
const why = /static let why = "([^"]*)"/.exec(table)?.[1];
const sources = /static let sources = "([^"]*)"/.exec(table)?.[1];
const priority = Object.fromEntries([...(/static let priority = \[([^\]]*)\]/.exec(table)?.[1] ?? '').matchAll(/"([^"]*)": "([^"]*)"/g)].map(m => [m[1], m[2]]));

describe('US-60 AC9: the plan card says the web\'s words on the iPhone', () => {
  it('the shared table holds the approved words', () => {
    expect(WHY_THIS_SUGGESTION).toBe('Why this suggestion?');
    expect([evidenceHeading('Because'), evidenceHeading(''), evidenceHeading()]).toEqual(['Why this suggestion?', 'Sources', 'Sources']);
    expect(PRIORITY_WORDS).toEqual({ urgent: 'Urgent', attention: 'Next step' });
  });

  it('the Swift copy equals the shared table', () => {
    expect(why).toBe(WHY_THIS_SUGGESTION);
    expect(sources).toBe(SOURCES_ONLY);
    expect(priority).toEqual(PRIORITY_WORDS);
  });

  it('the evidence heading and the grouped card badge draw from that copy, and the old words are gone', () => {
    expect(swift).toContain('heading: PlanCardWords.evidence(reason: suggestion.reason)');
    expect(swift).toContain('PlanCardWords.priority[priority]');
    expect(swift).not.toContain('"Why is this here?"');
    expect(swift).not.toContain('"Attention"');
  });
});
