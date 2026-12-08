// US-07 AC33: evidence.ts and card-wording.ts split into one file per card family,
// a pure move. The fixture holds every export of both files as main built them
// before the split, key order included; this test must pass unchanged after it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as evidence from './evidence';
import * as wording from './card-wording';

const FIXTURE = readFileSync(new URL('./__fixtures__/evidence-before-split.json', import.meta.url), 'utf8');

const strings = (m: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v === 'string').sort(([a], [b]) => a.localeCompare(b)));

/** The same shape, built the same way, as the fixture. */
const now = () => ({
  exports: { evidence: Object.keys(evidence).sort(), cardWording: Object.keys(wording).sort() },
  SUGGESTION_EVIDENCE: evidence.SUGGESTION_EVIDENCE,
  US_SUPPLEMENT_REFERENCES: evidence.US_SUPPLEMENT_REFERENCES,
  STAT_CARD_EVIDENCE: evidence.STAT_CARD_EVIDENCE,
  GUIDE_REFERENCES: evidence.GUIDE_REFERENCES,
  builders: {
    ibw: [evidence.getIbwEvidence('male'), evidence.getIbwEvidence('female')],
    protein: [evidence.getProteinEvidence(70, 1.2), evidence.getProteinEvidence(70, 1, 40)],
    bmi: [evidence.getBmiEvidence(27, 'male'), evidence.getBmiEvidence(27, 'female', 0.45), evidence.getBmiEvidence(22, 'male')],
  },
  cardWording: {
    strings: strings(wording),
    proteinText: (['standard', 'reduced', 'low'] as const).map((k) => wording.proteinText(k, 84, '70 kg')),
  },
});

describe('evidence and card wording split by family (US-07 AC33)', () => {
  const before = JSON.parse(FIXTURE);

  it('every export, every entry and every text equals the fixture', () => {
    expect(now()).toEqual(before);
  });

  it('keeps the key order of every map, byte for byte', () => {
    expect(Object.keys(evidence.SUGGESTION_EVIDENCE)).toEqual(Object.keys(before.SUGGESTION_EVIDENCE));
    expect(JSON.stringify(now(), null, 2) + '\n').toBe(FIXTURE);
  });

  it('the fixture is not empty', () => {
    expect(Object.keys(before.SUGGESTION_EVIDENCE).length).toBeGreaterThan(60);
    expect(Object.keys(before.cardWording.strings)).toContain('RETINOID_TEXT');
  });
});
