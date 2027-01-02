/**
 * US-13 AC27, US-12 AC11: a printed blood pressure takes its day whole or not at all, in every file order, on both
 * platforms. The numbers go through the real parser. Synthetic values only.
 */
import { describe, expect, it } from 'vitest';
import { NOT_SAVED_TEXT } from './import-review';
import { parseUnifiedResult, toUnifiedResult } from './lab-extraction';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import { DAY, extracted, holding, NOW, opened, orders, pressureOn, saved, type Report } from './pressure-one-reading.test-helpers';
import { uploadList } from './upload-list';
import { uploadReview } from './upload-review';
import { uploadView } from './upload-view';
import { allRows } from './upload-view.property.base.test-helpers';

const LATER = '2026-11-10';
const cleared = (...refs: string[]) => ({ ticks: Object.fromEntries(refs.map((ref) => [ref, false])) });
/** What the day holds after Save: the same in every order of the files, on both platforms, and no number filed as a lab row. */
async function expectDay(reports: Report[], day: string, held = '/') {
  for (const order of orders(reports)) for (const platform of ['web', 'phone'] as const) {
    const file = await saved(opened(order, platform), holding(held));
    expect(pressureOn(file), `${platform}: ${JSON.stringify(order)}`).toBe(day);
    expect(file.labValues).toEqual([]);
  }
}

describe('US-13 AC27: a half never takes its partner from a whole reading', () => {
  it.each<[string, Report[]]>([
    ['a top alone beside a pair', [{ values: 'S150' }, { values: 'S120 D80' }]],
    ['a bottom alone beside a pair', [{ values: 'D110' }, { values: 'S120 D80' }]],
    ['a top alone beside a later report\'s previous column', [{ values: 'S150' }, { day: LATER, previous: { day: DAY, values: 'S120 D80' } }]],
    ['a pair with its top cleared', [{ values: 'S150 D95', choices: cleared('v0') }, { values: 'S120 D80' }]],
    ['a pair with a misread top', [{ values: 'S20 D85' }, { values: 'S120 D80' }]],
    ['a pair the wrong way up', [{ values: 'S80 D120' }, { values: 'S120 D80' }]],
    ['a page cut in two', [{ values: 'S150' }, { values: 'D95' }, { values: 'S120 D80' }]],
  ])('%s: the pair is saved', (_name, reports) => expectDay(reports, '120/80'));

  it.each<[string, Report[]]>([
    ['its top cleared', [{ values: 'S150 D95', choices: cleared('v0') }, { values: 'S120' }]],
    ['its top unreadable', [{ values: 'S?? D95' }, { values: 'S120' }]],
  ])('a pair with %s, and a top alone: nothing is saved', (_name, reports) => expectDay(reports, '/'));
});

describe('US-13 AC27: a page cut in two', () => {
  it('joins two halves alone', () => expectDay([{ values: 'S120' }, { values: 'D80' }], '120/80'));
  it('joins them when one is read twice', () => expectDay([{ values: 'S120' }, { values: 'S120' }, { values: 'D80' }], '120/80'));
  it('refuses two different tops and one bottom', () => expectDay([{ values: 'S150' }, { values: 'S140' }, { values: 'D80' }], '/'));
  it('joins them once one top is cleared', () => expectDay([{ values: 'S150', choices: cleared('v0') }, { values: 'S140' }, { values: 'D80' }], '140/80'));
  it('says that both are refused, in the words of a half alone', () => {
    const s = opened([{ values: 'S150' }, { values: 'S140' }, { values: 'D80' }]);
    const { rows } = uploadList(s, holding('/'), NOW, uploadReview(s, holding('/'), NOW), () => 'si');
    expect(rows.map((r) => r.error ?? r.caption)).toEqual([PRESSURE_NEEDS_BOTH, NOT_SAVED_TEXT.sameDay, PRESSURE_NEEDS_BOTH]);
  });
});

