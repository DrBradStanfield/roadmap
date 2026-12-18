// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { recordMedicineRows } from '@roadmap/health-core/record-medicine-rows';
import { sheetTransition, type Sheet } from './RecordSheets';

const opener = document.createElement('button');
const closed: Sheet = { kind: 'closed' };
const row = recordMedicineRows([{ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20 }])[0];
const open = { kind: 'medicine', row, opener } as const;
const medicine = sheetTransition(closed, open);
const question = { kind: 'question', id: 'waist', opener } as const;
const screening = { kind: 'screening', id: 'lung', opener } as const;

it.each([
  [closed, question, question],
  [closed, screening, screening],
  [closed, open, { kind: 'medicine', status: 'taking', drug: 'atorvastatin', dose: { kind: 'listed', mg: 20 } }],
  [medicine, { kind: 'status', status: 'notTaking' }, { status: 'notTaking' }],
  [medicine, { kind: 'drug', drug: 'rosuvastatin' }, { drug: 'rosuvastatin', dose: { kind: 'listed', mg: 20 } }],
  [medicine, { kind: 'drug', drug: 'pitavastatin' }, { drug: 'pitavastatin', dose: { kind: 'empty' } }],
  [medicine, { kind: 'dose', dose: { kind: 'typed', text: '12' } }, { dose: { kind: 'typed', text: '12' } }],
  [question, { kind: 'dose', dose: { kind: 'unknown' } }, question],
  [screening, closed, closed],
  [medicine, closed, closed],
  [question, closed, closed],
] as const)('sheet transition %#', (from, action, expected) => {
  expect(sheetTransition(from, action)).toMatchObject(expected);
});
