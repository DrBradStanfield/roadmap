// US-80 AC27: a recorded medicine the Potassium Fiber Drink's warning names (an ACE inhibitor, an angiotensin receptor
// blocker, a potassium-sparing diuretic or a potassium supplement) leaves the drink's row out of the suggested list.
import { describe, expect, it } from 'vitest';
import { namesPotassiumRaisingMedicine, potassiumRaisingMedicineRecorded, POTASSIUM_RAISING_MEDICINES } from '../src/potassium-medicines';
import { drinkWarningApplies } from '../src/supplement-list';
import { buildRecordScreen } from '../src/record-screen';
import { productSupplementMenu } from '../src/us-products';
import { DRINK } from '../src/us-product-cards';
import { provider } from '../src/medication-record.fixtures';
import type { FileMedicationRecord, FileSupplement, RoadmapFile } from '../src/roadmap-file';
import { newRecord } from '../../../ios/engine/my-data';
import { NOW, edited } from '../../../ios/engine/my-data.test-helpers';

const adultFile = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'female', height: 165, birthYear: 1970, birthMonth: 1 });

const medicine = (displayName: string | null, extra: Partial<FileMedicationRecord> = {}): FileMedicationRecord =>
  ({ ...structuredClone(provider), id: `m-${displayName}`, externalId: `x-${displayName}`, fhirId: `f-${displayName}`, displayName, ...extra });
const supplement = (supplementKey: string, supplementName: string, status: FileSupplement['status'] = 'active'): FileSupplement =>
  ({ id: `s-${supplementKey}`, supplementKey, supplementName, doseValue: null, doseUnit: null, status, startedAt: NOW, updatedAt: NOW, deviceId: 'phone' } as FileSupplement);
const withRows = (medicationRecords: FileMedicationRecord[], supplements: FileSupplement[] = []): RoadmapFile =>
  ({ ...adultFile, schemaVersion: 5, medicationRecords, supplements });

describe('US-80 AC27: namesPotassiumRaisingMedicine', () => {
  it.each(Object.entries(POTASSIUM_RAISING_MEDICINES).flatMap(([group, names]) => names.map((name) => [group, name] as const)))(
    '%s: %s, in any case, with a strength', (_group, name) => {
      expect([name, name.toUpperCase(), `${name[0].toUpperCase()}${name.slice(1)} 10 mg oral tablet`].map(namesPotassiumRaisingMedicine)).toEqual([true, true, true]);
    });

  it.each([
    // [name, matches]
    ['lisinopril-hydrochlorothiazide', true],
    ['sacubitril/valsartan', true],
    ['Losartan Potassium 50 MG Oral Tablet', true],
    ['Amiloride + hydrochlorothiazide', true],
    ['Potassium chloride ER 20 mEq', true],
    ['Potassium Citrate', true],
    ['potassium gluconate 595 mg', true],
    ['Potassium bicarbonate', true],
    ['Potassium', true],
    ['Potassium 99 mg', true],
    ['Potassium supplement', true],
    ['Potassium iodide', false],
    ['amoxicillin 875 MG / clavulanate potassium 125 MG Oral Tablet', false],
    ['penicillin V potassium 500 MG Oral Tablet', false],
    ['diclofenac potassium 50 MG Oral Tablet', false],
    ['Multivitamin with Potassium', false],
    ['losartan potassium 50 MG Oral Tablet', true],
    ['Slow-release potassium chloride 600 mg', true],
    ['Potassium Fiber Drink', false],
    ['Magnesium glycinate', false],
    ['Vitamin D3', false],
    ['Rosuvastatin 10 mg', false],
    ['Hydrochlorothiazide', false],
    ['Captopriline', false],
    ['Prevalsartan', false],
    ['Captain', false],
    ['', false],
  ] as const)('%s: %s', (name, matches) => {
    expect(namesPotassiumRaisingMedicine(name)).toBe(matches);
  });
});