describe('US-13 AC27: a day of the record', () => {
  it('a half alone completes a saved half', () => expectDay([{ values: 'S120' }], '120/80', '/80'));
  it.each<[string, Report[], string]>([
    ['bottom', [{ values: 'S120' }, { values: 'D300' }], '/80'], ['bottom under Replace', [{ values: 'S120' }, { values: 'D300', choices: { replace: { v0: 'held-diastolic_bp' } } }], '/80'],
    ['top', [{ values: 'S400' }, { values: 'D80' }], '120/'],
  ])('a half alone does not complete a saved half beside a misread %s alone', (_name, reports, held) => expectDay(reports, held, held));
  it('a pair completes a saved half it agrees with', () => expectDay([{ values: 'S120 D80' }], '120/80', '/80'));
  it('a pair that differs from a saved half leaves it, and waits for Replace', () => expectDay([{ values: 'S120 D85' }], '/80', '/80'));
  it('under Replace the pair goes in whole', () => expectDay([{ values: 'S120 D85', choices: { replace: { v1: 'held-diastolic_bp' } } }], '120/85', '/80'));
  it('a second pair never takes one number of the day from the first', async () => {
    const first = { values: 'S120 D90', choices: { replace: { v1: 'held-diastolic_bp' } } };
    const second = { values: 'S130 D85', choices: { replace: { v0: 'held-systolic_bp' } } };
    expect(pressureOn(await saved(opened([first, second]), holding('120/80')))).toBe('120/90');
  });
  it('two different tops alone do not complete a saved bottom', () => expectDay([{ values: 'S150' }, { values: 'S140' }], '/80', '/80'));
  it('a top and a bottom of two readings, each under Replace, are not one reading', () => expectDay([
    { values: 'S103 D52', choices: { ...cleared('v1'), replace: { v0: 'held-systolic_bp' } } }, { values: 'D51', choices: { replace: { v0: 'held-diastolic_bp' } } },
  ], '104/53', '104/53'));
  it('a half whose other half was cleared does not complete a saved half', () => expectDay([{ values: 'S150 D95', choices: cleared('v0') }], '120/', '120/'));
});

describe('US-12 AC11: the model\'s two lists', () => {
  it.each<[string, Report, string]>([
    ['a second pair in the additional list', { values: 'S152 D94', extra: 'S138 D86' }, '152/94'],
    ['a second pair there with no unit', { values: 'S152 D94', extra: 'S138_ D86_' }, '152/94'],
    ['a second top there', { values: 'S152 D94', extra: 'S138' }, '152/94'],
    ['the same pair in both lists', { values: 'S120 D80', extra: 'S120 D80' }, '120/80'],
    ['both pairs in the additional list', { extra: 'S150 D95 S120 D80' }, '150/95'],
    ['the only pair there, with no unit', { extra: 'S138_ D86_' }, '138/86'],
    ['one pair over the two lists', { values: 'S138', extra: 'D86' }, '138/86'],
    ['bottoms first', { values: 'D95 S150 D80 S120' }, '150/95'],
    ['three readings, one bottom left out', { values: 'S150 D95 S140 S130 D85' }, '150/95'],
    ['two readings and an average top', { values: 'S150 D95 S140 D90 S145' }, '150/95'],
    ['tops first, then bottoms', { values: 'S150 S120 D95 D80' }, '/'],
    ['tops first, then the bottoms in another order', { values: 'S150 S120 D80 D95' }, '/'],
    ['a misread top beside a second top', { values: 'S400 D80 S120' }, '/'],
    ['an unreadable number', { values: 'S?? D95 S120 D80' }, '/'],
    ['the lists in two directions', { values: 'S150 D80', extra: 'D95 S120' }, '/'],
    ['a top too many in one list and a bottom too many in the other', { values: 'S150 D95 D51', extra: 'S101 D52 S102' }, '/'],
    ['a pair, and units missing around it', { extra: 'S150_ D95 S120 D80_' }, '/'],
  ])('%s', (_name, report, day) => expectDay([report], day));

  describe('a list with no readable start', () => {
    const unreadable = { values: 'D51 D80 S101 S120 D51 S120', extra: 'D80 S101' };
    it('refuses the pair in the other list', () => expectDay([unreadable], '/'));
    it('leaves the day to a known pair of another report', () => expectDay([unreadable, { values: 'S130 D85' }], '130/85'));
    it('a number left over after a readable start does not', async () => {
      await expectDay([{ values: 'S150 D95 S140', extra: 'S120 D80' }], '150/95');
      await expectDay([{ values: 'S150 D95 S140', extra: 'S120 D80', choices: cleared('v0', 'v1') }], '120/80');
    });
    it('nor does a number by itself in its list', () => expectDay([{ values: 'S140', extra: 'S120_ D80_' }], '120/80'));
  });

  it('two lists crossed in the same order give a wrong pair: a limit', () => expectDay([{ values: 'S150 D80', extra: 'S120 D95' }], '150/80'));

  it('an additional number keeps its ref: its tick and edit still hold', async () => {
    await expectDay([{ values: 'S152 D94', extra: 'S138 D86', choices: cleared('v0', 'v1') }], '138/86');
    await expectDay([{ values: 'S152 D94', extra: 'S138 D86', choices: { ...cleared('v0', 'v1'), edits: { a0: 136 } } }], '136/86');
  });
});

