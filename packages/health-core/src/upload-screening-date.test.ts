/** US-13 AC6a: the write itself reads the letter's date with the page's own day check, whoever calls it. Synthetic values only. */
import { afterEach, expect, it } from 'vitest';
import { EMPTY } from './import-review.test-helpers';
import { screeningFieldName } from './file-inputs';
import { screeningDate } from './screening-inputs';
import { AGREED_NOT_HAVING, chainKeys, ruleOf, type ScreeningId } from './screening-rules';
import { setScreening } from './state-edits';
import { fitReview, screeningBox, writeScreeningDates } from './upload-screening';

const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

const LETTERS: Array<[ScreeningId, string, string, string]> = [['colorectal', 'colonoscopy', 'colonoscopy_10yr', 'abnormal'], ['breast', 'mammogram', 'annual', 'abnormal'],
  ['cervical', 'other', 'hpv_every_5yr', 'abnormal'], ['lung', 'ct', 'annual_ldct', 'abnormal'], ['dexa', 'dexa', 'dexa_scan', 'osteoporosis']];

/** Each letter over each stored test that takes a letter: what the write and the box do with `date` at `now`. */
function expectTaken(date: string, now: string, taken: boolean) {
  for (const [type, scan, method, finding] of LETTERS) {
    const rule = ruleOf(type), key = rule.dateKey!, [result, status] = chainKeys(rule);
    const stored: Array<Record<string, string>> = [{}, { [result]: finding }, { [key]: '2027-03', [result]: finding }, { [key]: '2026-13', [result]: 'normal' },
      { [key]: '2025-01', [result]: 'normal' }, { [key]: '2025-01-15', [result]: finding, [status]: AGREED_NOT_HAVING }];
    for (const answers of stored) {
      const record = Object.entries({ [rule.choice.key]: method, ...answers }).reduce((f, [k, v], i) => setScreening(f, k, v, `2026-10-01T00:00:0${i}.000Z`), EMPTY);
      const name = `${type} ${date} at ${now} over ${JSON.stringify(answers)}`, out = writeScreeningDates(record, [{ key, date, ticked: true, scan, result: 'normal' }], now);
      expect(out.written, name).toBe(taken ? 1 : 0);
      if (taken) expect((out.file.screenings as unknown as Record<string, unknown>)[screeningFieldName(key)], name).toBe(date);
      else expect(out.file, name).toBe(record);
      const box = screeningBox({ screeningType: type, scanType: scan }, { title: 'Synthetic scan', day: date, month: null }, undefined, true, { age: 62, sex: 'female' }, record, now, 'normal');
      expect(box && 'date' in box ? box.date : box, name).toBe(taken ? date : null);
    }
  }
  // A FIT in a lab report (US-13 AC30): the page offers a real past day only, and the write checks the day again. A finding writes its answers under one stamp, or none.
  const fit = (day: string) => fitReview([{ name: 'FIT', result: 'Positive', day, symptoms: '', previous: false, range: '', flag: '', unit: '' }], {}, { age: 62 }, EMPTY, now)!.screening!;
  expect(fit(date).date, `FIT ${date} at ${now} on the page`).toBe(taken && date.length === 10 ? date : null);
  for (const result of ['abnormal', 'normal']) for (const stored of ['', '2025-01']) {
    const record = stored ? setScreening(EMPTY, 'colorectal_last_date', stored, '2026-10-01T00:00:00.000Z') : EMPTY, name = `FIT ${result} ${date} at ${now} over ${stored}`;
    const out = writeScreeningDates(record, [{ ...fit('2025-06-01'), date, result }], now), saved = out.file.screenings;
    expect(out.written, name).toBe(taken ? 1 : 0);
    if (!taken) { expect(out.file, name).toBe(record); continue; }
    expect([saved.colorectalMethod, saved.colorectalLastDate, saved.colorectalResult], name).toEqual(['fit_annual', date, result]);
    const stamps = (['colorectalMethod', 'colorectalLastDate', 'colorectalResult'] as const).map((k) => saved.fieldStamps![k]);
    if (result === 'abnormal') expect(stamps, name).toEqual([stamps[0], stamps[0], { ...stamps[0], updatedAt: now }]);
  }
  if (taken) expect(screeningDate(date, new Date(now))).toBe(date);
}

it.each([
  ['an impossible day', '2026-02-31', false], ['an impossible month', '2026-13', false], ['a future month', '2026-12', false], ['a day in a future month', '2026-12-01', false],
  ['a later day this month', '2026-11-16', false], ['today', '2026-11-15', true], ['yesterday', '2026-11-14', true], ['this month', '2026-11', true], ['an earlier month', '2026-06', true],
])('US-13 AC6a: %s, %s, is written: %s, for all five screenings', (_, date, taken) => {
  process.env.TZ = 'UTC';
  expectTaken(date, '2026-11-15T12:00:00.000Z', taken);
});

it.each([['Pacific/Auckland', '11'], ['UTC', '00'], ['America/Los_Angeles', '08']])('US-13 AC6a: in %s a letter\'s day or month is taken from midnight there', (tz, hour) => {
  process.env.TZ = tz;
  for (const [first, dates] of [['2026-11-16', ['2026-11-16']], ['2026-12-01', ['2026-12-01', '2026-12']]] as const) {
    // Auckland's midnight falls on the UTC day before.
    const midnight = Date.parse(`${first}T${hour}:00:00.000Z`) - (hour === '11' ? 24 * 3_600_000 : 0);
    for (const date of dates) for (const [ms, taken] of [[-1, false], [0, true]] as const) expectTaken(date, new Date(midnight + ms).toISOString(), taken);
  }
});
