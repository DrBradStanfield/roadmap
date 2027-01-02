import { expect, it } from 'vitest';
import { buildVisitReport, visitExtras } from '../src/visit-report';
import { buildRecordScreen } from '../src/record-screen';
import { empty, now, read, sample } from '../src/medication-provider.fixtures';
import { full, name, typed } from '../src/visit-report.fixtures';
import { QUESTION_CARDS } from '../src/library/question-cards';
import { topicSections } from '../src/plan-sections';
import { recordScreeningTest } from '../src/screening-history';
import { screeningRowSummary } from '../src/screening-row';
import { createMeasurement } from '../src/roadmap-file';
import { moveBloodMeasurements } from '../src/blood-tests';

function report(file = full()) {
  const screen = buildRecordScreen(file, now, {}, {
    documentShelf: () => [], idOf: s => s.kind === 'lab' ? 'lab:' + s.seriesKey : s.kind,
  });
  const model = buildVisitReport(screen, { ...visitExtras(file, new Date(now)), day: '2026-12-14' });
  const tables = model.sections.flatMap(s => s.table ? [s.table] : []);
  const rows = tables.flatMap(t => t.groups.flatMap(g => g.rows));
  return { screen, model, tables, rows, record: JSON.stringify(model.sections) };
}

it('groups each reading once, puts PSA with blood tests and orders numbered labs naturally', () => {
  const file = full(12);
  file.measurements.push(createMeasurement({ id: 'p', metricType: 'psa', value: 1, recordedAt: '2026-12-11', createdAt: now }));
  Object.assign(file, moveBloodMeasurements(file.measurements, file.labValues));
  const { screen: { myData: data }, tables, rows } = report(file);
  expect(tables).toHaveLength(2);
  expect(data.psa.latest).toBeTruthy();
  expect(tables[1].groups[0].rows.map(r => r.label)).toContain(data.psa.label);
  expect(tables[1].groups[0].rows.slice(-12).map(r => r.label)).toEqual(Array.from({ length: 12 }, (_, i) => 'Test Sample ' + i));
  for (const r of [...data.vitals, ...data.bloodTests, ...data.labTests, data.psa]) {
    if (!r.latest) continue;
    expect(rows.filter(row => row.label === r.label)).toEqual([expect.objectContaining({
      value: [r.latest.value, r.unit, r.target].filter(Boolean).join(' '), previous: r.previous && [r.previous, r.unit].filter(Boolean).join(' '),
      day: '11 Dec 2026',
    })]);
  }
  for (const table of tables) {
    expect(table.groups.map(g => g.heading)).not.toContain(table.columns[0]);
  }
  expect(tables[1].groups[0].heading).toBe('');
  const groups = tables[0].groups;
  expect(groups[0].rows.map(r => r.label)).toContain('Weight');
  expect(groups.slice(0, -1).every(g => g.heading)).toBe(true);
  expect(groups.at(-1)?.heading).toBe('');
  expect(groups.at(-1)?.rows.map(r => r.label)).toContain('BMI');
});

it('keeps derived measures and a single eGFR with its source', () => {
  const file = full();
  expect(report(file).rows.map(r => r.label)).toEqual(expect.arrayContaining(['BMI', 'eGFR · Calculated']));
  file.labValues.push({ ...file.labValues.at(-1)!, id: 'e', metricName: 'egfr', value: 80, unit: 'mL/min/1.73m²',
    comparator: undefined, recordedAt: '2026-12-12' });
  expect(report(file).rows.filter(r => r.label.includes('eGFR'))).toMatchObject([{ label: 'eGFR · Lab result', value: '80 mL/min/1.73m²' }]);
});

it('keeps previous units and only plots three or more points', () => {
  const file = full();
  file.labValues.push({ ...file.labValues.at(-1)!, id: 'before', recordedAt: '2026-12-01', unit: 'mg/L' });
  const { rows, tables } = report(file);
  expect(rows.find(r => r.label === 'Test Sample 0')?.previous).toBe('< 10 mg/L');
  expect(tables.every(t => t.previous && !t.trend)).toBe(true);
  file.measurements.push(createMeasurement({ id: 'w', metricType: 'weight', value: 79, recordedAt: '2026-12-09', createdAt: now }));
  expect(report(file).rows.find(r => r.label === 'Weight')?.trend).toEqual([79, 80, 81]);
  const single = empty();
  single.measurements.push(file.measurements.at(-1)!);
  expect(report(single).tables[0]).toMatchObject({ previous: false, trend: false });
  expect(report(single).tables[0].columns).toEqual(['Measurements', 'Latest', 'Date']);
});

