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
  const lastScrub = (message: string) => {
    const event = { message };
    impl.scrubEventText(event);
    return event.message;
  };

  it.each(KEYPADS)('%s digits: a number', (_keypad, typed) => {
    expect(lastScrub(typed('result 3.2') + ' mmol/L today').trimEnd()).toBe('result [value] today');
    expect(lastScrub('LDL ' + typed('3.2'))).toBe('LDL [value]');
    expect(lastScrub(typed('140') + ' LDL')).toBe('[value] LDL');
    const event = { message: 'BP ' + typed('140') + ' / ' + typed('90') };
    impl.scrubEventText(event);
    expect(event.message).toBe('BP [value] / [value]');
  });

  it('two numbers after one name, typed on two keypads, are both scrubbed', () => {
    expect(lastScrub('LDL \u0663 140')).toBe('LDL [value] [value]');
  });

  it('numbers typed on two keypads after one name are all scrubbed, over a line break and in an address', () => {
    const url = impl.scrubUrl('https://example.test/glucose and 41 is \u0665\u0665: 62');
    const event = { message: 'LDL\n\u0663 140', request: { url } };
    impl.scrubEventText(event);
    expect(event.message).toBe('LDL\n[value] [value]');
    expect(event.request.url).toBe('https://example.test/glucose and [value] is [value]: [value]');
  });

  it('a number before a unit with spaces round its slash is scrubbed, for every unit with a slash', () => {
    const units = [...SCRUB_UNITS.filter((u) => u.includes('/')), 'x 10e9/L', '10^9/L', 'cells/uL', 'cells/mm3', 'mL/min/1.73 m2', 'gm/dL', 'Units/L'];
    for (const unit of units) {
      for (const slash of [' / ', '/ ', ' /', '  /  ']) {
        const text = `result 4.2 ${unit.replace(/\//g, slash)} today`;
        expect(lastScrub(text), text).toMatch(/^result \[value\]/);
        expect(lastScrub(text), text).not.toContain('4.2');
      }
    }
    expect(lastScrub('result 4.2 mmol / L today')).toBe('result [value] mmol / L today');
  });

  it('a number after a spaced unit that ends in a test name is scrubbed too, in either digits', () => {
    for (const unit of ['mg / g creatinine', 'mg /g creatinine', 'mg / mmol creatinine', '/ 100 WBC']) {
      for (const [first, second] of [['4.2', '640'], ['\u0664', '640'], ['4.2', '\u0666\u0664\u0660'], ['\u0664', '\u0666\u0664\u0660']]) {
        for (const gap of [' ', ': ', '\n']) {
          const text = `${first} ${unit}${gap}${second}`;
          expect(lastScrub(text), text).toMatch(/\[value\]\s*$/);
          expect(lastScrub(text), text).not.toMatch(/4\.2|640/);
        }
      }
    }
  });

  const POWERS = ['×10⁹', 'x10^9', 'x 10^9', '10^9', '10e9', 'x10e9', '10*9', '10**9', '10(9)', '10^(9)', '×10³', 'x10^3', 'x 10 ^ 3'];
  it.each([
    ...POWERS.flatMap((power) => [`${power}/L`, `${power}/µl`, `${power}/uL`, `${power}/mm3`]), 'cells/mm3', 'cells/cu mm',
  ])('a number before %s with a space or a line break beside its slash, and a test name after it, is scrubbed', (unit) => {
    for (const slash of [' / ', '/ ', ' /', '  /  ', '\n/ ', '/\n']) {
      for (const name of ['WBC', 'platelets', 'lymphocytes']) {
        const text = `result 4.2 ${unit.replace('/', slash)} ${name}`;
        expect(lastScrub(text), text).toMatch(/^result \[value\] /);
        expect(lastScrub(text), text).toMatch(new RegExp(`${name}$`));
      }
    }
  });

  it('a number beside a power-of-ten unit is scrubbed whole, with the Arabic decimal mark, on two keypads or after a name', () => {
    for (const text of ['result 5\u066B3 ×10⁹ / L WBC', 'result \u06652 ×10⁹ / L WBC', 'result_4.2 ×10⁹ / L WBC, \u0663 rows', 'igf-1 ×10⁹ / L, \u06F2\u06F0\u06F7']) {
      expect(lastScrub(text), text).not.toMatch(/\d/);
    }
  });

  it('a text read again in ASCII digits, or with a long number before a spaced unit, is no shorter', () => {
    for (const long of ['\u0669\u0663\u0663 mg/L then', '\u0669 mg/g creatinine then', '4.987654321987654321 x10^9 / L WBC then'].map((head) => head.padEnd(204, 'x'))) {
      expect(lastScrub(long)).not.toMatch(/9/);
      expect(lastScrub(long).length).toBeGreaterThanOrEqual(204);
    }
  });

  it('the unit rule, the name rules and the pair rule read a text before the spaced unit does', () => {
    expect(lastScrub('4-10  /  100 WBC, \u0663 rows')).toMatch(/^\[value\]-\[value\] {2}\/ {2}\[value\] WBC/);
    expect(lastScrub('result_8.6 mmol /\nL LDL')).toBe('result_[value] mmol /\nL LDL');
  });

  it('ordinary text stays as written', () => {
    for (const text of ['retry 3 / 4 failed', '3 files / 2 folders', 'page 2 / 10', '12 tests / min', 'step 4 / last',
      'at 10 / 12 the list ended', 'route a / b, 5 users / day', '\u0663 retries', 'HTTP 500 / upstream']) {
      expect(lastScrub(text), text).toBe(asciiDigits(text));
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
