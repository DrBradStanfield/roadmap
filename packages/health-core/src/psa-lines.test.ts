import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computePlan } from './plan';
import { getPlan } from './mcp-read-tools';
import { computeReminderSchedule, followupKinds } from './reminder-schedule';
import { createEmptyFile, createMeasurement } from './roadmap-file';
import { screeningForm } from './input-form';
import { buildRecordScreen } from './record-screen';
import { buildVisitReport, visitExtras } from './visit-report';
import { readPrintedLimit, uploadLimitUngraded } from './lab-limits';
import { datedPsa, psaBand } from './psa-band';
import { withPsaMeasurement } from './mappings';
import { rowText } from './record-derived-rows';
import { buildChatContextJson, chatContextOf } from './chat-context';

const now = new Date('2026-10-01T12:00:00Z');
function check(age: number | undefined, value: number, raised: boolean, year = 2026) {
  const file = createEmptyFile({ deviceId: 'psa_lines', now: now.toISOString() });
  const profile = { sex: 'male' as const, birthYear: age ? 2026 - age : undefined, heightCm: 175, birthMonth: 1 };
  Object.assign(file.profile, profile);
  file.screenings.prostateDiscussion = 'will_screen';
  const recordedAt = year + '-04-01T00:00:00Z';
  const row = createMeasurement({ id: 'p', metricType: 'psa', value, recordedAt, createdAt: recordedAt });
  file.measurements = [row];
  const screen = buildRecordScreen(file, now.toISOString(), {}, { documentShelf: () => [], idOf: () => '' });
  const report = buildVisitReport(screen, visitExtras(file, now));
  const rows = report.sections.flatMap(s => s.table?.groups.flatMap(g => g.rows) ?? []);
  expect(rows.filter(r => r.label === screen.myData.psa.label).map(r => r.value)).toEqual([value.toFixed(1) + ' ng/mL']);
  expect(JSON.stringify(report.sections)).not.toMatch(/Elevated PSA|Repeat PSA test/);
  const cards = computePlan(file, now).results.suggestions.filter(s => s.id.startsWith('screening-prostate'));
  const eligible = !!age && age < 80;
  expect(cards.length > 0).toBe(eligible);
  const id = 'screening-prostate-elevated';
  expect(cards.some(s => s.id === id)).toBe(raised);
  expect(JSON.stringify(getPlan(file, now.toISOString())).includes(id)).toBe(raised);
  const payload = chatContextOf(profile, 'si', [], [], [row]);
  expect(buildChatContextJson(payload, undefined, { now })!.includes(id)).toBe(raised);
  const email = computeReminderSchedule(file, now).filter(i => i.category === 'screening_prostate');
  expect(email.map(i => [i.label, i.dueAt])).toEqual(eligible ? [['PSA test', raised ? year + '-07-01' : (year + 1) + '-04-01']] : []);
  expect(!!followupKinds(file, now).screening_prostate).toBe(raised);
}

