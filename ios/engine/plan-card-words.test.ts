// US-60 AC9 (lead M22 part (c), Brad 2026-12-13): the plan card's "why" heading and its priority words are
// the web's on both apps, from one table in packages/health-core/src/plan-card-words.ts. The web imports it;
// the iPhone's copy is Swift (it ships with the app, so build 18 keeps its own words), read here from the
// source, as lab-consent-wording.test.ts reads AIConsent.swift. The engine sends none of these words.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRIORITY_WORDS, WHY_THIS_SUGGESTION } from '../../packages/health-core/src/plan-card-words';
import { CAUTION_WORDS } from '../../packages/health-core/src/card-cautions';

const swift = readFileSync(join(__dirname, '../HealthRoadmap/Plan/PlanCardView.swift'), 'utf8');
const table = swift.slice(swift.indexOf('enum PlanCardWords'), swift.indexOf('}', swift.indexOf('enum PlanCardWords')));
const caution = /static let caution = "([^"]*)"/.exec(table)?.[1];
const why = /static let why = "([^"]*)"/.exec(table)?.[1];
const priority = Object.fromEntries([...(/static let priority = \[([^\]]*)\]/.exec(table)?.[1] ?? '').matchAll(/"([^"]*)": "([^"]*)"/g)].map(m => [m[1], m[2]]));

describe('US-60 AC9: the plan card says the web\'s words on the iPhone', () => {
  it('the shared table holds the approved words', () => {
    expect(WHY_THIS_SUGGESTION).toBe('Why this suggestion?');
    expect(PRIORITY_WORDS).toEqual({ urgent: 'Urgent', attention: 'Next step' });
  });

  it('the Swift copy equals the shared table', () => {
    expect(why).toBe(WHY_THIS_SUGGESTION);
    expect(priority).toEqual(PRIORITY_WORDS);
  });

  it('the evidence heading and the grouped card badge draw from that copy, and the old words are gone', () => {
    expect(swift).toContain('heading: PlanCardWords.why');
    expect(swift).toContain('PlanCardWords.priority[priority]');
    expect(swift).not.toContain('"Why is this here?"');
    expect(swift).not.toContain('"Attention"');
  });
});

describe('US-73 AC25: a closed card\'s caution line says the shared words on the iPhone', () => {
  it('the Swift copy equals health-core\'s CAUTION_WORDS, and the row draws it from that copy', () => {
    expect(CAUTION_WORDS).toBe('Read before starting');
    expect(caution).toBe(CAUTION_WORDS);
    expect(swift).toContain('caution?.value == true ? PlanCardWords.caution : nil');
    // The closed row draws that copy; a plan card's flag comes from cautionLine, a supplement list row's from the engine's row (US-80).
    expect(swift).toContain('if !expanded, caution {\n                        Text(PlanCardWords.caution)');
    expect(swift).toContain('suggestion.cautionLine != nil');
  });
});