describe('US-80 AC27: potassiumRaisingMedicineRecorded reads current medicines and active supplements only', () => {
  it.each([
    // [what, file, recorded]
    ['no medicine or supplement', withRows([]), false],
    ['a current lisinopril', withRows([medicine('Lisinopril 10 mg')]), true],
    ['a current combination, sacubitril/valsartan', withRows([medicine('Sacubitril/Valsartan 49-51 mg')]), true],
    ['a current medicine named only in its coding', withRows([medicine(null, { codes: [{ system: 'rxnorm', code: '1', display: 'spironolactone 25 MG Oral Tablet' }] })]), true],
    ['a stopped spironolactone', withRows([medicine('Spironolactone 25 mg', { providerStatus: 'stopped' })]), false],
    ['a spironolactone entered in error', withRows([medicine('Spironolactone 25 mg', { status: 'entered-in-error' })]), false],
    ['a current rosuvastatin', withRows([medicine('Rosuvastatin 10 mg')]), false],
    ['an active typed potassium chloride supplement', withRows([], [supplement('custom_potassium_chloride', 'Potassium chloride')]), true],
    ['a stopped typed potassium supplement', withRows([], [supplement('custom_potassium', 'Potassium', 'stopped')]), false],
    ['an active potassium iodide', withRows([], [supplement('custom_potassium_iodide', 'Potassium iodide')]), false],
    ['the drink\'s own saved row', withRows([], [supplement(DRINK.key, DRINK.name)]), false],
    ['a typed Potassium Fiber Drink', withRows([], [supplement('custom_potassium_fiber_drink', 'Potassium Fiber Drink')]), false],
  ] as const)('%s: %s', (_what, file, recorded) => {
    expect(potassiumRaisingMedicineRecorded(file, NOW)).toBe(recorded);
  });
});

describe('US-80 AC27: drinkWarningApplies', () => {
  it.each([
    // [eGFR, potassium-raising medicine, warning applies]
    [undefined, false, false],
    [undefined, true, true],
    [60, true, true],
    [60, false, false],
    [30, false, true],
  ] as const)('eGFR %s, medicine %s: %s', (eGFR, potassiumMedicine, applies) => {
    expect(drinkWarningApplies({ eGFR, potassiumMedicine })).toBe(applies);
  });
});

describe('US-80 AC27: the record screen leaves the drink out on a recorded medicine', () => {
  const listOf = (file: RoadmapFile, market: string) => {
    const { supplements } = buildRecordScreen(file, NOW, {}, {
      idOf: () => 'id', documentShelf: () => null,
      supplementMenu: (suggestions, results, drinkWarning) => productSupplementMenu(suggestions, { results, drinkWarning, market, posture: 'doctor', medium: 'ios' }),
    }).myData;
    if (!('list' in supplements)) throw new Error('no list');
    return supplements.list;
  };
  const listKeys = (file: RoadmapFile, market: string) => listOf(file, market).rows.map((r) => r.key);

  it.each(['US', 'AU'])('%s: a current ramipril or an active potassium supplement hides the row; a stopped one does not', (market) => {
    expect(listKeys(withRows([]), market)).toContain(DRINK.key);
    expect(listKeys(withRows([medicine('Ramipril 5 mg')]), market)).not.toContain(DRINK.key);
    expect(listKeys(withRows([], [supplement('custom_potassium_citrate', 'Potassium citrate')]), market)).not.toContain(DRINK.key);
    expect(listKeys(withRows([medicine('Ramipril 5 mg', { providerStatus: 'stopped' })]), market)).toContain(DRINK.key);
  });

  it('a drink already in the record still shows among the person\'s own supplements', () => {
    const list = listOf(withRows([medicine('Ramipril 5 mg')], [supplement(DRINK.key, DRINK.name)]), 'US');
    expect(list.rows.map((r) => r.key)).not.toContain(DRINK.key);
    expect(list.others).toContain(DRINK.key);
  });

  it('the list carries no medicine fact', () => {
    expect(JSON.stringify(listOf(withRows([medicine('Ramipril 5 mg')]), 'US'))).not.toMatch(/ramipril|potassiumMedicine|eGFR/i);
  });
});
