// @vitest-environment jsdom
import { record, trackProductEvent, LEGACY_KEY, UNCLEAR, localToday, history, matrix } from './BloodTestTimeline.lpa.test-helpers';
import { describe, it, expect } from 'vitest';
import { cleanup, fireEvent, within } from '@testing-library/react';
import { typeInto } from '../testing/matrix-gestures';
import { BT_TIMELINE_DRAFT_KEY } from '../lib/storage';
import { keptDraft } from '../testing/kept-drafts';

describe('US-05 AC2 — the Lp(a) field: three units on one control', () => {
  it('offers nmol/L, mg/dL and mg/L; US units open in mg/dL, without a hint', () => {
    const m = matrix({ unitSystem: 'conventional' });
    expect(m.units()).toEqual(['nmol/L', 'mg/dL', 'mg/L']);
    expect(m.active()).toBe('mg/dL');
    expect(m.hint()).toBeUndefined();
    // Lp(a) has no two-way chip; every other field keeps its own.
    expect(m.lpa().querySelector('.bt-unit-chip')).toBeNull();
    expect(m.row('LDL cholesterol').querySelector('.bt-unit-chip')?.textContent).toBe('mg/dL');
  });

  it('any other unit setting opens in nmol/L', () => {
    const m = matrix({ unitSystem: 'si' });
    expect(m.active()).toBe('nmol/L');
    expect(m.hint()).toBeUndefined();
  });

  it('a click chooses the unit, keeps it in the record, without a hint; no two-way override is written', () => {
    const m = matrix({ unitSystem: 'conventional' });
    m.choose('mg/L');
    expect(record.set).toEqual(['mg/L']);
    expect(m.active()).toBe('mg/L');
    expect(m.hint()).toBeUndefined();
    expect(m.onToggleFieldUnit).not.toHaveBeenCalled();
  });

  it('the unit kept in the record wins over the country default', () => {
    record.lpaUnit = 'mg/L';
    expect(matrix({ unitSystem: 'conventional' }).active()).toBe('mg/L');
  });

  it('legacy: the old toggle set to conventional opens in mg/L, set to SI in nmol/L; it is read, never rewritten', () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ lpa: 'conventional' }));
    const m = matrix({ unitSystem: 'si' });
    expect(m.active()).toBe('mg/L');
    m.choose('nmol/L');
    expect(m.active()).toBe('nmol/L');
    expect(localStorage.getItem(LEGACY_KEY)).toBe(JSON.stringify({ lpa: 'conventional' }));
    cleanup();

    record.lpaUnit = undefined;
    localStorage.setItem(LEGACY_KEY, JSON.stringify({ lpa: 'si' }));
    expect(matrix({ unitSystem: 'conventional' }).active()).toBe('nmol/L');
  });

  it('a number typed is read in the unit shown: 156 mg/dL saves 390 nmol/L, 93 mg/L saves 23.25', async () => {
    const m = matrix({ unitSystem: 'conventional' });
    typeInto(m.draft(), '156');
    await m.leave();
    expect(m.sent(0)).toEqual([expect.objectContaining({ date: localToday(), values: { lpa: 390 } })]);

    m.choose('mg/L');
    typeInto(m.draft(), '93');
    await m.leave();
    expect(m.sent(1)[0].values.lpa).toBeCloseTo(23.25, 9);
  });

  // Brad's ruling, 2026-10-13: a unit chosen on this page says what the
  // number typed is in. "Type 40, click mg/dL" means 40 mg/dL, as in every
  // other field's draft cells, which read their text in the unit shown.
  it('a unit clicked here after typing re-reads the number typed: 40 in nmol/L, then mg/dL, shows 40 and saves 100 nmol/L', async () => {
    record.lpaUnit = 'nmol/L';
    const m = matrix();
    typeInto(m.draft(), '40');
    m.clickUnit('mg/dL');
    expect(m.active()).toBe('mg/dL');
    expect(m.draft().value).toBe('40');
    await m.leave();
    expect(m.sent(0)).toEqual([expect.objectContaining({ values: { lpa: 100 }, unit: 'mg/dL' })]);
  });

  it('in a saved column\'s empty cell, too: 40 in nmol/L, then mg/dL, saves 100 nmol/L', async () => {
    record.lpaUnit = 'nmol/L';
    const m = matrix({ rows: history([['ldl', 3.2, '2026-08-15']]) });
    const cell = () => m.lpa().querySelector('.bt-cell-backfill input') as HTMLInputElement;
    typeInto(cell(), '40');
    m.clickUnit('mg/dL');
    expect(cell().value).toBe('40');
    await m.leave();
    expect(m.sent(0)).toEqual([expect.objectContaining({ date: '2026-08-15', values: { lpa: 100 } })]);
  });

  it('another device\'s switch keeps the unit typed in: 60 mg/dL shows 150 nmol/L, Elevated, and saves 150', async () => {
    const m = matrix({ unitSystem: 'conventional' });
    typeInto(m.draft(), '60');
    m.remote('nmol/L');
    expect(m.active()).toBe('nmol/L');
    expect(m.draft().value).toBe('150');
    expect(m.tick()).toBeUndefined();
    m.remote('mg/L');
    expect(m.draft().value).toBe('600');
    await m.leave();
    expect(m.sent(0)[0].values.lpa).toBeCloseTo(150, 9);
  });

  it('a cell kept in its own unit by another device\'s switch keeps it through a click here: 40 nmol/L shown as 16 mg/dL, then mg/L, saves 40', async () => {
    record.lpaUnit = 'nmol/L';
    const m = matrix();
    typeInto(m.draft(), '40');
    m.remote('mg/dL');
    expect(m.draft().value).toBe('16.0');
    m.clickUnit('mg/L');
    expect(m.draft().value).toBe('160');
    await m.leave();
    expect(m.sent(0)[0].values.lpa).toBe(40);
  });

  it('typing after a switch is in the unit now shown', async () => {
    const m = matrix({ unitSystem: 'conventional' });
    typeInto(m.draft(), '60');
    m.choose('nmol/L');
    typeInto(m.draft(), '70');
    await m.leave();
    expect(m.sent(0)[0].values.lpa).toBe(70);
  });

  it('the range is checked in the unit shown: 3000 mg/L is the bound', () => {
    record.lpaUnit = 'mg/L';
    const m = matrix();
    typeInto(m.draft(), '3001');
    expect(within(m.lpa()).getByText('Max 3000 mg/L')).toBeTruthy();
    typeInto(m.draft(), '2000');
    expect(within(m.lpa()).queryByText(/^Max/)).toBeNull();
  });

  // US-05 AC2 / US-03 AC5: a number out of range in the unit it was typed in
  // keeps its error after a switch, though it rounds onto the bound in the
  // unit now shown (750.1 nmol/L reads "300.0" mg/dL), and nothing saves.
  it('a number out of range in its own unit keeps its error after another device\'s switch, and saves nothing', async () => {
    record.lpaUnit = 'nmol/L';
    const m = matrix();
    typeInto(m.draft(), '750.1');
    m.remote('mg/dL');
    expect(m.draft().value).toBe('300.0');
    expect(within(m.lpa()).getByText('Max 750 nmol/L')).toBeTruthy();
    await m.leave();
    expect(m.onSaveBatch).not.toHaveBeenCalled();
  });

  it('in a saved column’s empty cell, too', async () => {
    record.lpaUnit = 'nmol/L';
    const m = matrix({ rows: history([['ldl', 3.2, '2026-08-15']]) });
    const cell = () => m.lpa().querySelector('.bt-cell-backfill input') as HTMLInputElement;
    typeInto(cell(), '750.1');
    m.remote('mg/dL');
    expect(cell().value).toBe('300.0');
    expect(within(m.lpa()).getByText('Max 750 nmol/L')).toBeTruthy();
    await m.leave();
    expect(m.onSaveBatch).not.toHaveBeenCalled();
  });
});