it.each<['systolic_bp' | 'diastolic_bp' | null, number[] | null]>([[null, [118, 125, 120]], ['systolic_bp', null], ['diastolic_bp', null]])(
  'draws no blood pressure trend when a limit (%s) leaves two exact days (US-62 AC45)', (limit, trend) => {
    const file = empty();
    file.measurements = [['2026-12-01', 118, 76], ['2026-12-05', 125, 78], ['2026-12-10', 120, 80]].flatMap(([day, systolic, diastolic], n) =>
      ([['systolic_bp', systolic], ['diastolic_bp', diastolic]] as [string, number][]).map(([metricType, value]) => ({
        ...createMeasurement({ id: `${metricType}-${n}`, metricType, value, recordedAt: String(day), createdAt: now }),
        ...(n === 1 && metricType === limit && { comparator: '<' as const }),
      })));
    expect(report(file).rows.find(r => r.label === 'Blood pressure')).toMatchObject({ value: '120/80 mmHg', trend });
  });

it('keeps taking, provider status and active supplements only', () => {
  const file = full();
  const { model } = report(file);
  expect(model.sections.slice(0, 3).map(s => s.heading)).toEqual(['Medicines', 'From Health Records', 'Supplements']);
  expect(model.sections[0].blocks?.[0].lines).toContainEqual({ label: 'Statin', parts: ['Taking', 'Atorvastatin 10 mg'] });
  expect(model.sections[1].blocks?.[0].lines[0]).toContain(name);
  expect(model.sections[2].blocks?.[0].lines).toEqual([typed + ' 33 mg']);
  file.supplements[0].status = 'stopped';
  expect(report(file).model.sections.some(s => s.heading === 'Supplements')).toBe(false);
});

it('keeps past and withdrawn provider medicines without placeholders', () => {
  const file = read(sample('Former', { status: 'stopped' }), sample('Removed', { id: 'other', status: 'entered-in-error' }));
  const { model, record } = report(file);
  expect(model.sections[0].blocks?.map(b => b.heading)).toEqual(['Past']);
  for (const word of ['Former', 'Removed', 'Withdrawn']) expect(record).toContain(word);
  expect(record).not.toContain('Not supplied');
  expect(record.match(/Withdrawn/g)).toHaveLength(1);
});

it('keeps the open answer, guidelines and fixed notes, with routine dates only after follow-up closes', () => {
  const file = full();
  const { screen, record } = report(file);
  expect(record).toContain('Sep 2026');
  expect(record).toMatch(/Abnormal|Positive/);
  expect(record).not.toContain('Sep 2027');
  if (!('sections' in screen.plan)) throw Error('No plan');
  const names = screen.plan.sections.flatMap(s => s.cards).filter(c => c.category === 'screening')
    .flatMap(c => c.suggestions.flatMap(s => s.guidelines ?? []));
  expect(names.length).toBeGreaterThan(0);
  for (const word of [...names, ...screen.plan.screeningViews.flatMap(v => v.paragraphs)]) expect(record).toContain(word);
  file.screenings.colorectalResult = 'normal';
  expect(report(file).record).toContain('Sep 2027');
});

it('prints a current test that outlived its form', () => {
  const file = recordScreeningTest(empty(), { screening: 'colorectal', method: 'fit_annual', date: '2024-03', result: 'normal' }, now);
  const { screen, record } = report(file);
  expect(screen.myData.screenings.flatMap(s => s.groups).some(g => g.id === 'colorectal')).toBe(false);
  expect(report(file).model.sections[0]).toMatchObject({ heading: 'Screening', blocks: [{ heading: expect.stringMatching(/colorectal/i) }] });
  const test = screen.myData.screeningHistory.colorectal[0];
  expect(record).toContain([test.methodLabel, 'Mar 2024', test.resultLabel].join(' · '));
});

// US-79 AC26 and AC34: the printed record and the My health row agree on the current test, open form or closed.
it.each([
  ['colorectal', 'male', 1951, 'fit_annual'], ['colorectal', 'male', 1950, 'fit_annual'], ['colorectal', 'male', 1948, 'fit_annual'],
  ['colorectal', 'male', 1941, 'fit_annual'], ['colorectal', 'male', 1940, 'fit_annual'], ['cervical', 'female', 1961, 'hpv_every_5yr'],
  ['cervical', 'female', 1960, 'hpv_every_5yr'], ['cervical', 'female', 1956, 'hpv_every_5yr'], ['colorectal', 'male', 1960, 'cleared'],
] as const)('prints the %s test the My health row shows for a %s born Jan %i (%s)', (screening, sex, birthYear, method) => {
  const file = recordScreeningTest(empty(), { screening, method: method === 'cleared' ? 'fit_annual' : method, date: '2024-03', result: 'abnormal' }, now);
  file.profile = { ...file.profile, sex, birthYear, birthMonth: 1 };
  if (method === 'cleared') file.screenings.colorectalMethod = undefined;
  const { screen, record } = report(file);
  const group = screen.myData.screenings.flatMap(s => s.groups).find(g => g.id === screening);
  const history = screen.myData.screeningHistory[screening];
  const shown = group ? screeningRowSummary(group, history, group.fields)?.kind === 'test' : true;
  expect(shown).toBe(method !== 'cleared');
  expect(record.split('Mar 2024').length - 1).toBe(Number(shown)); // once: an open form's answer or the closed form's test
  expect(record.includes(history[0].resultLabel!)).toBe(shown);
});

