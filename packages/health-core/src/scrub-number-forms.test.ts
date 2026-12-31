/**
 * US-09 AC7n and US-32 AC9e: which written forms of a number and a unit the text scrub and the
 * feedback check read. Invented values only.
 */
import { describe, expect, it } from 'vitest';
import { canonicalFeedback, reportFeedback } from './mcp-feedback';
import { asciiDigits } from './parseNumber';
import { SCRUB_UNITS } from './scrub-vocabulary';
import * as source from './sentry-scrub-server';
import { scrubText as sourceText, scrubUrl } from './sentry-scrub';
// @ts-expect-error: generated plain ESM, no types
import * as generated from '../../../instrument-scrub.mjs';

const COPIES = [
  ['source', { scrubText: sourceText, scrubUrl, scrubEventText: source.scrubEventText }],
  ['generated', generated as { scrubText: typeof sourceText; scrubUrl: typeof scrubUrl; scrubEventText: typeof source.scrubEventText }],
] as const;
const keypad = (zero: number, point = '\u066B') => (text: string) =>
  text.replace(/\d/g, (d) => String.fromCharCode(zero + Number(d))).replace(/\./g, point);
const KEYPADS = [['Arabic', keypad(0x660)], ['Persian', keypad(0x6F0)], ['Persian with a full stop', keypad(0x6F0, '.')]] as const;
const report = (detail: string) => reportFeedback({ kind: 'bug', title: 'Chart', detail }, '2026-12-30T00:00:00Z', true, true);

describe.each(COPIES)('US-09 AC7n: the text scrub reads Arabic and Persian digits and spaced units (%s)', (_name, impl) => {
  it.each(KEYPADS)('%s digits: a number', (_keypad, typed) => {
    expect(impl.scrubText(typed('result 3.2') + ' mmol/L today')).toBe('result [value] today');
    expect(impl.scrubText('LDL ' + typed('3.2'))).toBe('LDL [value]');
    expect(impl.scrubText(typed('140') + ' LDL')).toBe('[value] LDL');
    const event = { message: 'BP ' + typed('140') + ' / ' + typed('90') };
    impl.scrubEventText(event);
    expect(event.message).toBe('BP [value] / [value]');
  });

  it('two numbers after one name, typed on two keypads, are both scrubbed', () => {
    expect(impl.scrubText('LDL \u0663 140')).toBe('LDL [value] [value]');
  });

  it('numbers typed on two keypads after one name are all scrubbed, over a line break and in an address', () => {
    const url = impl.scrubUrl('https://example.test/glucose and 41 is \u0665\u0665: 62');
    const event = { message: 'LDL\n\u0663 140', request: { url } };
    impl.scrubEventText(event);
    expect(event.message).toBe('LDL\n[value] [value]');
    expect(event.request.url).toBe('https://example.test/glucose and [value] is [value]: [value]');
  });

  it('a unit with spaces round its slash is the same unit, for every unit with a slash', () => {
    for (const unit of SCRUB_UNITS.filter((u) => u.includes('/'))) {
      for (const slash of [' / ', '/ ', ' /', '  /  ']) {
        const text = `result 4.2 ${unit.replace(/\//g, slash)} today`;
        expect(impl.scrubText(text), text).toBe('result [value] today');
      }
    }
    for (const unit of ['x 10e9 / L', '10^9 / L', 'cells / uL', 'cells / mm3', 'mL / min / 1.73 m2', 'gm / dL', 'Units / L']) {
      expect(impl.scrubText(`result 4.2 ${unit} today`), unit).toBe('result [value] today');
    }
  });

  it('ordinary text stays as written', () => {
    for (const text of ['retry 3 / 4 failed', '3 files / 2 folders', 'page 2 / 10', '12 tests / min', 'step 4 / last',
      'at 10 / 12 the list ended', 'route a / b, 5 users / day', '\u0663 retries', 'HTTP 500 / upstream']) {
      expect(impl.scrubText(text), text).toBe(asciiDigits(text));
    }
  });
});

describe('US-32 AC9e: the feedback check reads the same forms', () => {
  it.each(KEYPADS)('%s digits: a value is refused', (_keypad, typed) => {
    for (const detail of [typed('3.2') + ' mmol/L on the chart', 'my bmi ' + typed('31') + ' is wrong']) {
      expect(report(detail), detail).toMatchObject({ status: 'rejected', reason: 'health-value' });
    }
  });

  it('a value whose unit has spaces round its slash is refused', () => {
    expect(report('the chart draws 3.2 mmol / L')).toMatchObject({ status: 'rejected', reason: 'health-value' });
  });

  it('a report with no value is filed as it was written', () => {
    const detail = '\u0663 rows are missing, page 2 / 10';
    const result = report(detail);
    expect(result.status).toBe('ok');
    expect(result.text).toContain(detail);
    expect(canonicalFeedback({ kind: 'bug', title: 'Chart', detail }).detail).toBe(detail);
  });
});