describe('US-05 AC2 — the usage signal: lpa_unit_selected { unit, from }', () => {
  const sent = () => trackProductEvent.mock.calls.filter(([name]) => name === 'lpa_unit_selected').map(([, meta]) => meta);

  it('fires once per change, by click or arrow key, with the two unit labels', () => {
    const m = matrix({ unitSystem: 'conventional' });
    m.choose('mg/L');
    expect(sent()).toEqual([{ unit: 'mg/L', from: 'mg/dL' }]);
    fireEvent.keyDown(within(m.lpa()).getByRole('radio', { name: 'mg/L' }), { key: 'ArrowLeft' });
    expect(m.active()).toBe('mg/dL');
    expect(sent()).toEqual([{ unit: 'mg/L', from: 'mg/dL' }, { unit: 'mg/dL', from: 'mg/L' }]);
  });

  it('a re-click of the unit already shown sends nothing', () => {
    const m = matrix({ unitSystem: 'si' });
    m.choose('nmol/L');
    expect(sent()).toEqual([]);
  });

  it('never carries a number: only the unit labels, with a value typed in the field', () => {
    const m = matrix({ unitSystem: 'conventional' });
    typeInto(m.draft(), '60');
    m.choose('nmol/L');
    expect(m.draft().value).toBe('60');
    const [meta] = sent();
    expect(Object.keys(meta).sort()).toEqual(['from', 'unit']);
    for (const label of Object.values(meta)) expect(['nmol/L', 'mg/dL', 'mg/L']).toContain(label);
    expect(JSON.stringify(meta)).not.toMatch(/\d/);
  });
});

