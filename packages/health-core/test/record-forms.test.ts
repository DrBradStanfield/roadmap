import { describe, expect, it } from 'vitest';
import { calculateHealthResults } from '../src/calculations';
import { medicationsToInputs, rawDose } from '../src/mappings';
import { myData } from '../src/record-rows';
import { applyEdit, newRecord, readRecord } from '../../../ios/engine/my-data';
import { metricHistory } from '../../../ios/engine/my-data-forms';
import type { RoadmapFile } from '../src/roadmap-file';
import { supplementSchema } from '../src/upsert-schemas';
import { upsertMedication, upsertSupplement } from '../src/state-edits';
import { SCREENING_TEXT, readScreening } from '../src/input-form';
import { fileScreeningRows } from '../src/file-inputs';
import { screeningsToInputs } from '../src/screening-inputs';
import { NOW, LATER, edited } from '../../../ios/engine/my-data.test-helpers';

describe('forms (AC8)', () => {
  /** A 60-year-old man, 180 cm, NZ units, with an ApoB over target. */
  function man60(...extra: Parameters<typeof applyEdit>[1][]): RoadmapFile {
    return edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
      { kind: 'profile', sex: 'male', birthYear: 1966, birthMonth: 1, height: 180 },
      { kind: 'add', metric: 'apob', value: 1.3, day: '2026-10-01' }, ...extra);
  }

  // US-77: the record's screening questions by age and sex (record-screening-form.ts), as main asks them.
  it('sends the record screening questions by age and sex', () => {
    const man = myData(man60(), NOW);
    expect(man.screenings.flatMap((s) => s.groups.map((g) => g.id))).toEqual(expect.arrayContaining(['colorectal', 'prostate']));
    expect(man.screeningNote).toBeNull();
    expect(myData(man60(), NOW).months.past.at(-1)).toBe('2026-10');
  });

  // US-73 AC19: My health's Supplements topic lists what the person takes and the add control first, under "What you
  // take", then the general cards under their own heading; the add reads "Add a supplement" until one is taken.
  it('lays out the Supplements topic: what you take first, then the cards; the add words follow what is taken', () => {
    const none = myData(man60(), NOW).supplements.layout;
    expect(none).toEqual({ order: ['taking', 'cards'], taking: 'What you take', cards: 'About supplements', add: 'Add a supplement' });
    const taking = edited(man60(), { kind: 'supplement', supplementKey: 'omega3', supplementName: 'Omega-3', doseValue: 1, doseUnit: 'g', status: 'active' });
    expect(myData(taking, NOW).supplements.layout.add).toBe('Add another supplement');
    const stopped = edited(taking, { kind: 'supplement', supplementKey: 'omega3', supplementName: 'Omega-3', doseValue: 1, doseUnit: 'g', status: 'stopped' });
    expect(myData(stopped, NOW).supplements.layout.add, 'a stopped one is not taken').toBe('Add a supplement');
  });

  it('the record screening footer names where schedules come from; the web form keeps its own (Brad 2026-12-10)', () => {
    expect(myData(man60(), NOW).screenings.find((s) => s.id === 'cancer-screening')?.intro)
      .toBe('Schedules follow published guidelines, named on each test. Discuss all screening decisions with your doctor.');
    expect(SCREENING_TEXT.intro).toBe('Screening recommendations based on your age and sex. Discuss all screening decisions with your doctor.');
  });

  // US-77: the plain medicine form, the same for everyone: both sections, every drug, no hint, no escalation question.
  it('asks the plain medicine form: both sections for everyone, no intro, hint or step question; GLP-1 and SGLT2 only', () => {
    for (const file of [newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), man60()]) {
      const data = myData(file, NOW);
      expect(data.medications.map((s) => s.id)).toEqual(['lipid-medications', 'weight-medications']);
      expect(data.medications.map((s) => s.title)).toEqual(['Your cholesterol medications', 'Weight & blood sugar medications']);
      expect(data.medications.map((s) => s.intro)).toEqual(['', '']);
      expect(data.medications.map((s) => s.groups.map((g) => g.id))).toEqual([['statin', 'ezetimibe', 'bempedoic_acid', 'pcsk9i'], ['glp1', 'sglt2i']]);
      const fields = data.medications.flatMap((s) => s.groups.flatMap((g) => g.fields));
      expect(fields.some((f) => 'hint' in f)).toBe(false);
      expect(fields.map((f) => ('key' in f ? f.key : ''))).not.toContain('statin_escalation');
      expect(data.medications[0].groups[0].fields[0]).toMatchObject({ key: 'statin', label: 'Statin' });
    }
  });

  it('US-06 AC38: a recorded Metformin row is editable and saving another medicine preserves it', () => {
    const held = upsertMedication(man60(), { medicationKey: 'metformin', drugName: 'ir_500', doseValue: null, doseUnit: null }, NOW).file;
    const data = myData(held, NOW);
    expect(data.medicines.at(-1)).toMatchObject({ key: 'metformin', summary: 'IR 500mg/day' });
    expect(JSON.stringify(data.medications)).not.toMatch(/metformin/i);
    const before = JSON.stringify(held.medications.find((m) => m.medicationKey === 'metformin'));
    const after = edited(held,
      { kind: 'medicine', key: 'glp1', status: 'taking', drug: 'tirzepatide', dose: 15 },
      { kind: 'medicine', key: 'sglt2i', status: 'notTolerated', drug: null, dose: null });
    const saved = readRecord(JSON.stringify(after), LATER, 'phone');
    expect(JSON.stringify(saved.medications.find((m) => m.medicationKey === 'metformin'))).toBe(before);
    expect(medicationsToInputs(saved.medications, rawDose).metformin).toBe('ir_500');
    expect(metricHistory(saved, 'hba1c', LATER).markers).toEqual(metricHistory(after, 'hba1c', NOW).markers);
    const markers = metricHistory(held, 'hba1c', NOW).markers;
    expect(markers).toHaveLength(1);
    expect(metricHistory(saved, 'hba1c', LATER).markers).toEqual(expect.arrayContaining(markers));
    const cards = (rows: RoadmapFile['medications']) => calculateHealthResults(
      { heightCm: 180, weightKg: 110, sex: 'male', birthYear: 1966 }, 'si', medicationsToInputs(rows, rawDose),
    ).suggestions;
    expect(cards(saved.medications)).toEqual(cards(saved.medications.filter(m => m.medicationKey !== 'metformin')));
    expect(() => edited(held, { kind: 'medicationField', field: 'metformin', value: 'none' })).toThrow();
  });

  it('a medication answer writes the web\'s rows: a statin with its first dose, then its dose question', () => {
    const file = man60({ kind: 'medicationField', field: 'statin', value: 'atorvastatin' });
    expect(file.medications).toEqual([expect.objectContaining({ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' })]);
    expect(myData(file, NOW).medications[0].groups[0].fields.map((f) => ('key' in f ? f.key : ''))).toEqual(['statin', 'statin_dose']);
  });

  it('a new statin dose resets a held escalation answer, the full form\'s rule (record-writes.ts)', () => {
    const on = man60({ kind: 'medicationField', field: 'statin', value: 'atorvastatin' });
    const held = upsertMedication(on, { medicationKey: 'statin_escalation', drugName: 'not_tolerated', doseValue: null, doseUnit: null }, NOW).file;
    const after = edited(held, { kind: 'medicationField', field: 'statin_dose', value: '20' });
    expect(after.medications.find((m) => m.medicationKey === 'statin')).toMatchObject({ doseValue: 20 });
    expect(after.medications.find((m) => m.medicationKey === 'statin_escalation')!.drugName).toBe('not_yet');
  });

  it('refuses a medication question the form does not ask, or an answer it does not offer', () => {
    const file = man60();
    expect(applyEdit(file, { kind: 'medicationField', field: 'statin_escalation', value: 'not_yet' }, NOW)).toMatchObject({ ok: false, reason: 'invalid-value' });
    expect(applyEdit(file, { kind: 'medicationField', field: 'statin', value: 'aspirin' }, NOW)).toMatchObject({ ok: false, reason: 'invalid-value' });
    expect(applyEdit(file, { kind: 'medicationField', field: 'statin_dose', value: '10' }, NOW)).toMatchObject({ ok: false });
    expect(applyEdit(file, { kind: 'medication', medicationKey: 'statin_escalation', drugName: 'not_yet' }, NOW)).toMatchObject({ ok: false, reason: 'invalid-value' });
  });

  // US-07 AC1g: past the upper age the iPhone's form still takes a pending result and a corrected choice.
  it.each([['colorectal', 1948, 'fit_annual'], ['cervical', 1958, 'hpv_every_5yr']] as const)('US-07 AC1g: %s, born %i: "Awaiting results" and a mistaken "Normal" can be changed', (id, birthYear, method) => {
    const answer = (key: string, value: string) => ({ kind: 'screening', key: `${id}_${key}`, value }) as const;
    const file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'female', birthYear, birthMonth: 1, height: 165 });
    expect(applyEdit(file, answer('method', method), NOW)).toMatchObject({ ok: false }); // nothing stored: not asked
    const stored = { ...file, screenings: { ...file.screenings, [`${id}Method`]: method, [`${id}LastDate`]: '2026-04', [`${id}Result`]: 'awaiting' } } as RoadmapFile;
    const after = edited(stored, answer('result', 'normal'), answer('result', 'abnormal'), answer('followup_status', 'scheduled'), answer('method', 'not_yet_started'), answer('method', method));
    expect(after.screenings).toMatchObject({ [`${id}Method`]: method });
    expect(edited(stored, answer('result', 'normal'), answer('result', 'abnormal')).screenings).toMatchObject({ [`${id}Result`]: 'abnormal' });
  });

  it('a screening answer is setScreening, and "not yet started" clears what it closes', () => {
    let file = man60({ kind: 'screening', key: 'colorectal_method', value: 'fit_annual' }, { kind: 'screening', key: 'colorectal_last_date', value: '2025-03' });
    expect(file.screenings).toMatchObject({ colorectalMethod: 'fit_annual', colorectalLastDate: '2025-03' });
    file = edited(file, { kind: 'screening', key: 'colorectal_method', value: 'not_yet_started' });
    expect(file.screenings.colorectalMethod).toBe('not_yet_started');
    expect(file.screenings.colorectalLastDate ?? '').toBe('');
  });

  const smoker = [{ kind: 'screening', key: 'lung_smoking_history', value: 'former_smoker' }, { kind: 'screening', key: 'lung_pack_years', value: '30' }] as const;
  describe.each([['colorectal', 'colorectal_method', 'fit_annual', []], ['lung', 'lung_screening', 'annual_ldct', smoker]] as const)('US-07 AC1j: %s on the iPhone', (id, method, option, before) => {
    const say = (key: string, value: string) => ({ kind: 'screening' as const, key, value });
    const held = (file: RoadmapFile) => ['result', 'followup_status', 'followup_date'].map((k) => readScreening(screeningsToInputs(fileScreeningRows(file.screenings), new Date(NOW)), `${id}_${k}`));

    it('after a newer last screening, abnormal is taken and clears the old follow-up', () => {
      const file = man60(...before, say(method, option), say(`${id}_last_date`, '2019-06'), say(`${id}_result`, 'abnormal'),
        say(`${id}_followup_status`, 'completed'), say(`${id}_followup_date`, '2020-01'), say(`${id}_last_date`, '2026-07'));
      expect(held(file)).toEqual(['abnormal', 'completed', '2020-01']);
      expect(held(edited(file, say(`${id}_result`, 'abnormal')))).toEqual(['abnormal', '', '']);
    });

    it('the follow-up date takes nothing before the last screening month', () => {
      const file = man60(...before, say(method, option), say(`${id}_last_date`, '2025-09'), say(`${id}_result`, 'abnormal'), say(`${id}_followup_status`, 'completed'));
      expect(applyEdit(file, say(`${id}_followup_date`, '2025-08'), NOW)).toMatchObject({ ok: false, reason: 'invalid-value' });
      expect(held(edited(file, say(`${id}_followup_date`, '2025-09')))[2]).toBe('2025-09');
    });
  });

  it('refuses an unknown key, a hidden question, a month out of range and a bad pack-years', () => {
    const file = man60({ kind: 'screening', key: 'lung_smoking_history', value: 'former_smoker' });
    const refused = (key: string, value: string) => expect(applyEdit(file, { kind: 'screening', key, value }, NOW), `${key}=${value}`).toMatchObject({ ok: false });
    refused('colon_vibes', 'yes');
    refused('breast_frequency', 'annual');
    refused('colorectal_method', 'tea_leaves');
    refused('lung_pack_years', '-3');
    for (const value of ['7.55', '200.5', '1,234', '1e1']) refused('lung_pack_years', value);
    expect(edited(file, { kind: 'screening', key: 'lung_pack_years', value: '30' }).screenings.lungPackYears).toBe(30);
    for (const value of ['7.5', '19.9', '20.5']) {
      const saved = edited(file, { kind: 'screening', key: 'lung_pack_years', value });
      expect(saved.screenings.lungPackYears).toBe(Number(value));
      const lung = myData(saved, NOW).screenings.flatMap((s) => s.groups).find((g) => g.id === 'lung')!.fields;
      expect(lung.map((f) => ('key' in f ? [f.key, 'value' in f && f.value] : []))).toEqual([
        ['lung_smoking_history', 'former_smoker'], ['lung_pack_years', value], ...(value === '20.5' ? [['lung_screening', '']] : [])]);
    }
    const dated = man60({ kind: 'screening', key: 'colorectal_method', value: 'fit_annual' });
    expect(applyEdit(dated, { kind: 'screening', key: 'colorectal_last_date', value: '2027-01' }, NOW)).toMatchObject({ ok: false });
    expect(applyEdit(dated, { kind: 'screening', key: 'colorectal_last_date', value: '2026-13' }, NOW)).toMatchObject({ ok: false });
  });

  it('a PSA saves as a measurement and shows on the PSA row', () => {
    const file = man60({ kind: 'screening', key: 'prostate_discussion', value: 'will_screen' }, { kind: 'add', metric: 'psa', value: 1.2, day: '2026-10-02' });
    const data = myData(file, NOW);
    expect(data.psa.latest).toMatchObject({ value: '1.2', day: '2026-10-02' });
  });

  it('US-06 AC18 (Brad 2026-11-12, turned round): a PSA of 3.96 reads 3.96, as the web, not 4.0', () => {
    const psa = (value: number) => myData(man60({ kind: 'screening', key: 'prostate_discussion', value: 'will_screen' },
      { kind: 'add', metric: 'psa', value, day: '2026-10-02' }), NOW).psa.latest?.value;
    expect(psa(3.96)).toBe('3.96');
    expect([psa(6.53), psa(4.0), psa(4.04)]).toEqual(['6.5', '4.0', '4.0']);
    // The PSA page's history rows (and its headline) print the same (adversary R1).
    const file = man60({ kind: 'screening', key: 'prostate_discussion', value: 'will_screen' },
      { kind: 'add', metric: 'psa', value: 3.96, day: '2026-10-02' }, { kind: 'add', metric: 'psa', value: 6.53, day: '2026-09-02' });
    expect(metricHistory(file, 'psa', NOW).rows.map((r) => r.value)).toEqual(['3.96', '6.5']);
  });

  // US-06 AC1a: accepted names must produce keys accepted by the real native writer.
  it.each([93, 100])('saves long native names and collisions without losing identity (%i characters)', length => {
    const name = 'a'.repeat(length);
    const other = length === 93 ? name + '+' : 'a'.repeat(99) + 'b';
    let file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'customSupplement', name });
    const original = file.supplements[0];
    const history = [...file.supplementHistory];
    const added = applyEdit(file, { kind: 'customSupplement', name: other }, LATER);
    expect(added).toMatchObject({ ok: true });
    if (!added.ok) throw new Error(added.message);
    file = added.file;
    expect(file.supplements).toHaveLength(2);
    expect(file.supplements[0]).toEqual(original);
    expect(file.supplementHistory.slice(0, history.length)).toEqual(history);
    expect(new Set(file.supplements.map(s => s.supplementKey)).size).toBe(2);
    for (const row of file.supplements) {
      expect(row.supplementKey.length).toBeLessThanOrEqual(100);
      expect(supplementSchema.shape.supplementKey.safeParse(row.supplementKey).success).toBe(true);
    }
    const second = file.supplements[1];
    file = edited(readRecord(JSON.stringify(file), LATER, 'phone'), {
      kind: 'supplement', supplementKey: second.supplementKey, supplementName: second.supplementName,
      doseValue: 2, doseUnit: 'g', status: 'active',
    });
    expect(file.supplements[0]).toEqual(original);
    expect(file.supplements[1]).toMatchObject({ id: second.id, supplementKey: second.supplementKey, doseValue: 2 });
    expect(file.supplementHistory.at(-1)).toMatchObject({ supplementKey: second.supplementKey, changeType: 'dose_changed' });
    const readded = edited(file, { kind: 'customSupplement', name: name.toUpperCase() });
    expect(readded.supplements).toHaveLength(2);
    expect(readded.supplements[0]).toMatchObject({ id: original.id, supplementKey: original.supplementKey, startedAt: original.startedAt });
    expect(readded.supplements[1]).toEqual(file.supplements[1]);
    expect(readded.supplementHistory.slice(0, file.supplementHistory.length)).toEqual(file.supplementHistory);
  });

  it('reuses the stored 100-character name at a truncation boundary (US-06 AC1a)', () => {
    const name = 'Taurine' + ' '.repeat(93) + 'x';
    let file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'customSupplement', name });
    const original = file.supplements[0];
    file = edited(file, { kind: 'customSupplement', name: name.toUpperCase() });
    expect(file.supplements).toHaveLength(1);
    expect(file.supplements[0]).toMatchObject({ id: original.id, supplementKey: original.supplementKey, startedAt: original.startedAt });
  });

  // US-06 AC1a / US-25 AC8: the actual typed-name command must preserve identities.
  it('keeps normalized collisions distinct through native form add, stop, reload and restart', () => {
    let file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
      { kind: 'customSupplement', name: 'alanine+' });
    file = edited(file, { kind: 'supplement', supplementKey: 'custom_alanine', supplementName: 'alanine+', doseValue: 3, doseUnit: 'g', status: 'active' });
    const original = file.supplements[0];
    file = edited(file, { kind: 'customSupplement', name: 'alanine' });
    expect(file.supplements).toHaveLength(2);
    expect(file.supplements[0]).toEqual(original);
    expect(file.supplements[1]).toMatchObject({ supplementKey: 'custom_alanine_2', supplementName: 'alanine' });
    file = edited(file, { kind: 'supplement', supplementKey: original.supplementKey, supplementName: original.supplementName, doseValue: 3, doseUnit: 'g', status: 'stopped' });
    const history = file.supplementHistory;
    // A fresh engine invocation receives the serialized record, not a helper fixture.
    file = edited(JSON.parse(JSON.stringify(file)) as RoadmapFile, { kind: 'customSupplement', name: '  ALANINE+  ' });
    expect(file.supplements).toHaveLength(2);
    expect(file.supplements[0]).toMatchObject({ id: original.id, supplementKey: original.supplementKey, startedAt: original.startedAt, status: 'active' });
    expect(file.supplementHistory.slice(0, history.length)).toEqual(history);
    expect(file.supplementHistory.at(-1)).toMatchObject({ supplementKey: original.supplementKey, changeType: 'started' });
    const count = file.supplementHistory.length;
    file = edited(file, { kind: 'customSupplement', name: 'ALANINE+' });
    expect(file.supplements).toHaveLength(2);
    expect(file.supplementHistory).toHaveLength(count);
    expect(myData(file, NOW).supplements.active.map(s => s.key)).toEqual(['custom_alanine', 'custom_alanine_2']);
  });

  // US-06 AC1a: an older browser record can hold a custom key over 100 characters.
  it('restarts a legacy overlong custom key through the native add, and still refuses a new one', () => {
    const key = 'custom_' + 'a'.repeat(100);
    const row = { supplementKey: key, supplementName: 'A'.repeat(100), doseValue: 1, doseUnit: 'g' };
    let legacy = upsertSupplement(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { ...row, status: 'active' }, NOW).file;
    legacy = upsertSupplement(legacy, { ...row, status: 'stopped' }, NOW).file;
    const file = readRecord(JSON.stringify(legacy), LATER, 'phone');
    const restarted = applyEdit(file, { kind: 'customSupplement', name: 'a'.repeat(100) }, LATER);
    if (!restarted.ok) throw new Error(restarted.message);
    expect(restarted.file.supplements).toEqual([expect.objectContaining({ id: legacy.supplements[0].id, supplementKey: key, status: 'active' })]);
    expect(restarted.file.supplementHistory.at(-1)).toMatchObject({ supplementKey: key, changeType: 'started' });
    expect(applyEdit(restarted.file, { kind: 'supplement', ...row, doseValue: 2, status: 'active' }, LATER)).toMatchObject({ ok: true });
    expect(applyEdit(file, { kind: 'supplement', ...row, supplementKey: 'custom_' + 'b'.repeat(100), status: 'active' }, LATER))
      .toMatchObject({ ok: false, reason: 'invalid-value' });
  });

  // US-06 AC1a: a restart keeps the row's stored spelling.
  it('restarts a stopped row under its stored name, spaces and case kept', () => {
    const row = { supplementKey: 'custom_taurine', supplementName: 'Taurine ', doseValue: 1, doseUnit: 'g' };
    let file = upsertSupplement(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { ...row, status: 'active' }, NOW).file;
    file = upsertSupplement(file, { ...row, status: 'stopped' }, NOW).file;
    file = edited(readRecord(JSON.stringify(file), LATER, 'phone'), { kind: 'customSupplement', name: 'TAURINE' });
    expect(file.supplements).toEqual([expect.objectContaining({ supplementKey: 'custom_taurine', supplementName: 'Taurine ', status: 'active' })]);
    expect(file.supplementHistory.at(-1)).toMatchObject({ supplementName: 'Taurine ', changeType: 'started' });
  });

  // US-06 AC1a: re-adding a name already taken keeps its dose and writes no history.
  it('keeps the dose when an active name is added again', () => {
    let file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'customSupplement', name: 'Taurine' });
    file = edited(file, { kind: 'supplement', supplementKey: 'custom_taurine', supplementName: 'Taurine', doseValue: 2, doseUnit: 'g', status: 'active' });
    const again = edited(file, { kind: 'customSupplement', name: ' taurine ' });
    expect(again.supplements).toEqual(file.supplements);
    expect(again.supplementHistory).toEqual(file.supplementHistory);
  });

  it('lists supplements: quick-add first, a typed one keyed by the web\'s rule, a stopped one kept', () => {
    let file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    expect(myData(file, NOW).supplements.choices.slice(0, 2)).toEqual([
      { key: 'microvitamin', name: 'Daily multivitamin-mineral', featured: true, dose: 1, unit: 'serving' },
      { key: 'creatine', name: 'Creatine', featured: true, dose: 5, unit: 'g' },
    ]);
    file = edited(file, { kind: 'customSupplement', name: '  Lion\'s Mane ' });
    expect(file.supplements[0]).toMatchObject({ supplementKey: 'custom_lion_s_mane', supplementName: 'Lion\'s Mane', status: 'active' });
    file = edited(file, { kind: 'supplement', supplementKey: 'custom_lion_s_mane', supplementName: 'Lion\'s Mane', status: 'stopped' });
    const view = myData(file, NOW).supplements;
    expect(view.active).toEqual([]);
    expect(view.stopped.map((s) => s.key)).toEqual(['custom_lion_s_mane']);
  });
});
