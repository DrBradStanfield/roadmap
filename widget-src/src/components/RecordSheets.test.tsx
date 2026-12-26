// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { screeningForm } from '@roadmap/health-core/input-form';
import { screeningHistory } from '@roadmap/health-core/screening-history';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import { recordMedicineRows, recordMedicineWrite, type MedicineAnswer } from '@roadmap/health-core/record-medicine-rows';
import { render } from '@testing-library/react';
import fixture from '../../../packages/health-core/src/__fixtures__/medicine-sheet-cases.json';
import saves from '../../../packages/health-core/src/__fixtures__/medicine-sheet-save-cases.json';
import { sheetStart, sheetPickMedicine, medicineSheet, type SheetAnswers } from '@roadmap/health-core/record-medicine-sheet';

import { medicineDecision, Screenings, sheetTransition, type Sheet } from './RecordSheets';

const opener = document.createElement('button');
const closed: Sheet = { kind: 'closed' };
const row = recordMedicineRows([{ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20 }])[0];
const open = { kind: 'medicine', row, opener } as const;
const medicine = sheetTransition(closed, open);
const question = { kind: 'question', id: 'waist', opener } as const;
const screening = { kind: 'screening', id: 'lung', opener } as const;

const prostate = { kind: 'screening', id: 'prostate', opener } as const;
const released = { ...prostate, kind: 'released' } as const;
it.each([
  ['page opens', prostate, 'open', released],
  ['page dropped by chat reveal', released, 'drop', closed],
  ['page dropped by erase or log-off', released, 'drop', closed],
  ['record cleared', released, 'closed', closed],
  ['page closed by Back', released, 'close', prostate],
] as const)('US-77 AC48 %s', (_, from, kind, to) => {
  expect(sheetTransition(from, { kind })).toEqual(to);
});

it.each([
  [closed, question, question],
  [closed, screening, screening],
  [closed, open, { kind: 'medicine', status: 'taking', drug: 'atorvastatin', dose: { kind: 'listed', mg: 20 } }],
  [medicine, { kind: 'status', status: 'notTaking' }, { status: 'notTaking' }],
  [medicine, { kind: 'drug', drug: 'rosuvastatin' }, { drug: 'rosuvastatin', dose: { kind: 'listed', mg: 20 } }],
  [medicine, { kind: 'drug', drug: 'pitavastatin' }, { drug: 'pitavastatin', dose: null }],
  [medicine, { kind: 'dose', dose: { kind: 'typed', text: '12' } }, { dose: { kind: 'typed', text: '12' } }],
  [question, { kind: 'dose', dose: { kind: 'notSure' } }, question],
  [screening, closed, closed],
  [medicine, closed, closed],
  [question, closed, closed],
] as const)('US-79 AC29 sheet transition %#', (from, action, expected) => {
  expect(sheetTransition(from, action)).toMatchObject(expected);
});

it('US-79 AC29 shows only the first plan line on a screening row', () => {
  type Props = Parameters<typeof Screenings>[0];
  const screen = { myData: { screeningHistory: {}, screenings: [{ id: 'cancer', groups: [{ id: 'lung', title: 'Lung', fields: [] }] }] } } as unknown as Props['screen'];
  const suggestions = [{ id: 'first', title: 'First' }, { id: 'second', title: 'Second' }];
  const plan = { layout: { screenings: [{ group: 'lung', suggestions }] } } as unknown as Props['plan'];
  const view = render(<Screenings screen={screen} plan={plan} send={() => {}}/>);
  expect(view.getByRole('button').textContent).toBe('LungFirstAdd');
  view.unmount();
});

it.each([
  [80, 'normal', 'FIT test (annual) · Oct 2025 · Normal'],
  [55, undefined, 'FIT test (annual) · Oct 2025'],
  [55, 'normal', 'FIT test (annual) · Oct 2025 · Normal'],
] as const)('US-79 AC34 shows the FIT method and month at age %i with result %s', (age, result, expected) => {
  const file = createEmptyFile({ deviceId: 'web', now: '2026-01-01T00:00:00Z' });
  Object.assign(file.screenings, { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-10-15', colorectalResult: result });
  const screenings = screeningForm(age, 'female', file.screenings);
  const screeningHistoryById = { colorectal: screeningHistory(file, 'colorectal') };
  type Props = Parameters<typeof Screenings>[0];
  const screen = { myData: { screenings, screeningHistory: screeningHistoryById } } as unknown as Props['screen'];
  const view = render(<Screenings screen={screen} plan={{} as Props['plan']} send={() => {}}/>);
  const button = view.getByRole('button', { name: /Colorectal/i });
  const summary = button.querySelector('.mh-record-summary')?.textContent;
  view.unmount();
  expect(summary).toBe(expected);
});

it.each(saves.cases)('US-79 AC29a the sheet and Save: $name', ({ key, record, held, kind, answer }) => {
  const row = { ...recordMedicineRows([]).find(r => r.key === key)!, ...record as Pick<typeof open.row, 'status' | 'drug' | 'dose'> };
  expect(medicineDecision({ ...open, row, ...held as SheetAnswers }).write)
    .toEqual(kind === 'close' ? 'unchanged' : answer ? recordMedicineWrite(answer as MedicineAnswer) : null);
});

it('US-79 AC35 uses the shared layout and Save decision throughout the medicine table', () => {
  const rows = recordMedicineRows([{ medicationKey: 'metformin', drugName: 'xr_1000', doseValue: null }]);
  const rowOf = (key: string) => rows.find(r => r.key === key)!;
  // An answer left as the sheet opened with it is not written (AC29a).
  function check(state: Sheet, answers: SheetAnswers, asOpened = false) {
    if (state.kind !== 'medicine') throw Error('Expected an open medicine sheet');
    expect(state).toMatchObject(answers);
    const sheet = medicineSheet(state.row, answers);
    const write = sheet.answer && asOpened ? 'unchanged' : sheet.answer && sheet.answer !== 'unchanged' ? recordMedicineWrite(sheet.answer) : sheet.answer;
    expect(medicineDecision(state)).toEqual({ ...sheet, write });
  }
  for (const { key, held } of fixture.cases) {
    check({ ...open, row: rowOf(key), ...held as SheetAnswers }, held as SheetAnswers, held.status === 'taking' && held.drug === 'xr_1000');
  }
  for (const { key, record } of fixture.openings) {
    const row = { ...rowOf(key), ...record as Pick<typeof open.row, 'status' | 'drug' | 'dose'> };
    check(sheetTransition(closed, { ...open, row }), sheetStart(row), row.status !== null);
  }
  for (const { key, held, drug } of fixture.medicineChanges) {
    const row = rowOf(key);
    check(sheetTransition({ ...open, row, ...held as SheetAnswers }, { kind: 'drug', drug }),
      sheetPickMedicine(row, held as SheetAnswers, drug));
  }
  for (const entry of fixture.heldDoses) {
    const { key, drug, dose, doseUnit } = entry;
    const row = { ...rowOf(key), status: 'taking' as const, drug, dose, doseUnit };
    let state = sheetTransition(closed, { ...open, row });
    let answers = sheetStart(row);
    check(state, answers, true);
    if (entry.change) {
      state = sheetTransition(state, { kind: 'drug', drug: entry.change });
      answers = sheetPickMedicine(row, answers, entry.change);
      check(state, answers);
    }
    if (entry.listed) {
      const listed = { kind: 'listed' as const, mg: entry.listed };
      check(sheetTransition(state, { kind: 'dose', dose: listed }), { ...answers, dose: listed });
    }
  }
});