describe('US-05 AC2 — legacy: an Lp(a) draft restored with no unit is never guessed', () => {
  const restore = (state: object) => localStorage.setItem(BT_TIMELINE_DRAFT_KEY, JSON.stringify(state));

  it('asks for it again, keeps it unsaved, and saves the rest; retyping stamps it', async () => {
    restore({ draft: { values: { lpa: '156', ldl: '3.2' } }, backfills: {}, meta: {} });
    const m = matrix({ unitSystem: 'si' });
    expect(m.draft().value).toBe('156');
    expect(within(m.lpa()).getByText(UNCLEAR)).toBeTruthy();
    await m.leave();
    expect(m.sent(0)).toEqual([expect.objectContaining({ values: { ldl: 3.2 } })]);
    expect(JSON.parse(keptDraft(BT_TIMELINE_DRAFT_KEY)!).value.draft.values).toEqual({ lpa: '156' });

    typeInto(m.draft(), '15'); // retyped, a key at a time
    typeInto(m.draft(), '156');
    expect(within(m.lpa()).queryByText(UNCLEAR)).toBeNull();
    await m.leave();
    expect(m.sent(1)).toEqual([expect.objectContaining({ values: { lpa: 156 }, unit: 'nmol/L' })]);
  });

  it('a saved column’s empty Lp(a) cell restored with no unit is asked for again too', async () => {
    restore({ draft: { values: {} }, backfills: { '2026-08-15': { lpa: '50' } }, meta: {} });
    const m = matrix({ unitSystem: 'conventional', rows: history([['ldl', 3.2, '2026-08-15']]) });
    const cell = m.lpa().querySelector('.bt-cell-backfill input') as HTMLInputElement;
    expect(cell.value).toBe('50');
    expect(within(m.lpa()).getByText(UNCLEAR)).toBeTruthy();
    await m.leave();
    expect(m.onSaveBatch).not.toHaveBeenCalled();
  });

  // Adversary R2, clinical ruling: a restored cell was not typed on this
  // page, so a unit click here keeps its stamp and its quantity.
  it('a restored draft keeps its quantity through a click: 40 nmol/L, then mg/dL, shows 16.0 and saves 40', async () => {
    record.lpaUnit = 'nmol/L';
    restore({ draft: { values: { lpa: '40' } }, backfills: {}, meta: { 'new|lpa': { unit: 'nmol/L', typedOn: 'an earlier load' } } });
    const m = matrix();
    expect(m.draft().value).toBe('40');
    m.clickUnit('mg/dL');
    expect(m.draft().value).toBe('16.0');
    await m.leave();
    expect(m.sent(0)[0].values.lpa).toBe(40);
  });

  it('a restored saved column’s empty cell keeps its quantity too', async () => {
    record.lpaUnit = 'nmol/L';
    restore({ draft: { values: {} }, backfills: { '2026-08-15': { lpa: '40' } }, meta: { '2026-08-15|lpa': { unit: 'nmol/L' } } });
    const m = matrix({ rows: history([['ldl', 3.2, '2026-08-15']]) });
    m.clickUnit('mg/dL');
    expect((m.lpa().querySelector('.bt-cell-backfill input') as HTMLInputElement).value).toBe('16.0');
    await m.leave();
    expect(m.sent(0)).toEqual([expect.objectContaining({ date: '2026-08-15', values: { lpa: 40 } })]);
  });

  it('a restored cell typed into on this page is typed by hand: 40 retyped in nmol/L, then mg/dL, saves 100', async () => {
    record.lpaUnit = 'nmol/L';
    restore({ draft: { values: { lpa: '4' } }, backfills: {}, meta: { 'new|lpa': { unit: 'nmol/L' } } });
    const m = matrix();
    typeInto(m.draft(), '40');
    m.clickUnit('mg/dL');
    expect(m.draft().value).toBe('40');
    await m.leave();
    expect(m.sent(0)[0].values.lpa).toBe(100);
  });

  it('other fields’ restored drafts are read as before, in the field’s unit', async () => {
    restore({ draft: { values: { ldl: '124' } }, backfills: {}, meta: {} });
    const m = matrix({ unitSystem: 'conventional' });
    await m.leave();
    expect(m.sent(0)[0].values.ldl).toBeCloseTo(124 / 38.67, 3);
  });
});
