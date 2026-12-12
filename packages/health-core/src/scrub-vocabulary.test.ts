import { describe, expect, it } from 'vitest';
import { reportFeedback } from './mcp-feedback';
import { scrubText } from './sentry-scrub';
import { feedbackVocabulary } from './scrub-vocabulary';
import { foldLpa } from './lab-catalog';
import { UNIT_DEFS } from './units';

describe('US-32 AC9a, AC9b and US-09 AC7g: feedback and error reports', () => {
  it.each([
    ['3 in a row', '3 in a row', null],
    ['3 in', '[value]', '3 in'],
    ['3 g', '[value]', '3 g'],
    ['3 %', '[value]', '3 %'],
    ['tab3kg', 'tab3kg', '3kg'],
    ['LDL 3 kg', 'LDL [value]', '3 kg'],
    ['LDL 3 mg', 'LDL [value]', 'ldl 3'],
    ['3 mg', '[value]', 'mg 3'],
    ['Na 140', 'Na [value]', 'Na 140'],
    ['the t32 column', 'the t32 column', 't3 2'],
    ['b12300', 'b12[value]', 'b12 300'],
    ['25(oh)d', '25(oh)d', null],
    ['25(oh)d 80', '25(oh)d [value]', '25 oh d 80'],
  ])('scrubs and quotes %s', (detail, scrubbed, quote) => {
    expect(scrubText(detail)).toBe(scrubbed);
    const result = reportFeedback({ kind: 'bug', title: 'Chart', detail }, '2026-12-13T00:00:00Z', true, true);
    if (quote === null) {
      expect(result.status).toBe('ok');
    } else {
      expect(result).toMatchObject({ status: 'rejected', reason: 'health-value' });
      expect(result.text.startsWith('“' + quote + '”')).toBe(true);
    }
  });

  it('gives feedback the record units and keeps short words separate from whole names', () => {
    const { unitPattern, words, phrases } = feedbackVocabulary(UNIT_DEFS, foldLpa);
    const unit = new RegExp('^(?:' + unitPattern + ')$', 'i');
    expect(['in', 'g', 'mg', 'kg', '%', 'mmol/mol'].filter(s => unit.test(s))).toEqual(['kg', '%', 'mmol/mol']);
    expect(['na', 'mg', 't3', 'lpa', 'vit'].filter(s => words.has(s))).toEqual(['mg', 't3', 'lpa', 'vit']);
    expect(phrases).toContainEqual(['25', 'oh', 'd']);
    expect(phrases).toContainEqual(['blood', 'pressure']);
  });

  it('matches every unit the record prints except inches', () => {
    const unit = new RegExp('^(?:' + feedbackVocabulary(UNIT_DEFS, foldLpa).unitPattern + ')$', 'i');
    const printed = Object.values(UNIT_DEFS).flatMap(def => [def.canonical, def.label.si, def.label.conventional]);
    expect(printed.filter(u => u !== 'in' && !unit.test(u))).toEqual([]);
  });
});