it('omits adult notes for a known minor and keeps the adults-only card and protein question', () => {
  const file = full();
  file.profile.birthYear = 2015;
  const { model, screen, record } = report(file);
  if (!('sections' in screen.plan)) throw Error('No plan');
  expect(model.reading?.questions.map(q => q.heading)).toEqual([QUESTION_CARDS[1].label]);
  expect(model.notice).toMatchObject({ title: screen.plan.sections[0].cards[0].suggestions[0].title });
  expect(model.reading?.general).toEqual([]);
  for (const v of screen.plan.screeningViews) for (const p of v.paragraphs) expect(record).not.toContain(p);
});

it('places complete question pieces before cards by topic and uses the profile and preparation dates', () => {
  const { model, screen } = report();
  if (!('sections' in screen.plan)) throw Error('No plan');
  expect(model.profile).toContain('Jan 1970 · Height 180 cm');
  expect(model.date).toBe('Date 14 Dec 2026');
  expect(model.reading?.heading).toBe('Guides');
  expect(model.reading?.questions.map(q => q.heading)).toEqual(QUESTION_CARDS.map(q => q.label));
  expect(model.reading?.questions[0].sections[0].pieces.length).toBeGreaterThan(0);
  const topics = topicSections(screen.plan.sections, { medications: [], screenings: [] });
  expect(model.reading?.general.map(s => s.heading)).toEqual(topics.sections.filter(s => s.topic !== 'screening').map(s => s.title));
  expect(model.reading).not.toHaveProperty('newPage');
});

it('uses the minor fact even without a notice card', () => {
  const file = full();
  const { screen } = report(file);
  if (!('sections' in screen.plan)) throw Error('No plan');
  expect(screen.plan.screeningViews.length).toBeGreaterThan(0);
  const model = buildVisitReport(screen, { ...visitExtras(file, new Date(now)), knownMinor: true });
  expect(model.notice).toBeUndefined();
  expect(model.sections.flatMap(s => s.notes ?? [])).toEqual([]);
});

it.each([1970, 2015])('keeps the test under Screening for birth year %i', birthYear => {
  const file = recordScreeningTest(full(), { screening: 'colorectal', method: 'fit_annual', date: '2026-09', result: 'abnormal' }, now);
  file.profile.birthYear = birthYear;
  const section = report(file).model.sections.at(-1);
  expect(section?.heading).toBe('Screening');
  expect(section?.blocks?.map(b => b.heading)).not.toContain('Cancer Screening');
  expect(section?.blocks).toContainEqual(expect.objectContaining({ kind: 'answer', heading: expect.stringMatching(/colorectal/i) }));
});

it('keeps a single screening card under Screening', () => {
  const { screen } = report();
  if (!('sections' in screen.plan)) throw Error('No plan');
  const card = screen.plan.sections.flatMap(s => s.cards).find(c => c.category === 'screening')!;
  const plan = { ...screen.plan, sections: [{ ...screen.plan.sections[0], cards: [
    { ...card, suggestions: [card.suggestions[0]] },
  ] }], screeningViews: [] };
  const myData = { ...screen.myData, screenings: [], screeningHistory: report(empty()).screen.myData.screeningHistory };
  const model = buildVisitReport({ ...screen, plan, myData }, visitExtras(full(), new Date(now)));
  expect(model.sections.at(-1)).toMatchObject({ heading: 'Screening', cards: [{ title: card.suggestions[0].title }] });
});

it('uses the same short month in provider dates', () => {
  const { record } = report(read(sample('Example', { authoredOn: '2026-09-11' })));
  expect(record).toContain('11 Sep 2026');
});

it('takes the minor fact from the profile the screen shows, before the saved one', () => {
  const file = full();
  const at = new Date(now);
  expect(visitExtras(file, at).knownMinor).toBe(false);
  expect(visitExtras(file, at, { birthYear: 2015, birthMonth: 1 }).knownMinor).toBe(true);
  expect(visitExtras(file, at, { birthYear: null, birthMonth: null }).knownMinor).toBe(false);
  const minor = full();
  Object.assign(minor.profile, { birthYear: 2015, birthMonth: 1 });
  expect(visitExtras(minor, at).knownMinor).toBe(true);
  expect(visitExtras(minor, at, { birthYear: 1970, birthMonth: 1 }).knownMinor).toBe(false);
});
