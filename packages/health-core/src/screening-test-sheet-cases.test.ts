/**
 * US-77 AC26 (one sheet rule; AC10, AC10a, AC23 on the iPhone): the screening test sheet's rules as one table, generated
 * from screening-test-sheet.ts, never written by hand. `transitions`: every event from every kind of state
 * (transitionTestEntry), with the state's shown step, busy and Save. `starts`: a new test (startTestEntry) and an edit
 * (editTestEntry). `latestAndPast`: the Latest test and Past tests split, as entry indexes. `lines`: a test's line parts,
 * month raw. `choices`: what the sheet asks for each group the form shows (testChoices). `screeningResults` and
 * `screeningResultQuestions`: the lists the engine sends the iPhone (ios/engine/entry.ts reads them).
 * A row named "difference N (...)" is one where the iPhone (RecordScreeningTestView.swift TestEntry, ScreeningRecord,
 * MyData.swift latestAndPast) answers otherwise; its `phone` holds the iPhone's answer, so neither client is picked
 * here. Synthetic answers; the method, result and form words are the form's own.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift against each changed row
 * (`git diff` the table); (3) set `tableSHA256` (and the row counts) in ScreeningTestSheetTableTests.swift to
 * `shasum -a 256` of the new table; (4) run that Swift test class.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { screeningForm, type FormGroup } from './input-form';
import { recordScreeningForms } from './record-screening-form';
import { createEmptyFile } from './roadmap-file';
import type { ScreeningHistoryEntry } from './screening-history';
import {
  canSaveTest, editTestEntry, isBusy, latestAndPast, screeningResultQuestions, screeningResults, shownStep,
  startTestEntry, testChoices, testLineParts, transitionTestEntry, type TestDraft, type TestEntry, type TestEvent,
} from './screening-test-sheet';
import type { ScreeningInputs } from './types';

const FULL: TestDraft = { method: 'fit_annual', month: '2025-09', result: 'normal' };
const NO_RESULT: TestDraft = { method: 'colonoscopy_10yr', month: '2025-09', result: '' };
const EMPTY: TestDraft = { method: '', month: '2026-11', result: '' };
const at = (step: TestEntry['step'], draft: TestDraft, message: string | null = null): TestEntry => ({ step, draft, message });

const STATES: Array<[string, TestEntry]> = [
  ['method, nothing picked', at({ kind: 'method' }, EMPTY)],
  ['method, a refusal shown', at({ kind: 'method' }, EMPTY, 'Refused.')],
  ['month, method picked', at({ kind: 'month' }, NO_RESULT)],
  ['month, no method', at({ kind: 'month' }, { method: '', month: '2025-09', result: '' })],
  ['month, no month', at({ kind: 'month' }, { method: 'fit_annual', month: '', result: '' })],
  ['result, no result', at({ kind: 'result' }, NO_RESULT)],
  ['result, a result picked', at({ kind: 'result' }, FULL)],
  ['result, a refusal shown', at({ kind: 'result' }, FULL, 'Refused.')],
  ['saving', at({ kind: 'saving' }, FULL)],
  ['removing from method', at({ kind: 'removing', from: 'method' }, EMPTY)],
  ['removing from month', at({ kind: 'removing', from: 'month' }, NO_RESULT)],
  ['removing from result', at({ kind: 'removing', from: 'result' }, FULL)],
  ['done', at({ kind: 'done' }, FULL)],
];
const EVENTS: Array<[string, TestEvent]> = [
  ['method', { kind: 'method', value: 'colonoscopy_10yr' }],
  ['month', { kind: 'month', value: '2025-10' }],
  ['monthDone', { kind: 'monthDone' }],
  ['monthAgain', { kind: 'monthAgain' }],
  ['result', { kind: 'result', value: 'abnormal' }],
  ['save', { kind: 'save' }],
  ['remove', { kind: 'remove' }],
  ['landed saved', { kind: 'landed', landing: { ok: true } }],
  ['landed refused', { kind: 'landed', landing: { ok: false, message: 'No.' } }],
  ['removed saved', { kind: 'removed', landing: { ok: true } }],
  ['removed refused', { kind: 'removed', landing: { ok: false, message: 'No.' } }],
];

// What the rule does today at its edges, kept as named rows so a change to any of them is seen on both clients.
const KEPT: Array<[string, TestEntry, TestEvent]> = [
  ['kept: at the result, an empty month leaves Save open', at({ kind: 'result' }, FULL), { kind: 'month', value: '' }],
  ['kept: an empty method still moves to the month', at({ kind: 'method' }, EMPTY), { kind: 'method', value: '' }],
  ['kept: monthDone carries a refusal\'s words onto the result step', at({ kind: 'month' }, NO_RESULT, 'Refused.'), { kind: 'monthDone' }],
];

type Start = { name: string; start?: { methods: string[]; month: string }; edit?: { method: string; date: string; result: string | null } };
const STARTS: Start[] = [
  { name: 'a new test, several methods, starts at the method', start: { methods: ['fit_annual', 'colonoscopy_10yr', 'other'], month: '2026-11' } },
  { name: 'a new test, one method, starts at the month with it taken', start: { methods: ['annual_ldct'], month: '2026-11' } },
  { name: 'a new test, no method offered, starts at the method', start: { methods: [], month: '2026-11' } },
  { name: 'a new test, no month offered', start: { methods: ['fit_annual', 'colonoscopy_10yr'], month: '' } },
  { name: 'an edit with a result opens at the result, Save open', edit: { method: 'fit_annual', date: '2025-09', result: 'normal' } },
  { name: 'an edit with no result opens at the result, Save shut', edit: { method: 'hpv_every_5yr', date: '2024-01', result: null } },
];

const entry = (id: string | null, date: string, current: boolean, more: Partial<ScreeningHistoryEntry> = {}): ScreeningHistoryEntry => ({
  id, method: 'fit_annual', methodLabel: 'FIT test (annual)', date, dateLabel: date, result: 'normal', resultLabel: 'Normal',
  derived: id === null, current, ...more,
});
const SPLITS: Array<{ name: string; entries: ScreeningHistoryEntry[] }> = [
  { name: 'no tests', entries: [] },
  { name: 'one test, current', entries: [entry('r1', '2025-09', true)] },
  { name: 'the newest is current', entries: [entry('r2', '2025-09', true), entry('r1', '2023-09', false)] },
  { name: 'an older test is current', entries: [entry('r2', '2025-09', false), entry('r1', '2023-09', true), entry('r0', '2021-09', false)] },
  { name: 'none current: no latest, every test past', entries: [entry('r2', '2025-09', false), entry('r1', '2023-09', false)] },
  { name: 'the derived entry is current', entries: [entry(null, '2025-09', true), entry('r1', '2023-09', false)] },
  { name: 'two rows alike in every value, the second current', entries: [entry('r2', '2025-09', false), entry('r3', '2025-09', true)] },
];

const LINES: Array<{ name: string; entry: ScreeningHistoryEntry; methodCount: number; dateFirst: boolean }> = [
  { name: 'Past tests: month, method, result', entry: entry('r1', '2025-09', false), methodCount: 3, dateFirst: true },
  { name: 'My health row: method, month, result', entry: entry('r1', '2025-09', true), methodCount: 3, dateFirst: false },
  { name: 'two methods still name it', entry: entry('r1', '2025-09', false, { method: 'biennial', methodLabel: 'Every 2 years' }), methodCount: 2, dateFirst: true },
  { name: 'one method leaves it out', entry: entry('r1', '2024-03', false, { method: 'annual_ldct', methodLabel: 'Annual low-dose CT' }), methodCount: 1, dateFirst: true },
  { name: 'no method asked at this age leaves it out', entry: entry('r1', '2024-12', false, { method: 'hpv_every_5yr', methodLabel: 'HPV test every 5 years (preferred)', result: 'awaiting', resultLabel: 'Awaiting results' }), methodCount: 0, dateFirst: true },
  { name: 'no result leaves it out', entry: entry('r1', '2025-09', false, { result: null, resultLabel: null }), methodCount: 3, dateFirst: false },
];

// Each group the form shows these people, plus one with a disabled option.
const PEOPLE: Array<[string, number, string, ScreeningInputs]> = [
  ['woman 55, nothing answered', 55, 'female', {}],
  ['woman 60 with tests', 60, 'female', { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-09', cervicalMethod: 'other', cervicalLastDate: '2024-01', dexaScreening: 'dexa_scan', dexaLastDate: '2024-01' }],
  ['man 65, former smoker', 65, 'male', { lungSmokingHistory: 'former_smoker', lungPackYears: 30 }],
  ['woman 70', 70, 'female', {}],
];
// The form the iPhone draws (the record build's questions), beside the full plan's above.
const born = (age: number) => ({ birthYear: 2026 - age, birthMonth: 1 });
const RECORDS: Array<[string, number, 'male' | 'female', ScreeningInputs]> = [
  ['record form, woman 66 with a cervical test', 66, 'female', { cervicalMethod: 'hpv_every_5yr', cervicalLastDate: '2024-12', cervicalResult: 'awaiting' }],
  ['record form, man 65, former smoker', 65, 'male', { lungSmokingHistory: 'former_smoker', lungPackYears: 30 }],
];
const recordGroups = ([who, age, sex, scr]: (typeof RECORDS)[number]) => {
  const file = createEmptyFile({ deviceId: 'sheet', now: '2026-12-10T00:00:00.000Z' });
  file.profile = { ...file.profile, sex, ...born(age), heightCm: 170 };
  file.screenings = { ...file.screenings, ...scr };
  return recordScreeningForms(file, new Date('2026-12-10T00:00:00.000Z')).screenings.flatMap((s) => s.groups.map((group) => ({ name: `${who}: ${group.id}`, group })));
};
const DISABLED: FormGroup = { id: 'colorectal', title: 'Colorectal', notes: [], fields: [{ kind: 'choice', key: 'colorectal_method', label: 'Screening method', value: 'kept', options: [
  { value: '', label: 'Select...' }, { value: 'fit_annual', label: 'FIT test (annual)' }, { value: 'kept', label: 'Other (recorded)', disabled: true }, { value: 'not_yet_started', label: 'Not yet started' },
] }] };
const GROUPS: Array<{ name: string; group: FormGroup }> = [
  ...PEOPLE.flatMap(([who, age, sex, scr]) => screeningForm(age, sex, scr).flatMap((s) => s.groups.map((group) => ({ name: `${who}: ${group.id}`, group })))),
  ...RECORDS.flatMap(recordGroups),
  { name: 'a disabled method is not offered', group: DISABLED },
];

const facts = (s: TestEntry) => ({ shown: shownStep(s), busy: isBusy(s), canSave: canSaveTest(s) });

function generate() {
  return {
    reference: 'packages/health-core/src/screening-test-sheet.ts: `transitions` is transitionTestEntry with the state\'s shownStep, isBusy and canSaveTest (the iPhone\'s TestEntry.transition, shown, busy, canSave); `starts` is startTestEntry and editTestEntry (TestEntry.start, editing); `latestAndPast` gives entry indexes (MyData.swift latestAndPast); `lines` is testLineParts, the month raw (ScreeningRecord.line); `choices` is testChoices (ScreeningRecord.methods, the engine\'s results, resultQuestion); `screeningResults` and `screeningResultQuestions` are what the engine sends. `phone`: on a row named "difference N", the iPhone\'s answer where it differs.',
    transitions: STATES.flatMap(([state, from]) => EVENTS.map(([event, e]) => {
      const to = transitionTestEntry(from, e);
      return { name: `${state} + ${event}`, from, event: e, to, ...facts(to) };
    })).concat(KEPT.map(([name, from, e]) => {
      const to = transitionTestEntry(from, e);
      return { name, from, event: e, to, ...facts(to) };
    })),
    starts: STARTS.map((row) => {
      const to = row.start ? startTestEntry(row.start.methods, row.start.month) : editTestEntry(row.edit!);
      return { ...row, to, ...facts(to) };
    }),
    latestAndPast: SPLITS.map(({ name, entries }) => {
      const { latest, past } = latestAndPast(entries);
      return { name, entries, latest: latest ? entries.indexOf(latest) : null, past: past.map((p) => entries.indexOf(p)) };
    }),
    lines: LINES.map((row) => ({ ...row, parts: testLineParts(row.entry, row.methodCount, row.dateFirst) })),
    choices: GROUPS.map(({ name, group }) => ({ name, group, choices: testChoices(group) })),
    screeningResults: screeningResults(),
    screeningResultQuestions: screeningResultQuestions(),
  };
}

/** JSON with every character past ASCII escaped, so the table diffs and hashes the same everywhere. */
const asciiJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