describe('US-12 AC11: the parser keeps each number in its place', () => {
  const read = (report: Report) => extracted(report).values.map((v) => `${v.metric === 'systolic_bp' ? 'S' : 'D'}${v.displayValue}`).join(' ');
  it('drops a repeated blood pressure only as a whole', () => {
    expect(read({ values: 'S120 D80 S130 D80 S120 D76' })).toBe('S120 D80 S130 D80 S120 D76');
    expect(read({ values: 'S120 D80 S130 D85 S120 D80' })).toBe('S120 D80 S130 D85');
    return expectDay([{ values: 'S120 D80 S130 D80 S120 D76', choices: cleared('v0', 'v1', 'v2', 'v3') }], '120/76');
  });
  it('keeps a repeated number that has no known other half, so the numbers after it do not move up', () => {
    expect(read({ values: 'S120 S120 D80 S130 D76 D85' })).toBe('S120 S120 D80 S130 D76 D85');
    return expectDay([{ values: 'S120 S120 D80 S130 D76 D85' }], '/');
  });
  it('does so in the additional list too', () => {
    expect(extracted({ values: 'S150 D95', extra: 'S120 D80 S130 D80 S120 D76' }).additionalValues.map((v) => v.value)).toEqual([120, 80, 130, 80, 120, 76]);
    expect(extracted({ values: 'S150 D95', extra: 'S120 D80 S120 D80' }).additionalValues.map((v) => v.value)).toEqual([120, 80]);
  });
  it('keeps a number named in words among the values', () => {
    expect(read({ values: 'S150 D95 "S120 "D80' })).toBe('S150 D95 S120 D80');
    return expectDay([{ values: 'S150 "D95 "S120 D80' }], '150/95');
  });
});

describe('US-12 AC11: an answer stored before this rule', () => {
  const stored = (report: Report) => {
    const { values, additionalValues, ...rest } = extracted(report);
    return JSON.parse(JSON.stringify({ ...rest, values, additionalValues })) as ReturnType<typeof extracted>;
  };
  it('is saved by the new rule, with no lab rows', async () => {
    const file = await saved(opened([{ values: 'S152 D94', extra: 'S138 D86' }], 'phone', stored));
    expect([pressureOn(file), file.labValues]).toEqual(['152/94', []]);
  });
  it('keeps the choices made on it', async () => {
    const file = await saved(opened([{ values: 'S152 D94', extra: 'S138 D86', choices: { ...cleared('v0', 'v1'), edits: { a1: 88 } } }], 'phone', stored));
    expect([pressureOn(file), file.labValues]).toEqual(['138/88', []]);
  });
  it('that lost a repeated number is paired as it now stands: a limit', async () => {
    const lost = () => stored({ values: 'S120 D80 S130 D76' });
    expect(pressureOn(await saved(opened([{}], 'phone', lost)))).toBe('120/80');
    expect(pressureOn(await saved(opened([{ choices: cleared('v0', 'v1') }], 'phone', lost)))).toBe('130/76');
  });
});

describe('US-13 AC26: another test in the additional list is drawn as before', () => {
  it('a second ApoB out of range shows no line of its own in the view the iPhone draws', () => {
    const answer = { classification: 'lab_report', reportDate: DAY, document: null, values: [{ metric: 'apob', value: 1, unit: 'g/L', confidence: 'high' }], additionalValues: [{ name: 'Apolipoprotein B', value: 5, unit: 'g/L' }] };
    const s = opened([{}], 'phone', () => toUnifiedResult(parseUnifiedResult(answer), 'full'));
    const row = allRows(uploadView(s, holding('/'), NOW, uploadReview(s, holding('/'), NOW), false)).find((r) => r.ref === 'a0');
    expect(row).toMatchObject({ reasons: ['outOfRange'], error: null });
  });
});
