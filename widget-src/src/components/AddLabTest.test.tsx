// @vitest-environment jsdom
/**
 * US-21 phase 2 (AC2/AC4) — "+ Add a blood test" beneath the additional-lab
 * groups. Catalogue-driven: picking a known test fixes its canonical unit
 * (AC3 — one unit per row) and saves under the STABLE catalogue key so
 * manual and upload-extracted values land in the same row (AC4).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { addLabValue as addRecordLabValue, correctValue } from '@roadmap/health-core/record-edits';
import { createEmptyFile, type FileLabValue } from '@roadmap/health-core/roadmap-file';
import { labUnitRefusalLine } from '@roadmap/health-core/lab-series';

afterEach(cleanup);

// The form saves through health-core's one lab add (US-25 AC25). The mock runs the REAL rule on a
// record holding `held`, so a test sees the words and the replace offer a person would.
const held: FileLabValue[] = [];
const addLabValue = vi.fn();
const trackProductEvent = vi.fn();
vi.mock('../lib/roadmap-data', () => ({
  addLabValue: (...args: unknown[]) => addLabValue(...args),
  getShownErase: () => 'erase-1',
  getEraseIdentity: () => eraseIdentity,
}));
let eraseIdentity = 'erase-1'; // the record's erase now; the form opened on 'erase-1'
const realAdd = (input: Parameters<typeof addRecordLabValue>[1]) =>
  addRecordLabValue({ ...createEmptyFile({ deviceId: 'test', now: new Date().toISOString() }), labValues: held }, input, new Date().toISOString());
const holding = (...rows: Array<Record<string, unknown>>) => held.splice(0, held.length, ...rows.map((r) => ({ status: 'active', correctsId: null, ...r }) as FileLabValue));
vi.mock('../lib/server-api', () => ({
  trackProductEvent: (...args: unknown[]) => trackProductEvent(...args),
}));

import { AddLabTest, addTransition, RECORD_CHANGED, type AddEvent, type AddMode } from './AddLabTest';
import { AdditionalLabRows } from './AdditionalLabRows';
import { reportedToCanonical } from '@roadmap/health-core/units-reported';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { validateTypedValue } from '../lib/blood-test-cell';
import { saveErrorText } from '../lib/value-cell-state';

beforeEach(() => {
  held.splice(0);
  eraseIdentity = 'erase-1';
  addLabValue.mockReset().mockImplementation(async (input) => realAdd(input));
  trackProductEvent.mockReset();
});

function openForm() {
  const onAdded = vi.fn();
  const utils = render(<AddLabTest onAdded={onAdded} />);
  fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
  return { ...utils, onAdded };
}

// Read at assertion time, not module load: a run that crosses local midnight stamps rows with the new day.
const todayIso = () => {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
};

describe('US-21 phase 2 — AddLabTest', () => {
  it('starts as a single "+ Add a blood test" button (no form)', () => {
    const { queryByLabelText, getByRole } = render(<AddLabTest onAdded={vi.fn()} />);
    expect(getByRole('button', { name: /add a blood test/i })).toBeTruthy();
    expect(queryByLabelText('Blood test')).toBeNull();
  });

  it('US-02 AC4c: Arabic-Indic digits still read, with the own unit too; "-0" does not', async () => {
    const { getByLabelText, getByRole } = openForm();
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'ggt' } });
    const save = getByRole('button', { name: /^save$/i }) as HTMLButtonElement;
    for (const [text, off] of [['-0', true], ['٣٠ mmol/L', true], ['٣٠ U/L', false]] as const) {
      fireEvent.change(getByLabelText('Result'), { target: { value: text } });
      expect([text, save.disabled]).toEqual([text, off]);
    }
    fireEvent.click(save);
    await waitFor(() => expect(addLabValue.mock.calls[0][0]).toMatchObject({ metricName: 'ggt', value: 30 }));
  });

  it('US-16 AC2d: a save the record refuses with its erase unchanged keeps the form and the value, and asks for a retry', async () => {
    addLabValue.mockResolvedValue(null);
    const { getByLabelText, getByRole, findByText, onAdded } = openForm();
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'ggt' } });
    fireEvent.change(getByLabelText('Result'), { target: { value: '30' } });
    fireEvent.click(getByRole('button', { name: /^save$/i }));
    expect(await findByText('Could not save — please try again.')).toBeTruthy();
    expect((getByLabelText('Result') as HTMLInputElement).value).toBe('30');
    expect(onAdded).not.toHaveBeenCalled();
  });

  it('a catalogued test fixes its canonical unit and saves under the stable key', async () => {
    const { getByLabelText, getByRole, onAdded, container } = openForm();
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'ggt' } });
    // Canonical unit shown as a fixed chip, not an editable input.
    expect(container.querySelector('.bt-unit-chip')?.textContent).toBe('U/L');
    fireEvent.change(getByLabelText('Result'), { target: { value: '30' } });
    fireEvent.click(getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(addLabValue).toHaveBeenCalledWith({ metricName: 'ggt', unit: 'U/L', value: 30, day: todayIso() }, 'erase-1');
    expect(trackProductEvent).toHaveBeenCalledWith('lab_row_added');
  });

  it('an "Other" test takes a free-form name and unit', async () => {
    const { getByLabelText, getByRole, onAdded } = openForm();
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'custom' } });
    fireEvent.change(getByLabelText('Test name'), { target: { value: 'Amylase' } });
    fireEvent.change(getByLabelText('Unit'), { target: { value: 'U/L' } });
    fireEvent.change(getByLabelText('Result'), { target: { value: '55' } });
    fireEvent.click(getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(addLabValue).toHaveBeenCalledWith({ metricName: 'Amylase', unit: 'U/L', value: 55, day: todayIso() }, 'erase-1');
  });

  it('a duplicate (same test, same day) shows a notice instead of silently doing nothing', async () => {
    holding({ id: 's1', metricName: 'sodium', value: 138, unit: 'mmol/L', referenceLow: null, referenceHigh: null, recordedAt: `${todayIso()}T00:00:00.000Z`, createdAt: `${todayIso()}T08:00:00.000Z`, source: 'manual' });
    const { getByLabelText, getByRole, onAdded, findByText } = openForm();
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'sodium' } });
    fireEvent.change(getByLabelText('Result'), { target: { value: '140' } });
    fireEvent.click(getByRole('button', { name: /^save$/i }));
    expect(await findByText('That test already has 138 mmol/L for that date.')).toBeTruthy();
    expect(onAdded).not.toHaveBeenCalled();
    expect(trackProductEvent).not.toHaveBeenCalled();
  });

  // US-21 AC13 (2026-09-22): the notice was a dead end. It now names the value
  // already there and offers to replace it: a correction through the cell
  // editor's own door, never a second row.
  describe('a same-day duplicate', () => {
    const held = {
      id: 'held1', metricName: 'ferritin', value: 45, unit: 'µg/L', referenceLow: null, referenceHigh: null,
      recordedAt: `${todayIso()}T00:00:00.000Z`, source: 'manual', createdAt: `${todayIso()}T08:00:00.000Z`,
    };
    function duplicate(value: string) {
      holding(held);
      const onCorrect = vi.fn().mockResolvedValue('ok');
      const onAdded = vi.fn();
      const utils = render(<AddLabTest onAdded={onAdded} labValues={[held]} onCorrect={onCorrect} />);
      fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
      fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'ferritin' } });
      fireEvent.change(utils.getByLabelText('Result'), { target: { value } });
      fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
      return { ...utils, onCorrect, onAdded };
    }

    it('names the value there and offers Replace, which corrects it', async () => {
      const { findByRole, getByText, onCorrect, queryByLabelText } = duplicate('54');
      fireEvent.click(await findByRole('button', { name: 'Replace 45 µg/L with 54' }));
      expect(getByText('That test already has 45 µg/L for that date.')).toBeTruthy();
      await waitFor(() => expect(onCorrect).toHaveBeenCalledWith('held1', 54, 'erase-1'));
      await waitFor(() => expect(queryByLabelText('Blood test')).toBeNull()); // the form closes
      expect(addLabValue).toHaveBeenCalledTimes(1); // no second row was tried
    });

    // US-03 AC3 rule: the number typed is never rounded to decide it changed
    // nothing. 45.004 displays as 45, yet it is a different number.
    it('offers Replace for a change the display would round away', async () => {
      const { findByRole } = duplicate('45.004');
      expect(await findByRole('button', { name: 'Replace 45 µg/L with 45.004' })).toBeTruthy();
    });

    it('offers no Replace when the value typed is the value there', async () => {
      const { findByText, queryByRole, onCorrect } = duplicate('45');
      expect(await findByText('That test already has 45 µg/L for that date.')).toBeTruthy();
      expect(queryByRole('button', { name: /^Replace/ })).toBeNull();
      expect(onCorrect).not.toHaveBeenCalled();
    });

    it('a Replace the record refuses says why, as the cell editor does', async () => {
      const { findByRole, findByText, onCorrect, getByLabelText } = duplicate('54');
      onCorrect.mockResolvedValue('changed'); // corrected on another device meanwhile
      fireEvent.click(await findByRole('button', { name: 'Replace 45 µg/L with 54' }));
      expect(await findByText('This value changed on another device, so your edit was not saved.')).toBeTruthy();
      expect(getByLabelText('Blood test')).toBeTruthy(); // the form stays open
    });

    // US-21 AC13a: a Replace refused as `changed` names a value another device replaced (45 corrected
    // to 60 there), so the offer goes, as the cell editor closes; any other refusal keeps it for a retry.
    const theirs = { ...held, id: 'held2', value: 60, createdAt: `${todayIso()}T09:00:00.000Z`, correctsId: 'held1' };
    async function replacedElsewhere(pageShows: Array<typeof held>, storeHolds: Array<Record<string, unknown>> = [{ ...held, status: 'entered-in-error' }, theirs]) {
      const utils = duplicate('54');
      utils.onCorrect.mockResolvedValue('changed');
      fireEvent.click(await utils.findByRole('button', { name: 'Replace 45 µg/L with 54' }));
      await utils.findByText('This value changed on another device, so your edit was not saved.');
      holding(...storeHolds);
      utils.rerender(<AddLabTest onAdded={utils.onAdded} labValues={pageShows} onCorrect={utils.onCorrect} />);
      return utils;
    }

    it('US-21 AC13a: once the page shows 60, the offer is gone and the next Save offers to replace 60', async () => {
      const { getByRole, queryByRole, findByRole, getByText, getByLabelText, onCorrect } = await replacedElsewhere([theirs]);
      expect(queryByRole('button', { name: /^Replace/ })).toBeNull();
      expect((getByLabelText('Result') as HTMLInputElement).value).toBe('54');
      onCorrect.mockResolvedValue('ok');
      fireEvent.click(getByRole('button', { name: 'Save' }));
      fireEvent.click(await findByRole('button', { name: 'Replace 60 µg/L with 54' }));
      expect(getByText('That test already has 60 µg/L for that date.')).toBeTruthy();
      await waitFor(() => expect(onCorrect).toHaveBeenLastCalledWith('held2', 54, 'erase-1'));
      expect(onCorrect.mock.calls.map((c) => c[0])).toEqual(['held1', 'held2']);
    });

    it('US-21 AC13a: while the page still shows 45, the next Save names 60 and offers no Replace', async () => {
      const { container, queryByRole, findByText, onCorrect } = await replacedElsewhere([held]);
      const button = container.querySelector('.alr-add-save')!;
      fireEvent.click(button); // the form's one action button, whatever it reads
      expect(onCorrect).toHaveBeenCalledTimes(1); // the replaced 45 is not sent again
      expect(await findByText('That test already has 60 µg/L for that date.')).toBeTruthy();
      expect(button.textContent).toBe('Save');
      expect(queryByRole('button', { name: /^Replace/ })).toBeNull();
    });

    it('US-21 AC13a: when the other device moved 45 to another day, the next Save adds 54 as the one active row', async () => {
      const { getByRole, onAdded, onCorrect } = await replacedElsewhere([held], [{ ...held, status: 'entered-in-error' }]);
      fireEvent.click(getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
      expect(onCorrect).toHaveBeenCalledTimes(1); // the moved 45 is not sent again
      expect(addLabValue).toHaveBeenLastCalledWith({ metricName: 'ferritin', unit: 'µg/L', value: 54, day: todayIso() }, 'erase-1');
      const { file } = await addLabValue.mock.results.at(-1)!.value;
      expect(file.labValues.filter((r: FileLabValue) => r.metricName === 'ferritin' && r.status === 'active').map((r: FileLabValue) => r.value)).toEqual([54]);
    });

    it('US-21 AC13a: a Replace refused for any other reason keeps its offer (pass)', async () => {
      for (const status of ['error', 'invalid', { refused: 'Not saved: test refusal.' }] as const) {
        const { findByRole, findByText, onCorrect, unmount } = duplicate('54');
        onCorrect.mockResolvedValue(status);
        fireEvent.click(await findByRole('button', { name: 'Replace 45 µg/L with 54' }));
        await findByText(saveErrorText(status));
        expect(await findByRole('button', { name: 'Replace 45 µg/L with 54' })).toBeTruthy();
        unmount();
      }
    });
  });

  // US-21 AC13: Replace names one saved value. Change the test's name or unit
  // and that value is no longer the one the form describes, so the offer goes:
  // it used to stay, and Replace corrected the first test in the old unit.
  describe('a same-day duplicate of an "Other" test', () => {
    const held = {
      id: 'held2', metricName: 'Feritin', value: 45, unit: 'ug/L', referenceLow: null, referenceHigh: null,
      recordedAt: `${todayIso()}T00:00:00.000Z`, source: 'manual', createdAt: `${todayIso()}T08:00:00.000Z`,
    };
    async function replaceOffered() {
      holding(held);
      const onCorrect = vi.fn().mockResolvedValue('ok');
      const utils = render(<AddLabTest onAdded={vi.fn()} labValues={[held]} onCorrect={onCorrect} />);
      fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
      fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'custom' } });
      fireEvent.change(utils.getByLabelText('Test name'), { target: { value: 'Feritin' } });
      fireEvent.change(utils.getByLabelText('Unit'), { target: { value: 'ug/L' } });
      fireEvent.change(utils.getByLabelText('Result'), { target: { value: '54' } });
      fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
      await utils.findByRole('button', { name: 'Replace 45 µg/L with 54' });
      return { ...utils, onCorrect };
    }

    it('a changed name withdraws Replace, and Save adds the test it names', async () => {
      const { getByLabelText, getByRole, queryByRole, onCorrect } = await replaceOffered();
      fireEvent.change(getByLabelText('Test name'), { target: { value: 'Folate' } });
      expect(queryByRole('button', { name: /^Replace/ })).toBeNull();
      fireEvent.click(getByRole('button', { name: /^save$/i }));
      await waitFor(() => expect(addLabValue).toHaveBeenLastCalledWith(expect.objectContaining({ metricName: 'Folate', value: 54 }), 'erase-1'));
      expect(onCorrect).not.toHaveBeenCalled();
    });

    it('a changed unit withdraws Replace: a value in another unit is never a correction', async () => {
      const { getByLabelText, getByRole, queryByRole, onCorrect } = await replaceOffered();
      fireEvent.change(getByLabelText('Unit'), { target: { value: 'ng/mL' } });
      expect(queryByRole('button', { name: /^Replace/ })).toBeNull();
      fireEvent.click(getByRole('button', { name: /^save$/i }));
      await waitFor(() => expect(addLabValue).toHaveBeenLastCalledWith(expect.objectContaining({ metricName: 'Feritin', unit: 'ng/mL' }), 'erase-1'));
      expect(onCorrect).not.toHaveBeenCalled();
    });
  });

  // Review R3 on PR 641: under "Other test", Ferritin typed in ng/mL is the catalogue's µg/L by
  // another name. The record offers to replace a held 45 µg/L, so Replace must really replace it.
  it('an "Other" test the catalogue knows, in a unit it treats as its own, replaces the held value', async () => {
    const there = {
      id: 'held3', metricName: 'ferritin', value: 45, unit: 'µg/L', referenceLow: null, referenceHigh: null,
      recordedAt: `${todayIso()}T00:00:00.000Z`, source: 'manual', createdAt: `${todayIso()}T08:00:00.000Z`,
    };
    holding(there);
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const utils = render(<AddLabTest onAdded={vi.fn()} labValues={[there]} onCorrect={onCorrect} />);
    fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
    fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'custom' } });
    fireEvent.change(utils.getByLabelText('Test name'), { target: { value: 'Ferritin' } });
    fireEvent.change(utils.getByLabelText('Unit'), { target: { value: 'ng/mL' } });
    fireEvent.change(utils.getByLabelText('Result'), { target: { value: '54' } });
    fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
    fireEvent.click(await utils.findByRole('button', { name: 'Replace 45 µg/L with 54' }));
    await waitFor(() => expect(onCorrect).toHaveBeenCalledWith('held3', 54, 'erase-1'));
  });

  // US-21 AC15 · a refusal reads as the upload summary does: a person never
  // sees the assistant's copy of it.
  describe('US-21 AC15 — a refused unit under "Other" shows the person’s wording', () => {
    async function saveOther(name: string, unit: string, value: string, refused: { key: string; unit: string; message: string; fault?: 'decimal' | 'scale' }) {
      // The refusal the record would give, in health-core's words (labUnitRefusalLine, tested in lab-series-labels.test.ts).
      addLabValue.mockResolvedValue({ ok: false, reason: 'unknown-unit', message: labUnitRefusalLine(refused.key, refused.unit, refused.fault), refused });
      const utils = openForm();
      fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'custom' } });
      fireEvent.change(utils.getByLabelText('Test name'), { target: { value: name } });
      fireEvent.change(utils.getByLabelText('Unit'), { target: { value: unit } });
      fireEvent.change(utils.getByLabelText('Result'), { target: { value } });
      fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
      return utils;
    }

    // US-21 AC28 (Brad 2026-11-15): Lymphocytes in % is its own test, saved through the real rule.
    it('US-21 AC28 — Lymphocytes in % under "Other" saves as Lymphocytes (%), not refused', async () => {
      const utils = openForm();
      fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'custom' } });
      fireEvent.change(utils.getByLabelText('Test name'), { target: { value: 'Lymphocytes' } });
      fireEvent.change(utils.getByLabelText('Unit'), { target: { value: '%' } });
      fireEvent.change(utils.getByLabelText('Result'), { target: { value: '30' } });
      fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
      await waitFor(() => expect(utils.onAdded).toHaveBeenCalled());
      const saved = await addLabValue.mock.results[0].value;
      expect(saved).toMatchObject({ ok: true, row: { metricName: 'lymphocytes_pct', value: 30, unit: '%' } });
      expect(utils.queryByText(/unit not recognised/)).toBeNull();
    });

    it('US-21 AC28 — the test picker lists the eight shares from the catalogue', () => {
      const utils = openForm();
      const labels = [...(utils.getByLabelText('Blood test') as HTMLSelectElement).options].map((o) => o.textContent);
      for (const label of ['Neutrophils (%)', 'Lymphocytes (%)', 'Monocytes (%)', 'Eosinophils (%)', 'Basophils (%)', 'Immature granulocytes (%)', 'Reticulocytes (%)', 'NRBC (per 100 WBC)']) {
        expect(labels, label).toContain(label);
      }
    });

    it('US-21 AC15 — a unit the test does not take names the units it does, with no em dash', async () => {
      const { findByText } = await saveOther('Ferritin', 'mg/dL', '80', {
        key: 'ferritin', unit: 'mg/dL', message: 'Ferritin is stored in µg/L; this record takes µg/L, ng/ml, not "mg/dL"',
      });
      expect(await findByText('Ferritin: unit not recognised (mg/dL). It was not saved. This test takes µg/L.')).toBeTruthy();
    });

    it('US-21 AC15 — a test outside the catalogue gets no list of units', async () => {
      const { findByText } = await saveOther('Foo Marker', 'zz', '1', { key: 'foo_marker', unit: 'zz', message: 'refused' });
      expect(await findByText('Foo Marker: unit not recognised (zz). It was not saved.')).toBeTruthy();
    });

    it('US-21 AC15 — a count per µL on a different scale from its range says so, never the assistant’s instruction', async () => {
      const { findByText } = await saveOther('Platelets', 'cells/uL', '260', {
        key: 'platelets', unit: 'cells/uL', fault: 'scale',
        message: 'Platelets in "cells/uL": the value and its printed range are on different scales, so the row was not stored. Do not re-send it in another unit; ask the person to check the report',
      });
      const notice = await findByText('Platelets: the value and its printed range are on different scales, so the row was not stored.');
      expect(notice.textContent).not.toContain('whole number');
      expect(notice.textContent).not.toContain('re-send');
    });

    it('US-21 AC15 — a decimal count per µL leads with the number, not the unit', async () => {
      const { findByText } = await saveOther('Neutrophils', 'cells/uL', '2.4', {
        key: 'neutrophils', unit: 'cells/uL', fault: 'decimal',
        message: 'Neutrophils in "cells/uL" was not stored. Counts of cells per µL are whole numbers on the same scale as their printed range, so this row is refused, never rescaled: check whether the report means thousands per µL (×10³/µL)',
      });
      const notice = await findByText(/^Neutrophils: the number was not saved\. Counts of cells per µL are whole numbers/);
      expect(notice.textContent).toContain('thousands per µL (×10³/µL).');
      expect(notice.textContent).not.toContain('unit not recognised');
      expect(notice.textContent).not.toContain('—');
    });
  });

  it('US-21 AC26 — a catalogued value past its plausible range shows why and saves nothing', async () => {
    const { getByLabelText, getByRole, onAdded, findByText } = openForm();
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'potassium' } });
    fireEvent.change(getByLabelText('Result'), { target: { value: '42' } });
    fireEvent.click(getByRole('button', { name: /^save$/i }));
    expect(await findByText('Potassium above 20 mmol/L is almost certainly a typing or unit mistake: check the number and its unit.')).toBeTruthy();
    expect(onAdded).not.toHaveBeenCalled();
  });

  it('Save is disabled until a test and a parseable value are entered', () => {
    const { getByLabelText, getByRole } = openForm();
    const save = getByRole('button', { name: /^save$/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'ggt' } });
    expect(save.disabled).toBe(true);
    fireEvent.change(getByLabelText('Result'), { target: { value: 'abc' } });
    expect(save.disabled).toBe(true);
    fireEvent.change(getByLabelText('Result'), { target: { value: '30' } });
    expect(save.disabled).toBe(false);
  });

  it('US-21 AC2: "Choose a test…" after an Other test saves nothing; the name and unit it hides are not used', async () => {
    const { getByLabelText, getByRole, queryByLabelText, onAdded } = openForm();
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'custom' } });
    fireEvent.change(getByLabelText('Test name'), { target: { value: 'Amylase ' } });
    fireEvent.change(getByLabelText('Unit'), { target: { value: 'U/L' } });
    fireEvent.change(getByLabelText('Result'), { target: { value: '55' } });
    fireEvent.change(getByLabelText('Blood test'), { target: { value: '' } });
    expect(queryByLabelText('Test name')).toBeNull();
    const save = getByRole('button', { name: /^save$/i }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    await Promise.resolve();
    expect(addLabValue).not.toHaveBeenCalled();
    expect(onAdded).not.toHaveBeenCalled();
    // Other again: what was typed is still there, and saves as before.
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'custom' } });
    expect((getByLabelText('Test name') as HTMLInputElement).value).toBe('Amylase ');
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(addLabValue).toHaveBeenCalledWith({ metricName: 'Amylase', unit: 'U/L', value: 55, day: todayIso() }, 'erase-1');
  });

  it('US-21 AC2: a catalogue test picked after an Other test saves the catalogue test, not the typed name', async () => {
    const { getByLabelText, getByRole, onAdded } = openForm();
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'custom' } });
    fireEvent.change(getByLabelText('Test name'), { target: { value: 'Amylase' } });
    fireEvent.change(getByLabelText('Unit'), { target: { value: 'U/L' } });
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'ggt' } });
    fireEvent.change(getByLabelText('Result'), { target: { value: '30' } });
    fireEvent.click(getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(addLabValue).toHaveBeenCalledWith({ metricName: 'ggt', unit: 'U/L', value: 30, day: todayIso() }, 'erase-1');
  });

  // US-02 AC7: a catalogued test has no input range, so "1,050" (1050 or
  // 1.05) is asked about and never saved; "1,05" is a decimal comma.
  it('asks about "1,050" and saves nothing until it is retyped', async () => {
    const { getByLabelText, getByRole, getByText, onAdded } = openForm();
    const save = getByRole('button', { name: /^save$/i }) as HTMLButtonElement;
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'ferritin' } });
    fireEvent.change(getByLabelText('Result'), { target: { value: '1,050' } });
    expect(getByText('Did you mean 1050 or 1.05?')).toBeTruthy();
    expect(save.disabled).toBe(true);
    fireEvent.click(save);
    expect(addLabValue).not.toHaveBeenCalled();
    fireEvent.change(getByLabelText('Result'), { target: { value: '1,05' } });
    fireEvent.click(save);
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(addLabValue).toHaveBeenCalledWith(expect.objectContaining({ metricName: 'ferritin', value: 1.05 }), 'erase-1');
  });

  // Codex R2: no range checks grouped thousands here, so they are refused.
  it('refuses "1,234,567" and asks for the number without commas', () => {
    const { getByLabelText, getByRole, getByText } = openForm();
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'ferritin' } });
    fireEvent.change(getByLabelText('Result'), { target: { value: '1,234,567' } });
    expect(getByText('Type the number without commas.')).toBeTruthy();
    expect((getByRole('button', { name: /^save$/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('US-21 AC2a: closing the form gives the focus to the Add button', () => {
  it.each([
    ['a Replace', '+ Add a blood test', undefined, async (form: ReturnType<typeof openForm>) => {
      fireEvent.click(await form.findByRole('button', { name: /^Replace / }));
    }],
    ['a changed record', '+ Add a value', { metricName: 'ferritin', unit: 'µg/L' }, async () => {}],
  ])('%s', async (_, name, preset, then) => {
    const row = { id: 'held1', metricName: 'ferritin', value: 45, unit: 'µg/L', recordedAt: `${todayIso()}T00:00:00.000Z`, status: 'active' };
    if (!preset) holding(row);
    else addLabValue.mockImplementation(async () => { eraseIdentity = 'erase-2'; return null; });
    const form = { ...render(<AddLabTest onAdded={vi.fn()} preset={preset} labValues={[row] as never} onCorrect={vi.fn().mockResolvedValue('ok')} />), onAdded: vi.fn() };
    fireEvent.click(form.getByRole('button', { name }));
    if (!preset) fireEvent.change(form.getByLabelText('Blood test'), { target: { value: 'ferritin' } });
    fireEvent.change(form.getByLabelText('Result'), { target: { value: '54' } });
    fireEvent.click(form.getByRole('button', { name: /^(save|add)$/i }));
    await then(form);
    const add = await form.findByRole('button', { name });
    expect(document.activeElement).toBe(add);
  });
  const press = (name: RegExp) => ({ getByRole }: ReturnType<typeof openForm>) => { const button = getByRole('button', { name }); button.focus(); fireEvent.click(button); };
  const fill = ({ getByLabelText }: ReturnType<typeof openForm>, value: string) => {
    fireEvent.change(getByLabelText('Blood test'), { target: { value: 'ggt' } });
    fireEvent.change(getByLabelText('Result'), { target: { value } });
  };

  it.each([['Save', /^save$/i], ['Cancel', /^cancel$/i]])('%s', async (_, name) => {
    const form = openForm();
    fill(form, '30');
    press(name)(form);
    const add = await form.findByRole('button', { name: '+ Add a blood test' });
    expect(document.activeElement).toBe(add);
  });

  it('a person who has moved to another field keeps the focus there, and a first draw takes none', async () => {
    const other = document.body.appendChild(document.createElement('input'));
    let land!: (r: unknown) => void;
    addLabValue.mockReturnValue(new Promise((resolve) => { land = resolve; }));
    const drawn = render(<AddLabTest onAdded={vi.fn()} />);
    expect(document.activeElement).toBe(document.body);
    drawn.unmount();
    const form = openForm();
    fill(form, '30');
    press(/^save$/i)(form);
    other.focus();
    land({ ok: true });
    await form.findByRole('button', { name: '+ Add a blood test' });
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

describe('US-21 phase 2 — section shows the add button', () => {
  it('renders the section with the add button even when there are no lab values yet', () => {
    const { getByRole, getByText } = render(<AdditionalLabRows labValues={[]} addTest={<AddLabTest onAdded={vi.fn()}/>} />);
    expect(getByText('Additional blood tests')).toBeTruthy();
    expect(getByRole('button', { name: /add a blood test/i })).toBeTruthy();
  });

  it('still renders nothing when read-only (no onAdded) and no lab values', () => {
    const { container } = render(<AdditionalLabRows labValues={[]} />);
    expect(container.firstChild).toBeNull();
  });
});

// US-66 AC6: a core test's name typed under "Other" writes the core row, so the
// form must find that row on a held day and offer Replace as it does for a lab
// row (US-21 AC13), and say a refused number in the matrix's words. AC8: the
// core rows it reads are never listed as extra rows.
describe('US-66 AC6 — a core test typed under "Other"', () => {
  const si = reportedToCanonical('ldl', 116, 'mg/dL')!.valueSI;
  const core = { id: 'core1', metricType: 'ldl', value: si, recordedAt: `${todayIso()}T00:00:00.000Z`, status: 'active', source: 'manual', createdAt: `${todayIso()}T08:00:00.000Z` } as ApiMeasurement;
  // The record's core row (US-66 AC1), which the real lab add finds on a held day.
  const coreRow = { id: 'core1', metricName: 'ldl', core: true, value: si, unit: 'mmol/L', referenceLow: null, referenceHigh: null, recordedAt: core.recordedAt, source: 'manual', createdAt: core.createdAt };

  function typeLdl(value: string, coreValues: ApiMeasurement[] = [core]) {
    if (coreValues.length) holding(coreRow);
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const utils = render(<AddLabTest onAdded={vi.fn()} labValues={[]} coreValues={coreValues} onCorrect={onCorrect} />);
    fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
    fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'custom' } });
    fireEvent.change(utils.getByLabelText('Test name'), { target: { value: 'LDL-C' } });
    fireEvent.change(utils.getByLabelText('Unit'), { target: { value: 'mg/dL' } });
    fireEvent.change(utils.getByLabelText('Result'), { target: { value } });
    fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
    return { ...utils, onCorrect };
  }

  it('US-21 AC13 — a held core day names the core value in the unit typed and Replace corrects it in its stored unit', async () => {
    const { findByRole, getByText, onCorrect } = typeLdl('131');
    fireEvent.click(await findByRole('button', { name: 'Replace 116 mg/dL with 131' }));
    expect(getByText('That test already has 116 mg/dL for that date.')).toBeTruthy();
    await waitFor(() => expect(onCorrect).toHaveBeenCalledWith('core1', reportedToCanonical('ldl', 131, 'mg/dL')!.valueSI, 'erase-1'));
  });

  it('US-21 AC13 — the core value typed again offers no Replace', async () => {
    const { findByText, queryByRole } = typeLdl('116');
    expect(await findByText('That test already has 116 mg/dL for that date.')).toBeTruthy();
    expect(queryByRole('button', { name: /^Replace/ })).toBeNull();
  });

  it('an out-of-range core value shows the matrix range message, never "Could not save"', async () => {
    const { findByText, queryByText } = typeLdl('99999', []);
    const words = validateTypedValue('ldl', '99999', 'conventional').error!;
    expect(words).toMatch(/^Max .* mg\/dL$/);
    expect(await findByText(words)).toBeTruthy();
    expect(queryByText(/Could not save/)).toBeNull();
    expect(queryByText(/already has/)).toBeNull(); // an empty day is never called held
    expect(trackProductEvent).not.toHaveBeenCalled(); // the value never enters telemetry
  });

  it('an out-of-range Lp(a) in mg/L names its mg/L range, never the mg/dL one', async () => {
    const utils = render(<AddLabTest onAdded={vi.fn()} labValues={[]} coreValues={[]} onCorrect={vi.fn()} />);
    fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
    fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'custom' } });
    fireEvent.change(utils.getByLabelText('Test name'), { target: { value: 'Lp(a)' } });
    fireEvent.change(utils.getByLabelText('Unit'), { target: { value: 'mg/L' } });
    fireEvent.change(utils.getByLabelText('Result'), { target: { value: '5000' } });
    fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
    expect(await utils.findByText('Max 3000 mg/L')).toBeTruthy();
  });

  it('US-66 AC8 — the core rows the form reads are never listed as extra rows', () => {
    const { queryByText, getByRole } = render(<AdditionalLabRows labValues={[]} addTest={<AddLabTest coreValues={[core]} onAdded={vi.fn()}/>} />);
    expect(getByRole('button', { name: /add a blood test/i })).toBeTruthy();
    expect(queryByText(/ldl/i)).toBeNull();
  });
});

// US-25 AC25: a value page's "+ Add a value" adds to its own series, whatever the general add refuses.
describe('US-25 AC25: a value page adds to its own series', () => {
  it('adds to a series a lab import saved with no unit (INR)', async () => {
    holding({ id: 'i1', metricName: 'INR', value: 1.1, unit: '', recordedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', source: 'lab_import' });
    const onAdded = vi.fn();
    const { getByText, getByLabelText } = render(<AddLabTest onAdded={onAdded} labValues={[]} coreValues={[]} preset={{ metricName: 'INR', unit: '' }} />);
    fireEvent.click(getByText('+ Add a value'));
    fireEvent.change(getByLabelText('Result'), { target: { value: '1.2' } });
    fireEvent.click(getByText('Add'));
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(addLabValue).toHaveBeenCalledWith({ metricName: 'INR', unit: '', value: 1.2, day: todayIso(), existingSeries: true }, 'erase-1');
  });

  it('adds to a kept-apart lab series named like a vital (Weight)', async () => {
    holding({ id: 'w1', metricName: 'Weight', value: 70, unit: 'kg', recordedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', source: 'lab_import' });
    const onAdded = vi.fn();
    const { getByText, getByLabelText } = render(<AddLabTest onAdded={onAdded} labValues={[]} coreValues={[]} preset={{ metricName: 'Weight', unit: 'kg' }} />);
    fireEvent.click(getByText('+ Add a value'));
    fireEvent.change(getByLabelText('Result'), { target: { value: '71' } });
    fireEvent.click(getByText('Add'));
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
  });
});

describe('US-66 AC5: a value page for a kept-apart core-named row', () => {
  it('never adds a core value from the page of an old "Creatinine" lab row', async () => {
    const { getByText, getByLabelText, findByText } = render(<AddLabTest onAdded={() => {}} labValues={[]} coreValues={[]} preset={{ metricName: 'Creatinine', unit: 'µmol/L' }} />);
    fireEvent.click(getByText('+ Add a value'));
    fireEvent.change(getByLabelText('Result'), { target: { value: '90' } });
    fireEvent.click(getByText('Add'));
    expect(await findByText('Add this test from its row in Blood tests.')).toBeTruthy();
    expect(addLabValue).not.toHaveBeenCalled();
  });
});

// US-21 AC27 (A7): the form's mode is one named state. A Replace whose correction throws gives the
// button back, and a save's answer that lands after Cancel, or in a form opened since, changes nothing.
describe('US-21 AC27: a save never leaves the form stuck, and a late answer changes nothing', () => {
  const deferred = <T,>() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  };
  const typeGgt = (utils: ReturnType<typeof openForm>, value = '30') => {
    fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'ggt' } });
    fireEvent.change(utils.getByLabelText('Result'), { target: { value } });
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('the transition table: each state x event names the state that follows', () => {
    const form = Symbol('this'), other = Symbol('other');
    const held = { id: 'h', slot: 's', value: 45, unit: 'µg/L', stored: 45 };
    const closed = (notice: string | null = null): AddMode => ({ kind: 'closed', notice });
    const open = (notice: string | null = null, h: typeof held | null = null): AddMode => ({ kind: 'open', form, openAt: 'e1', notice, held: h });
    const saving = (notice: string | null = null, h: typeof held | null = null): AddMode => ({ kind: 'saving', form, openAt: 'e1', notice, held: h });
    const rows: Array<[AddMode, AddEvent, AddMode]> = [
      [closed('old'), { type: 'open', form, openAt: 'e1' }, open()],
      [open('n'), { type: 'open', form: other, openAt: 'e2' }, open('n')],
      [open('n', held), { type: 'edit' }, open()],
      [saving('n', held), { type: 'edit' }, saving()],
      [closed('n'), { type: 'edit' }, closed('n')],
      [open(), { type: 'refuse', notice: 'r' }, open('r')],
      [saving(), { type: 'refuse', notice: 'r' }, saving()],
      [open('n', held), { type: 'save' }, saving()],
      [open('n', held), { type: 'replace' }, saving('n', held)],
      [saving(), { type: 'save' }, saving()],
      [closed(), { type: 'save' }, closed()],
      [saving(), { type: 'saved', form }, closed()],
      [saving(), { type: 'recordChanged', form }, closed(RECORD_CHANGED)],
      [saving(), { type: 'failed', form, notice: 'f', held }, open('f', held)],
      [saving('n', held), { type: 'failed', form, notice: 'f' }, open('f', held)], // a refused Replace keeps its offer
      [saving('n', held), { type: 'failed', form, notice: 'f', held: null }, open('f')], // US-21 AC13a: unless the value it named went
      [saving(), { type: 'failed', form: other, notice: 'f' }, saving()], // another opening's answer
      [saving(), { type: 'saved', form: other }, saving()],
      [open(), { type: 'saved', form }, open()],
      [closed(), { type: 'saved', form }, closed()], // after Cancel
      [closed(), { type: 'failed', form, notice: 'f' }, closed()],
      [closed(), { type: 'recordChanged', form }, closed()],
      [open('n'), { type: 'cancel' }, closed()],
      [saving('n'), { type: 'cancel' }, closed()],
      [closed('n'), { type: 'cancel' }, closed('n')],
    ];
    for (const [state, event, next] of rows) expect(addTransition(state, event)).toEqual(next);
  });

  it('a Replace whose correction throws says to try again and gives the button back', async () => {
    const there = {
      id: 'held1', metricName: 'ferritin', value: 45, unit: 'µg/L', referenceLow: null, referenceHigh: null,
      recordedAt: `${todayIso()}T00:00:00.000Z`, source: 'manual', createdAt: `${todayIso()}T08:00:00.000Z`,
    };
    holding(there);
    const onCorrect = vi.fn().mockRejectedValue(new Error('read failed'));
    const utils = render(<AddLabTest onAdded={vi.fn()} labValues={[there]} onCorrect={onCorrect} />);
    fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
    fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'ferritin' } });
    fireEvent.change(utils.getByLabelText('Result'), { target: { value: '54' } });
    fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
    fireEvent.click(await utils.findByRole('button', { name: 'Replace 45 µg/L with 54' }));
    expect(await utils.findByText('Could not save — please try again.')).toBeTruthy();
    expect((utils.getByRole('button', { name: /^(Replace|Save)/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a save that fails after Cancel puts no notice under the closed form', async () => {
    const answer = deferred<null>();
    addLabValue.mockReturnValue(answer.promise);
    const utils = openForm();
    typeGgt(utils);
    fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
    fireEvent.click(utils.getByRole('button', { name: 'Cancel' }));
    answer.resolve(null);
    await settle();
    expect(utils.queryByText('Could not save — please try again.')).toBeNull();
    expect(utils.container.querySelector('.alr-add-notice')).toBeNull();
  });

  it('a save that lands after Cancel and a reopen leaves the reopened form and its typing alone', async () => {
    const answer = deferred<ReturnType<typeof realAdd>>();
    addLabValue.mockReturnValueOnce(answer.promise);
    const utils = openForm();
    typeGgt(utils);
    fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
    fireEvent.click(utils.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
    typeGgt(utils, '31');
    answer.resolve(realAdd({ metricName: 'ggt', unit: 'U/L', value: 30, day: todayIso() }));
    await waitFor(() => expect(utils.onAdded).toHaveBeenCalledTimes(1)); // the first value did save: the page re-reads
    await settle();
    expect((utils.getByLabelText('Result') as HTMLInputElement).value).toBe('31');
    expect((utils.getByRole('button', { name: /^save$/i }) as HTMLButtonElement).disabled).toBe(false);
  });
});

// US-21 AC28 (review round 3): the web form is a door too. It keys a % by the share's test,
// as the record files it, both on a value page and under "Other test".
describe('US-21 AC28: the add form routes a % to its share', () => {
  const day = () => `${todayIso()}T00:00:00.000Z`;
  const row = (r: Record<string, unknown>) => ({ referenceLow: null, referenceHigh: null, source: 'lab_import', createdAt: '2026-01-01T00:00:00.000Z', ...r });

  it('"+ Add a value" on a legacy count series in % (lowercase canonical name) writes the share, never a count', async () => {
    holding(row({ id: 'n1', metricName: 'neutrophils', value: 54, unit: '%', recordedAt: '2026-01-01T00:00:00.000Z' }));
    const onAdded = vi.fn();
    const { getByText, getByLabelText } = render(<AddLabTest onAdded={onAdded} labValues={[]} coreValues={[]} preset={{ metricName: 'neutrophils', unit: '%' }} />);
    fireEvent.click(getByText('+ Add a value'));
    fireEvent.change(getByLabelText('Result'), { target: { value: '56' } });
    fireEvent.click(getByText('Add'));
    await waitFor(() => expect(onAdded).toHaveBeenCalled());
    expect(addLabValue).toHaveBeenCalledWith({ metricName: 'neutrophils', unit: '%', value: 56, day: todayIso(), existingSeries: true }, 'erase-1');
    expect(await addLabValue.mock.results[0].value).toMatchObject({ ok: true, row: { metricName: 'neutrophils_pct', value: 56, unit: '%' } });
  });

  it('Replace under "Other test" (NRBC in % over a held 0.4 /100 WBC) writes the correction', async () => {
    const there = row({ id: 'r1', metricName: 'nrbc_per_100_wbc', value: 0.4, unit: '/100 WBC', recordedAt: day() });
    holding(there);
    // The record the correction lands in: the real correctValue, as the cell editor's would.
    let corrected: ReturnType<typeof correctValue> | undefined;
    const onCorrect = vi.fn(async (id: string, value: number) => {
      corrected = correctValue({ ...createEmptyFile({ deviceId: 'test', now: new Date().toISOString() }), labValues: held }, { id, newValue: value, now: new Date().toISOString() });
      return corrected.ok ? 'ok' as const : 'error' as const;
    });
    const utils = render(<AddLabTest onAdded={vi.fn()} labValues={held} onCorrect={onCorrect} />);
    fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
    fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'custom' } });
    fireEvent.change(utils.getByLabelText('Test name'), { target: { value: 'NRBC' } });
    fireEvent.change(utils.getByLabelText('Unit'), { target: { value: '%' } });
    fireEvent.change(utils.getByLabelText('Result'), { target: { value: '0.5' } });
    fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
    fireEvent.click(await utils.findByRole('button', { name: /^Replace 0\.4/ }));
    await waitFor(() => expect(onCorrect).toHaveBeenCalledWith('r1', 0.5, 'erase-1'));
    expect(corrected).toMatchObject({ ok: true, row: { metricName: 'nrbc_per_100_wbc', value: 0.5, correctsId: 'r1' } });
    const file = (corrected as { file: { labValues: Array<{ id: string; status: string }> } }).file;
    expect(file.labValues.find((l) => l.id === 'r1')?.status).toBe('entered-in-error');
  });
});

// US-21 AC27a: what Save or Replace refuses is an alert; the comma question asked while typing is not.
describe('US-21 AC27a: a refused or failed save under the form is announced', () => {
  const typeGgt = (utils: ReturnType<typeof render>, value = '30') => {
    fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'ggt' } });
    fireEvent.change(utils.getByLabelText('Result'), { target: { value } });
  };
  const press = (utils: ReturnType<typeof render>) => fireEvent.click(utils.getByRole('button', { name: /^save$/i }));
  const heldGgt = { id: 'g1', metricName: 'ggt', value: 28, unit: 'U/L', referenceLow: null, referenceHigh: null, recordedAt: `${todayIso()}T00:00:00.000Z`, source: 'manual', createdAt: `${todayIso()}T08:00:00.000Z` };

  it.each([
    ['the record answers nothing', () => { addLabValue.mockResolvedValue(null); }, 'Could not save — please try again.'],
    ['the save throws', () => { addLabValue.mockRejectedValue(new Error('store threw')); }, 'Could not save — please try again.'],
    ['the day already holds the test', () => { holding(heldGgt); }, 'That test already has 28 U/L for that date.'],
  ])('%s: the notice is an alert', async (_case, arrange, words) => {
    arrange();
    const utils = openForm();
    expect(utils.queryByRole('alert')).toBeNull(); // nothing to say while the form is open and untouched
    typeGgt(utils);
    press(utils);
    expect((await utils.findByRole('alert')).textContent).toBe(words);
  });

  it('a value past the record\'s bounds: the range line is an alert', async () => {
    const utils = openForm();
    fireEvent.change(utils.getByLabelText('Blood test'), { target: { value: 'custom' } });
    fireEvent.change(utils.getByLabelText('Test name'), { target: { value: 'LDL-C' } });
    fireEvent.change(utils.getByLabelText('Unit'), { target: { value: 'mg/dL' } });
    fireEvent.change(utils.getByLabelText('Result'), { target: { value: '99999' } });
    press(utils);
    expect((await utils.findByRole('alert')).textContent).toBe(validateTypedValue('ldl', '99999', 'conventional').error);
  });

  it('a value page that refuses a core test before any write: the refusal is an alert', async () => {
    const utils = render(<AddLabTest onAdded={() => {}} preset={{ metricName: 'Creatinine', unit: 'µmol/L' }} />);
    fireEvent.click(utils.getByText('+ Add a value'));
    fireEvent.change(utils.getByLabelText('Result'), { target: { value: '90' } });
    fireEvent.click(utils.getByText('Add'));
    expect((await utils.findByRole('alert')).textContent).toBe('Add this test from its row in Blood tests.');
  });

  it('a Replace whose correction throws: the notice is an alert', async () => {
    holding(heldGgt);
    const utils = render(<AddLabTest onAdded={vi.fn()} labValues={held} onCorrect={vi.fn().mockRejectedValue(new Error('read failed'))} />);
    fireEvent.click(utils.getByRole('button', { name: /add a blood test/i }));
    typeGgt(utils);
    press(utils);
    fireEvent.click(await utils.findByRole('button', { name: 'Replace 28 U/L with 30' }));
    await waitFor(() => expect(utils.getByRole('alert').textContent).toBe('Could not save — please try again.'));
  });

  it('a record that changed since the form opened: the line under the closed button is an alert', async () => {
    addLabValue.mockResolvedValue(null);
    eraseIdentity = 'erase-2';
    const utils = openForm();
    typeGgt(utils);
    press(utils);
    expect((await utils.findByRole('alert')).textContent).toBe(RECORD_CHANGED);
    expect(utils.queryByLabelText('Result')).toBeNull(); // the form closed
    expect(utils.container.querySelector('.alr-add-notice[role="alert"]')).toBe(utils.getByRole('alert'));
  });

  it('the comma question asked while typing is shown but is not an alert', () => {
    const utils = openForm();
    typeGgt(utils, '1,050');
    expect(utils.getByText('Did you mean 1050 or 1.05?').className).toBe('alr-add-notice');
    expect(utils.queryByRole('alert')).toBeNull();
  });

  it('a Save that fails again is a new alert, and typing withdraws it', async () => {
    addLabValue.mockResolvedValue(null);
    const utils = openForm();
    typeGgt(utils);
    press(utils);
    const first = await utils.findByRole('alert');
    press(utils);
    await waitFor(() => expect(utils.getByRole('alert')).not.toBe(first));
    expect(utils.getByRole('alert').textContent).toBe('Could not save — please try again.');
    typeGgt(utils, '31');
    expect(utils.queryByRole('alert')).toBeNull();
  });
});

it('AC62 Ferritin tabs from Result to Day and back (probeLabFocusRing)', () => {
  const view = render(<AddLabTest onAdded={() => {}} preset={{ metricName: 'Ferritin', unit: 'ug/L' }} />);
  fireEvent.click(view.getByText('+ Add a value'));
  const result = view.getByLabelText('Result');
  const day = view.getByLabelText('Day of the test');
  // jsdom has no native Tab traversal. Check the rendered sequential focus order.
  const stops = [...view.container.querySelectorAll<HTMLElement>('input, select, button, [tabindex]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled'));
  result.focus();
  for (const [shiftKey, target] of [[false, day], [true, result]] as const) {
    const current = document.activeElement as HTMLElement;
    expect(fireEvent.keyDown(current, { key: 'Tab', shiftKey })).toBe(true);
    stops[stops.indexOf(current) + (shiftKey ? -1 : 1)]?.focus();
    expect(document.activeElement).toBe(target);
  }
});