describe('the screening test sheet table (US-77 AC26)', () => {
  it('equals the committed table', async () => {
    const table = generate();
    const names = [table.transitions, table.starts, table.latestAndPast, table.lines, table.choices].flat().map((r) => r.name);
    expect(new Set(names).size, 'each row named once').toBe(names.length);
    await expect(asciiJson(table)).toMatchFileSnapshot('./__fixtures__/screening-test-sheet-cases.json');
  });

  it('names each client difference, and only those carry a phone answer', () => {
    const table = generate();
    const rows: Array<{ name: string; phone?: unknown }> = [table.transitions, table.starts, table.latestAndPast, table.lines, table.choices].flat();
    expect(rows.filter((r) => r.phone !== undefined).map((r) => r.name)).toEqual(rows.filter((r) => /^difference \d+ \(/.test(r.name)).map((r) => r.name));
  });

  // What the caller sees: the rules the table holds, stated once more by hand so a table regenerated wrong fails.
  it('holds the sheet\'s rules (US-77 AC10, AC10a)', () => {
    const row = (name: string) => generate().transitions.find((r) => r.name === name)!;
    expect(row('month, method picked + monthDone').to.step).toEqual({ kind: 'result' });
    expect(row('result, a refusal shown + monthAgain').to, 'the month opens again, the result kept (US-77 AC55)').toEqual({ step: { kind: 'month' }, draft: FULL, message: null });
    expect(row('saving + monthAgain').to.step).toEqual({ kind: 'saving' });
    expect(row('month, no method + monthDone').to.step).toEqual({ kind: 'month' });
    expect(row('result, no result + save').to.step).toEqual({ kind: 'result' });
    expect(row('result, a refusal shown + save').to).toEqual({ step: { kind: 'saving' }, draft: FULL, message: null });
    expect(row('result, a result picked + method').to).toEqual({ step: { kind: 'month' }, draft: { method: 'colonoscopy_10yr', month: '2025-09', result: '' }, message: null });
    expect(row('removing from month + removed refused').to).toEqual({ step: { kind: 'month' }, draft: NO_RESULT, message: 'No.' });
    expect(row('saving + landed refused')).toMatchObject({ to: { step: { kind: 'result' }, message: 'No.' }, busy: false, canSave: true });
    expect(row('saving + removed saved')).toMatchObject({ to: { step: { kind: 'saving' } }, shown: 'result', busy: true, canSave: false });
    expect(row('done + remove').to.step).toEqual({ kind: 'done' });
    expect(row('kept: at the result, an empty month leaves Save open')).toMatchObject({ to: { step: { kind: 'result' }, draft: { month: '' } }, canSave: true });
    expect(row('kept: an empty method still moves to the month').to.step).toEqual({ kind: 'month' });
    expect(row('kept: monthDone carries a refusal\'s words onto the result step').to).toMatchObject({ step: { kind: 'result' }, message: 'Refused.' });
    const choices = (name: string) => generate().choices.find((r) => r.name === name)!.choices;
    expect(choices('woman 70: cervical'), 'nothing stored at 70, so no method asked: no test can be added').toBeNull();
    expect(choices('record form, woman 66 with a cervical test: cervical')!.methods.map((m) => m.value), 'a stored test keeps the question (US-07 AC1g)').toEqual(['hpv_every_5yr', 'hpv_self_every_3yr', 'cotest_every_5yr', 'pap_every_3yr', 'other']);
    expect(choices('record form, man 65, former smoker: lung')!.methods.map((m) => m.value)).toEqual(['annual_ldct']);
    expect(generate().choices.find((r) => r.name === 'a disabled method is not offered')!.choices!.methods).toEqual([{ value: 'fit_annual', label: 'FIT test (annual)' }]);
  });

  // CI runs no Swift: a table changed without replaying it on the phone fails here.
  it('matches the hash the iPhone replay was checked against (ScreeningTestSheetTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/screening-test-sheet-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/ScreeningTestSheetTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check the Swift against each changed row, then update tableSHA256').toBe(hash);
  });
});