describe('US-06 AC41 full plan, connector, chat and email', () => {
  for (const age of [69, 70, 79, 80, undefined]) {
    it.each([2.9, 3, 6.4, 6.5])('age ' + age + ', %s', value =>
      check(age, value, !!age && age < 80 && value >= (age < 70 ? 3 : 6.5)));
  }
  it('uses the birth month and never grades a test before birth or without a birth year', () => {
    const row = { value: 4, recordedAt: '2026-04-30' };
    expect(datedPsa(row, {})).toBeUndefined();
    expect(datedPsa(row, { birthYear: 2027 })).toBeUndefined();
    expect(datedPsa(row, { birthYear: 1956, birthMonth: 5 })?.kind).toBe('raised');
    expect(datedPsa(row, { birthYear: 1956, birthMonth: 4 })?.kind).toBe('interval');
    expect(datedPsa(row, { birthYear: 1956 })?.kind).toBe('interval');
  });
  it.each([
    [2.5, '<', 'below-interval', 'below-interval'], [2.5, '<=', 'interval', 'interval'],
    [3, '>=', 'raised', 'undecided'], [4, '<', 'undecided', 'interval'],
    [4, '>', 'raised', 'undecided'], [6.5, '>=', 'raised', 'raised'],
  ] as const)('grades %i with %s', (value, comparator, earlier, later) => {
    expect([69, 70].map(age => psaBand({ value, comparator }, age).kind)).toEqual([earlier, later]);
  });
  it('keeps the grade at 69 when read at 71', () => check(71, 3, true, 2024));
  it('prints each side of both lines in the record', () => {
    expect([2.96, 3.96, 6.46].map(value => rowText('psa', { value }, 'si'))).toEqual(['2.96', '4.0', '6.46']);
  });
  it.each([69, 70])('a typed <4 after a raised PSA at %i', age => {
    const { comparator, rest } = readPrintedLimit('<4')!;
    const payload = chatContextOf({ birthYear: 2026 - age, sex: 'male' }, 'si', [], [], [
      { metricType: 'psa', recordedAt: '2026-02-01', value: 7 },
      { metricType: 'psa', recordedAt: '2026-04-01', value: Number(rest), comparator },
    ]);
    const file = createEmptyFile({ deviceId: 'limit', now: now.toISOString() });
    Object.assign(file.profile, { birthYear: 2026 - age, sex: 'male', heightCm: 175 });
    file.measurements = [createMeasurement({ id: 'p', metricType: 'psa', value: Number(rest), comparator,
      recordedAt: '2026-04-01', createdAt: now.toISOString() })];
    expect(computePlan(file, now).inputs.limits?.psa?.graded).toBe(age === 70);
    expect(!!payload.measurementHistory!.psa.at(-1)!.raisedBefore).toBe(age === 69);
  });
  it('uses each test day across a birthday, including legacy answers and a later vague result', () => {
    const file = createEmptyFile({ deviceId: 'birthday', now: now.toISOString() });
    Object.assign(file.profile, { birthYear: 1956, birthMonth: 4, sex: 'male', heightCm: 175 });
    Object.assign(file.screenings, { prostateDiscussion: 'elected_not_to', prostatePsaValue: 3, prostateLastDate: '2026-03' });
    const due = () => computeReminderSchedule(file, now).filter(i => i.category === 'screening_prostate').map(i => i.dueAt);
    expect(due()).toEqual(['2026-06-01']);
    file.measurements = [createMeasurement({ id: 'p', metricType: 'psa', value: 7, comparator: '<',
      recordedAt: '2026-04-01', createdAt: now.toISOString() })];
    expect(due()).toEqual(['2026-07-01']);
    expect(computePlan(file, now).results.suggestions.find(s => s.id === 'screening-prostate-repeat')?.description)
      .toContain('An earlier PSA was raised, and your latest result does not show it has come down');
    file.measurements = [createMeasurement({ id: 'q', metricType: 'psa', value: 4, comparator: '<',
      recordedAt: '2026-05-01', createdAt: now.toISOString() })];
    expect(due()).toEqual([]);
  });
  it('says an uploaded limit is ungraded only when some age could not grade it', () => {
    expect([['<', 0.01], ['>', 100], ['<', 4]].map(([comparator, valueSI]) =>
      uploadLimitUngraded({ field: 'psa', comparator: comparator as '<', valueSI: valueSI as number }))).toEqual([false, false, true]);
  });
  it('reads the line for the later test when that test has a date and no value', () => {
    const later = withPsaMeasurement({ prostateLastDate: '2026-05' }, { value: 4.5, recordedAt: '2026-03-10' }, { birthYear: 1956, birthMonth: 4 }, now);
    expect(later.prostatePsaBand).toEqual({ kind: 'undecided', line: 6.5, raisedBefore: true });
  });
  it('treats an impossible birth month as unknown, as the plan does', () => {
    expect(datedPsa({ value: 4, recordedAt: '2026-04-01' }, { birthYear: 1956, birthMonth: 13 })?.kind).toBe('interval');
  });
  it('keeps only the field and stop note at 80', () => {
    const group = screeningForm(80, 'male', {})[0].groups.find(g => g.id === 'prostate')!;
    expect(group.fields.map(f => f.kind)).toEqual(['measurement']);
    expect(JSON.stringify(group)).toContain('Routine PSA screening stops at 80');
  });
});

describe('US-06 AC41', () => {
  it.each([70, 79, 80, 85])('keeps the approved question sheet with a saved PSA at %i', age => {
    const at = now.toISOString();
    const file = createEmptyFile({ deviceId: 'sheet', now: at });
    Object.assign(file.profile, { heightCm: 175, sex: 'male', birthYear: 2026 - age });
    file.screenings.prostateDiscussion = 'will_screen';
    file.measurements = [createMeasurement({ id: 'p', metricType: 'psa', value: 3, recordedAt: at, createdAt: at })];
    const data = buildRecordScreen(file, at, {}, { documentShelf: () => [], idOf: () => '' }).myData;
    const prostate = (sections: typeof data.screenings) => sections.flatMap(s => s.groups).find(g => g.id === 'prostate');
    const group = prostate(data.screenings);
    expect(group?.notes).toEqual(age < 80 ? [] : ['Routine PSA screening stops at 80, as the American Cancer Society advises, and the plan no longer follows up a raised PSA. If your last PSA was raised, Dr Brad suggests following it up with your doctor.']);
    expect(group?.fields.map(f => f.kind)).toEqual(['choice', 'measurement']);
    expect(group?.fields[1]).toMatchObject({ metric: 'psa', hint: undefined });
    expect(data.planRows.listsPsa).toBe(false);
  });

  it.each([8, 3.4])('grades an undated answer at the supplied instant (%s)', value => {
    const file = createEmptyFile({ deviceId: 'legacy', now: now.toISOString() });
    Object.assign(file.profile, { heightCm: 175, sex: 'male', birthYear: 1966 });
    file.screenings.prostatePsaValue = value;
    const elevated = (at: Date) => computePlan(file, at).results.suggestions.some(s => s.id === 'screening-prostate-elevated');
    expect(elevated(now)).toBe(true);
    expect(elevated(new Date('2036-10-01T00:00:00Z'))).toBe(value >= 6.5);
    expect(withPsaMeasurement(file.screenings, undefined, {}, now).prostatePsaBand).toBeUndefined();
  });
});

it.each([69, 70, 79, 80])('US-06 AC41: an undated legacy PSA uses age %i today without dating the test', age => {
  const birth = { birthYear: 2026 - age, birthMonth: 10 };
  for (const prostateLastDate of [undefined, '']) {
    for (const prostatePsaValue of [2.9, 3, 6.4, 6.5]) {
      const result = withPsaMeasurement({ prostatePsaValue, prostateLastDate }, undefined, birth, now);
      const line = age < 70 ? 3 : 6.5;
      expect(result.prostatePsaBand).toEqual({ line, kind: prostatePsaValue >= line ? 'raised' : 'interval' });
      expect(result.prostateLastDate).toBe(prostateLastDate);
    }
  }
});

it('US-70 AC4: the chat guide quotes the approved PSA lines and repeat advice verbatim', () => {
  const read = (path: string) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
  const page = read('roadmap_text.html');
  const lines = page.match(/The American Cancer Society recommends further tests from a PSA of 3 ng\/mL under 70, and from 6\.5 ng\/mL[^<]+/);
  const repeat = page.match(/If your PSA is at or above the level for your age,[^<]+?until you turn 80\./);
  expect(lines && repeat).toBeTruthy();
  const guide = read('docs/guideline/cancer-screening.md');
  expect(guide.split('\n').filter(line => line.startsWith('**PSA.**'))).toEqual([`**PSA.** ${lines![0]} ${repeat![0]}`]);
});
