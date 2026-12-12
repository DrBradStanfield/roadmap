// US-25 AC8, US-06: the form's medication, screening and supplement questions
// as data, shared by the web form and the iPhone app.
import { describe, expect, it } from 'vitest';
import {
  customSupplementAdd, customSupplementKey, customSupplementMatch, screeningForm, screeningMonths, screeningWrites, supplementTaken,
  type FormField, type FormSection,
} from './input-form';
import { medicationForm, medicationWrites, type MedicationBasis } from './medication-form';
import { LIPID_MEDS_IN_STEPS } from './suggestions';
import type { MedicationInputs, ScreeningInputs } from './types';

// US-06 AC1a: additions share identity rules without changing explicit keyed edits.
const customSupplementAddKey = (name: string, rows: Parameters<typeof customSupplementAdd>[1]) => customSupplementAdd(name, rows).supplementKey;

describe('customSupplementAdd', () => {
  it('restarts under the stored spelling, and names a new row as typed (US-06 AC1a)', () => {
    const rows = [{ supplementKey: 'custom_taurine', supplementName: 'Taurine ', status: 'stopped' }];
    expect(customSupplementAdd('  TAURINE ', rows)).toEqual({ supplementKey: 'custom_taurine', supplementName: 'Taurine ' });
    expect(customSupplementAdd('  Glycine ', rows)).toEqual({ supplementKey: 'custom_glycine', supplementName: 'Glycine' });
  });

  it('picks the most recently changed of several stopped same-name rows (US-06 AC1a)', () => {
    const older = { supplementKey: 'custom_taurine', supplementName: 'Taurine', status: 'stopped', updatedAt: '2026-01-01T00:00:00.000Z' };
    const newer = { supplementKey: 'custom_taurine_2', supplementName: 'taurine', status: 'stopped', updatedAt: '2026-05-01T00:00:00.000Z' };
    // Typed as neither row is stored (AC31 picks a row stored exactly as typed first).
    expect(customSupplementMatch('TAURINE', [older, newer])).toBe(newer);
    expect(customSupplementMatch('TAURINE', [newer, older])).toBe(newer);
    const active = { ...older, status: 'active' };
    expect(customSupplementMatch('Taurine', [active, newer])).toBe(active);
  });

  it('picks the newest by instant, not by how the stamp is spelled (US-06 AC1a)', () => {
    // 23:00+13:00 is 10:00 UTC: it sorts after 11:00Z as text but is the older change.
    const older = { supplementKey: 'custom_taurine', supplementName: 'Taurine', status: 'stopped', updatedAt: '2026-10-22T23:00:00+13:00' };
    const newer = { supplementKey: 'custom_taurine_2', supplementName: 'Taurine', status: 'stopped', updatedAt: '2026-10-22T11:00:00Z' };
    expect(customSupplementMatch('Taurine', [older, newer])).toBe(newer);
    expect(customSupplementMatch('Taurine', [newer, older])).toBe(newer);
    const unstamped = { ...older, updatedAt: undefined };
    expect(customSupplementMatch('Taurine', [unstamped, newer])).toBe(newer);
  });

  it.each(['active', 'stopped'] as const)('reuses a case-insensitive stored name on an arbitrary legacy key (%s)', status => {
    const rows = [{ supplementKey: 'custom_old_7', supplementName: 'Taurine', status }];
    expect(customSupplementAddKey('  TAURINE  ', rows)).toBe('custom_old_7');
    expect(rows).toEqual([{ supplementKey: 'custom_old_7', supplementName: 'Taurine', status }]);
  });

  it.each(['active', 'stopped'] as const)('trims the stored name too, without rewriting it (US-06 AC1a, %s)', status => {
    const rows = [{ supplementKey: 'custom_taurine', supplementName: 'Taurine ', status }];
    expect(customSupplementAddKey('TAURINE', rows)).toBe('custom_taurine');
    expect(rows).toEqual([{ supplementKey: 'custom_taurine', supplementName: 'Taurine ', status }]);
  });

  it('prefers an active row when old data has the same name on two keys (US-06 AC1a)', () => {
    const rows = [
      { supplementKey: 'custom_taurine', supplementName: 'Taurine', status: 'stopped' },
      { supplementKey: 'custom_taurine_2', supplementName: 'taurine', status: 'active' },
    ];
    expect(customSupplementAddKey('Taurine', rows)).toBe('custom_taurine_2');
    expect(customSupplementMatch('Taurine', rows)).toBe(rows[1]);
    expect(customSupplementMatch('Taurine', rows.slice(0, 1))).toBe(rows[0]);
    expect(customSupplementMatch('Glycine', rows)).toBeUndefined();
  });

  it('reserves stopped different names and takes the first unoccupied suffix gap', () => {
    const rows = [
      { supplementKey: 'custom_alanine', supplementName: 'β-alanine', status: 'stopped' },
      { supplementKey: 'custom_alanine_2', supplementName: 'alanine 2', status: 'active' },
      { supplementKey: 'custom_alanine_4', supplementName: 'alanine 4', status: 'active' },
    ];
    expect(customSupplementAddKey('alanine', rows)).toBe('custom_alanine_3');
    expect(customSupplementAddKey('β-ALANINE', rows)).toBe('custom_alanine');
    expect(customSupplementKey('alanine')).toBe('custom_alanine');
    expect(customSupplementKey('β-alanine')).toBe('custom_alanine');
  });

  it('compares the actual truncated stored name without truncating legacy longer names', () => {
    const name = 'Taurine' + ' '.repeat(93) + 'x';
    const stored = name.trim().slice(0, 100);
    expect(customSupplementAddKey(name.toUpperCase(), [{ supplementKey: 'custom_legacy', supplementName: stored }])).toBe('custom_legacy');
    expect(customSupplementAddKey(name, [{ supplementKey: 'custom_taurine', supplementName: name }])).toBe('custom_taurine_2');
    expect(customSupplementAddKey('  Lion\'s Mane  ', [])).toBe('custom_lion_s_mane');
  });

  it.each([['Straße Tonic', 'STRASSE TONIC'], ['Crème', 'crème'], ['Crème', 'CRÈME'], ['Taurine', 'tAURINE']])(
    'a stopped %s typed as %s names that row, so the add reuses its key and spelling (US-06 AC31)', (stored, typed) => {
      const rows = [{ supplementKey: 'custom_legacy', supplementName: stored, status: 'stopped' }];
      expect(customSupplementAdd(typed, rows)).toEqual({ supplementKey: 'custom_legacy', supplementName: stored });
    });

  it('an active row named by the same key is the match over a stopped one, and accents still count (US-06 AC31)', () => {
    const rows = [
      { supplementKey: 'custom_old', supplementName: 'Straße Tonic', status: 'stopped' },
      { supplementKey: 'custom_strasse_tonic', supplementName: 'Strasse Tonic', status: 'active' },
    ];
    expect(customSupplementMatch('STRASSE TONIC', rows)?.supplementKey).toBe('custom_strasse_tonic');
    expect(supplementTaken('straße tonic', rows)).toBe(true);
    expect(customSupplementMatch('Creme', [{ supplementKey: 'custom_cr_me', supplementName: 'Crème', status: 'stopped' }])).toBeUndefined();
  });

  it('among stopped rows with one key, the one stored exactly as typed wins, then the latest changed (US-06 AC31)', () => {
    const rows = [
      { supplementKey: 'custom_stra_e_tonic', supplementName: 'Straße Tonic', status: 'stopped', updatedAt: '2026-01-01T00:00:00.000Z' },
      { supplementKey: 'custom_strasse_tonic', supplementName: 'STRASSE TONIC', status: 'stopped', updatedAt: '2026-02-01T00:00:00.000Z' },
    ];
    expect(customSupplementMatch(' Straße Tonic ', rows)?.supplementKey).toBe('custom_stra_e_tonic');
    expect(customSupplementMatch('STRASSE TONIC', rows)?.supplementKey).toBe('custom_strasse_tonic');
    expect(customSupplementMatch('strasse tonic', rows)?.supplementKey).toBe('custom_strasse_tonic');
    expect(customSupplementMatch('strasse tonic', [...rows].reverse().map((r, i) => ({ ...r, updatedAt: `2026-0${i + 1}-01T00:00:00.000Z` })))?.supplementKey).toBe('custom_stra_e_tonic');
  });

  it('stores a new name cut at 100 code points, an emoji kept whole or left out, as the iPhone sends it (US-06 AC31)', () => {
    expect(customSupplementAdd(`${'a'.repeat(98)}\u{1F44D}\u{1F44D}`, []).supplementName).toBe(`${'a'.repeat(98)}\u{1F44D}\u{1F44D}`);
    expect(customSupplementAdd(`${'a'.repeat(99)}\u{1F44D}\u{1F44D}`, []).supplementName).toBe(`${'a'.repeat(99)}\u{1F44D}`);
    expect(customSupplementAdd(`${'a'.repeat(99)} b`, []).supplementName, 'trimmed after the cut').toBe('a'.repeat(99));
    expect(customSupplementAdd(`${'a'.repeat(99)}e\u0301`, []).supplementName, 'never between a letter and its accent').toBe('a'.repeat(99));
    const kept = `${'b'.repeat(99)}\u{1F44D}`;
    expect(customSupplementMatch(`${kept}\u{1F44D}`, [{ supplementKey: 'custom_b', supplementName: kept }])?.supplementKey).toBe('custom_b');
  });

  it.each([90, 91, 92])('reserves suffix space at the 99/100/101-character candidate boundary (%i letters)', length => {
    const name = 'a'.repeat(length);
    const base = customSupplementKey(name);
    const rows = [{ supplementKey: base, supplementName: name + '+' }];
    expect(customSupplementAddKey(name, rows)).toBe(`${base.slice(0, 98)}_2`);
  });

  it('bounds a new key for the full accepted 100-character name', () => {
    expect(customSupplementAddKey('a'.repeat(100), [])).toBe('custom_' + 'a'.repeat(93));
  });

  it('checks truncated suffixes against all rows and takes the first gap', () => {
    const name = 'a'.repeat(100);
    const base = 'custom_' + 'a'.repeat(93);
    const rows = [
      { supplementKey: base, supplementName: 'a'.repeat(99) + 'b' },
      { supplementKey: base.slice(0, 98) + '_2', supplementName: 'occupied two' },
      { supplementKey: base.slice(0, 98) + '_4', supplementName: 'occupied four' },
    ];
    expect(customSupplementAddKey(name, rows)).toBe(base.slice(0, 98) + '_3');
    for (let suffix = 3; suffix <= 9; suffix++) rows.push({ supplementKey: base.slice(0, 98) + '_' + suffix, supplementName: `occupied ${suffix}` });
    rows.push({ supplementKey: base.slice(0, 97) + '_10', supplementName: 'occupied ten' });
    expect(customSupplementAddKey(name, rows)).toBe(base.slice(0, 97) + '_11');
  });

  it('returns a matched legacy overlong key byte-for-byte without rewriting it', () => {
    const key = 'custom_' + 'a'.repeat(100);
    const rows = [{ supplementKey: key, supplementName: 'a'.repeat(100) }];
    expect(customSupplementAddKey('A'.repeat(100), rows)).toBe(key);
    expect(rows).toEqual([{ supplementKey: key, supplementName: 'a'.repeat(100) }]);
  });

  it('does not rewrite or deduplicate previously duplicated histories', () => {
    const rows = [
      { supplementKey: 'custom_taurine_2', supplementName: 'Taurine' },
      { supplementKey: 'custom_taurine', supplementName: 'Taurine' },
    ];
    expect(customSupplementAddKey('Taurine', rows)).toBe('custom_taurine_2');
    expect(rows.map(s => s.supplementKey)).toEqual(['custom_taurine_2', 'custom_taurine']);
  });
});

const keys = (sections: FormSection[]) => sections.flatMap((s) => s.groups.flatMap((g) => g.fields.map((f) => ('key' in f ? f.key : f.metric))));
const field = (sections: FormSection[], key: string) =>
  sections.flatMap((s) => s.groups.flatMap((g) => g.fields)).find((f) => 'key' in f && f.key === key) as Extract<FormField, { key: string }> & { options?: { value: string; label: string; disabled?: boolean }[]; hint?: string };

const flat: MedicationBasis = {
  lipidMarker: null, weightMedTrigger: { on: false, reasons: [] }, bmi: 24, hasLipidInput: true, hasWeightInput: true, unitFor: () => 'si',
};
const elevated: MedicationBasis = {
  ...flat, lipidMarker: { kind: 'apoB', label: 'ApoB', value: 1.2, target: 0.8, elevated: true },
  weightMedTrigger: { on: true, reasons: ['an HbA1c in the prediabetes range'] }, bmi: 31,
};

describe('screeningForm', () => {
  it('shows nothing without the plan\'s age', () => {
    expect(screeningForm(undefined, 'female', {})).toEqual([]);
  });

  it('asks a 30-year-old woman about cervical screening only', () => {
    const form = screeningForm(30, 'female', {});
    expect(form.map((s) => s.id)).toEqual(['cancer-screening']);
    expect(form[0].groups.map((g) => g.id)).toEqual(['cervical']);
    expect(keys(form)).toEqual(['cervical_method']);
  });

  it('asks a 59-year-old man about colorectal, lung and prostate, no bone density (men from 60: US-07 AC22)', () => {
    const form = screeningForm(59, 'male', {});
    expect(form[0].groups.map((g) => g.id)).toEqual(['colorectal', 'lung', 'prostate']);
    expect(form.some((s) => s.id === 'bone-density')).toBe(false);
  });

  it('adds bone density for a woman of 50 and the web\'s notes by age', () => {
    const form = screeningForm(50, 'female', {});
    expect(form.map((s) => s.id)).toEqual(['cancer-screening', 'bone-density']);
    expect(form[0].groups.find((g) => g.id === 'breast')!.notes).toEqual(['Annual mammograms are recommended at your age (45–54).']);
    expect(screeningForm(40, 'male', {})[0].groups[0].notes[0]).toMatch(/^The American Cancer Society starts screening at 45 for people at average risk\. Starting at 35 is Dr Brad's recommendation/); // US-07 AC1h, AC27
  });

  it('opens the date, result and follow-up as each is answered', () => {
    const scr: ScreeningInputs = { colorectalMethod: 'fit_annual' };
    expect(keys(screeningForm(50, 'male', scr))).toContain('colorectal_last_date');
    expect(keys(screeningForm(50, 'male', scr))).not.toContain('colorectal_result');
    const done = { ...scr, colorectalLastDate: '2025-03', colorectalResult: 'abnormal', colorectalFollowupStatus: 'scheduled' } as ScreeningInputs;
    const form = screeningForm(50, 'male', done);
    expect(field(form, 'colorectal_followup_status').label).toBe('Colonoscopy status');
    expect(field(form, 'colorectal_followup_date')).toMatchObject({ kind: 'month', label: 'When is the colonoscopy scheduled?', when: 'future' });
  });

  it('US-07 AC1j: the colorectal result shows blank, its follow-up hidden, only for abnormal with a last month later than the follow-up month', () => {
    const old = { colorectalMethod: 'fit_annual', colorectalLastDate: '2019-06', colorectalResult: 'abnormal', colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2020-01' } as ScreeningInputs;
    const shown = (scr: ScreeningInputs) => keys(screeningForm(60, 'male', scr)).filter((k) => k.startsWith('colorectal_')).map((k) => [k, (field(screeningForm(60, 'male', scr), k) as { value?: string }).value]);
    expect(shown({ ...old, colorectalLastDate: '2020-02' })).toEqual([['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2020-02'], ['colorectal_result', '']]);
    for (const scr of [old, { ...old, colorectalLastDate: '2020-01' }, { ...old, colorectalLastDate: '2026-07', colorectalFollowupDate: undefined }]) {
      expect(field(screeningForm(60, 'male', scr), 'colorectal_result'), JSON.stringify(scr)).toMatchObject({ value: 'abnormal' });
      expect(keys(screeningForm(60, 'male', scr)), JSON.stringify(scr)).toContain('colorectal_followup_status');
    }
    expect(field(screeningForm(60, 'male', { ...old, colorectalLastDate: '2026-07', colorectalResult: 'normal' }), 'colorectal_result')).toMatchObject({ value: 'normal' });
    // Breast and cervical: a newer last date shows the stored result and its follow-up.
    const female = { breastFrequency: 'annual', breastLastDate: '2026-03', breastResult: 'abnormal', breastFollowupStatus: 'completed', breastFollowupDate: '2024-01',
      cervicalMethod: 'hpv_every_5yr', cervicalLastDate: '2026-03', cervicalResult: 'abnormal', cervicalFollowupStatus: 'completed', cervicalFollowupDate: '2024-01' } as ScreeningInputs;
    const form = screeningForm(50, 'female', female);
    for (const t of ['breast', 'cervical']) {
      expect(field(form, `${t}_result`), t).toMatchObject({ value: 'abnormal' });
      expect(keys(form), t).toContain(`${t}_followup_date`);
    }
  });

  it('US-07 AC1j: the colorectal follow-up date never goes before the last screening: its field carries min = that month', () => {
    const done = { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-11', colorectalResult: 'abnormal', colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2026-02' } as ScreeningInputs;
    const date = (scr: ScreeningInputs) => field(screeningForm(60, 'male', scr), 'colorectal_followup_date') as { min?: string };
    expect(date(done).min).toBe('2025-11');
    expect(date({ ...done, colorectalLastDate: '2025-09-14' }).min).toBe('2025-09');
    expect(date({ ...done, colorectalFollowupStatus: 'scheduled', colorectalFollowupDate: '2027-01' }).min).toBe('2025-11');
    // No last date: no result question, so no follow-up date and no bound.
    expect(date({ ...done, colorectalLastDate: undefined })).toBeUndefined();
    // Every other date field: no min.
    const female = { breastFrequency: 'annual', breastLastDate: '2026-03', breastResult: 'abnormal', breastFollowupStatus: 'completed', breastFollowupDate: '2024-01',
      cervicalMethod: 'hpv_every_5yr', cervicalLastDate: '2026-03', cervicalResult: 'abnormal', cervicalFollowupStatus: 'completed', cervicalFollowupDate: '2024-01',
      dexaScreening: 'dexa_scan', dexaLastDate: '2025-01', dexaResult: 'osteoporosis', dexaFollowupStatus: 'completed', dexaFollowupDate: '2025-02' } as ScreeningInputs;
    const months = [...screeningForm(60, 'female', female), ...screeningForm(60, 'male', done)].flatMap((s) => s.groups.flatMap((g) => g.fields)).filter((f) => f.kind === 'month');
    expect(months.filter((f) => 'min' in f).map((f) => f.key)).toEqual(['colorectal_followup_date']);
    expect(months.map((f) => f.key)).toEqual(expect.arrayContaining(['breast_followup_date', 'cervical_followup_date', 'dexa_followup_date', 'colorectal_last_date']));
  });

  it('asks for PSA as a measurement once a man will screen', () => {
    const form = screeningForm(55, 'male', { prostateDiscussion: 'will_screen' });
    expect(form[0].groups.find((g) => g.id === 'prostate')!.fields[1]).toMatchObject({ kind: 'measurement', metric: 'psa', label: 'PSA (ng/mL)' });
  });

  it('opens lung screening at 20 pack-years', () => {
    expect(keys(screeningForm(60, 'male', { lungSmokingHistory: 'former_smoker', lungPackYears: 19 }))).not.toContain('lung_screening');
    expect(keys(screeningForm(60, 'male', { lungSmokingHistory: 'former_smoker', lungPackYears: 20 }))).toContain('lung_screening');
  });

  it('US-07 AC1g: past 80 the lung questions show for an abnormal CT or any stored LDCT answer, so the follow-up can be closed (Brad 2026-11-03)', () => {
    const abnormal = { lungSmokingHistory: 'former_smoker', lungPackYears: 25, lungScreening: 'annual_ldct', lungLastDate: '2025-01', lungResult: 'abnormal' } as ScreeningInputs;
    expect(keys(screeningForm(81, 'male', abnormal)).filter((k) => k.startsWith('lung_'))).toEqual(
      ['lung_smoking_history', 'lung_pack_years', 'lung_screening', 'lung_last_date', 'lung_result', 'lung_followup_status']);
    // Review of commit 5, R2: past 80 a stored LDCT answer keeps the group, so a result changed to normal (or
    // "Not yet started") can be put back; with no lung answer past 80 there is no group.
    expect(keys(screeningForm(81, 'male', { ...abnormal, lungResult: 'normal' }))).toContain('lung_result');
    expect(keys(screeningForm(81, 'male', { lungSmokingHistory: 'former_smoker', lungPackYears: 25, lungScreening: 'not_yet_started' }))).toContain('lung_screening');
    expect(keys(screeningForm(81, 'male', { lungSmokingHistory: 'former_smoker', lungPackYears: 25 })).filter((k) => k.startsWith('lung_'))).toEqual([]);
  });

  it('US-07 AC1f: below 20 pack-years, recorded LDCT data keeps its questions so the follow-up can be closed', () => {
    const abnormal = { lungSmokingHistory: 'former_smoker', lungPackYears: 15, lungScreening: 'annual_ldct', lungLastDate: '2025-01', lungResult: 'abnormal' } as ScreeningInputs;
    expect(keys(screeningForm(60, 'male', abnormal)).filter((k) => k.startsWith('lung_'))).toEqual(
      ['lung_smoking_history', 'lung_pack_years', 'lung_screening', 'lung_last_date', 'lung_result', 'lung_followup_status']);
    // No lung data: the start question stays gated at 20.
    expect(keys(screeningForm(60, 'male', { lungSmokingHistory: 'former_smoker', lungPackYears: 15 }))).not.toContain('lung_screening');
    // Review R4: "Not yet started" clears the chain but keeps the question, so LDCT can be picked again.
    expect(keys(screeningForm(60, 'male', { lungSmokingHistory: 'former_smoker', lungPackYears: 15, lungScreening: 'not_yet_started' }))).toContain('lung_screening');
  });

  it('US-07 AC1k: from 86 with no sex, the cancer section shows only when one of its groups does (Brad 2026-11-12, D9)', () => {
    expect(screeningForm(86, undefined, {})).toEqual([]);
    expect(screeningForm(95, undefined, {})).toEqual([]);
    // The neighbours keep it: 85 with no sex (colorectal's last year), 86 with a sex, and past 80 with a stored LDCT answer.
    expect(screeningForm(85, undefined, {})[0].groups.map((g) => g.id)).toEqual(['colorectal']);
    expect(screeningForm(86, 'male', {})[0].groups.map((g) => g.id)).toEqual(['prostate']);
    expect(screeningForm(86, 'female', {})[0].groups.map((g) => g.id)).toEqual(['breast', 'cervical', 'endometrial']);
    const ldct = { lungSmokingHistory: 'former_smoker', lungPackYears: 25, lungScreening: 'annual_ldct' } as ScreeningInputs;
    expect(screeningForm(86, undefined, ldct)[0].groups.map((g) => g.id)).toEqual(['lung']);
    // At every age and sex the section is never empty, and shows exactly from its first group's age (cervical 25 for a
    // woman, colorectal 35 otherwise); with no sex it ends after colorectal's 85, unless the LDCT answer keeps lung.
    // The web draws the section the form holds (US-30 AC14), so it draws no empty section either.
    for (const scr of [{}, ldct]) {
      for (const sex of ['male', 'female', undefined]) {
        for (let age = 0; age <= 110; age++) {
          const cancer = screeningForm(age, sex, scr).find((s) => s.id === 'cancer-screening');
          expect(cancer?.groups.length ?? 1, `${age} ${sex}`).toBeGreaterThan(0);
          const shows = age >= (sex === 'female' ? 25 : 35) && (sex !== undefined || scr === ldct || age <= 85);
          expect(!!cancer, `${age} ${sex}`).toBe(shows);
        }
      }
    }
  });
});

describe('screeningWrites', () => {
  it('"Not yet started" clears the date and the result chain that hold values', () => {
    const scr = { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-03', colorectalResult: 'normal' } as ScreeningInputs;
    expect(screeningWrites(scr, 'colorectal_method', 'not_yet_started')).toEqual([
      ['colorectal_method', 'not_yet_started'], ['colorectal_last_date', ''], ['colorectal_result', ''],
    ]);
  });

  it('a normal result clears the follow-up; never smoked clears the lung chain', () => {
    const scr = { breastResult: 'abnormal', breastFollowupStatus: 'scheduled', breastFollowupDate: '2027-01' } as ScreeningInputs;
    expect(screeningWrites(scr, 'breast_result', 'normal')).toEqual([['breast_result', 'normal'], ['breast_followup_status', ''], ['breast_followup_date', '']]);
    const lung = { lungSmokingHistory: 'current_smoker', lungPackYears: 30, lungScreening: 'annual_ldct' } as ScreeningInputs;
    expect(screeningWrites(lung, 'lung_smoking_history', 'never_smoked')).toEqual([
      ['lung_smoking_history', 'never_smoked'], ['lung_pack_years', ''], ['lung_screening', ''],
    ]);
  });

  it('DEXA other than osteoporosis clears its review', () => {
    const scr = { dexaResult: 'osteoporosis', dexaFollowupStatus: 'completed', dexaFollowupDate: '2025-01' } as ScreeningInputs;
    expect(screeningWrites(scr, 'dexa_result', 'osteopenia')).toEqual([['dexa_result', 'osteopenia'], ['dexa_followup_status', ''], ['dexa_followup_date', '']]);
  });
});

// Behaviours the screening golden does not pin, kept by A2-1 step 3 (US-06 AC5: the screening and
// bone-density sections; US-06 AC15: the PSA question). Each was proven to bite by breaking the code.
describe('screening gates the golden misses', () => {
  const ids = (scr: ScreeningInputs, age: number, sex: string) => keys(screeningForm(age, sex, scr));

  it('US-06 AC5: DEXA\'s follow-up shows on osteoporosis before the scan has a date', () => {
    const scr = { dexaScreening: 'dexa_scan', dexaResult: 'osteoporosis' } as ScreeningInputs;
    expect(ids(scr, 60, 'female').filter((k) => k.startsWith('dexa_'))).toEqual(['dexa_screening', 'dexa_last_date', 'dexa_followup_status']);
    expect(ids({ ...scr, dexaFollowupStatus: 'scheduled' }, 60, 'female')).toContain('dexa_followup_date');
  });

  it('US-06 AC5: each row opens its date question on its own rule', () => {
    const opens = (scr: ScreeningInputs, age: number, sex: string, dateKey: string) => ids(scr, age, sex).includes(dateKey);
    const smoker = { lungSmokingHistory: 'former_smoker', lungPackYears: 25 } as ScreeningInputs;
    // Lung and DEXA open only on their one method: an out-of-list value keeps the date shut.
    const lung = (v: string) => opens({ ...smoker, lungScreening: v } as ScreeningInputs, 60, 'male', 'lung_last_date');
    expect([lung('annual_ldct'), lung('not_yet_started'), lung('something_else'), lung('')]).toEqual([true, false, false, false]);
    const dexa = (v: string) => opens({ dexaScreening: v } as ScreeningInputs, 60, 'female', 'dexa_last_date');
    expect([dexa('dexa_scan'), dexa('not_yet_started'), dexa('something_else'), dexa('')]).toEqual([true, false, false, false]);
    // Colorectal, breast and cervical open on any answer but "Not yet started": an out-of-list value opens it.
    const rows: Array<[string, string, string, string]> = [
      ['colorectalMethod', 'fit_annual', 'male', 'colorectal_last_date'],
      ['breastFrequency', 'annual', 'female', 'breast_last_date'],
      ['cervicalMethod', 'hpv_every_5yr', 'female', 'cervical_last_date'],
    ];
    for (const [prop, listed, sex, dateKey] of rows) {
      const row = (v: string) => opens({ [prop]: v } as ScreeningInputs, 50, sex, dateKey);
      expect([row(listed), row('not_yet_started'), row('something_else'), row('')], prop).toEqual([true, false, true, false]);
    }
  });

  it('US-06 AC5: the writes follow the same rule: DEXA closes on any answer but its scan, a cancer row only on "Not yet started"', () => {
    const dexa = { dexaScreening: 'dexa_scan', dexaLastDate: '2025-03' } as ScreeningInputs;
    expect(screeningWrites(dexa, 'dexa_screening', 'something_else')).toEqual([['dexa_screening', 'something_else'], ['dexa_last_date', '']]);
    const colorectal = { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-03' } as ScreeningInputs;
    expect(screeningWrites(colorectal, 'colorectal_method', 'something_else')).toEqual([['colorectal_method', 'something_else']]);
  });

  it('US-06 AC15: the PSA question opens on "will screen" only', () => {
    const psa = (v: string) => ids({ prostateDiscussion: v } as ScreeningInputs, 55, 'male').includes('psa');
    expect(['will_screen', 'not_yet', 'elected_not_to', 'something_else', ''].map(psa)).toEqual([true, false, false, false, false]);
  });
});

describe('screeningMonths', () => {
  it('past: the last ten years up to this month; future: this month to five years on', () => {
    const past = screeningMonths('past', '2026-10-21');
    expect(past[0]).toBe('2016-01');
    expect(past[past.length - 1]).toBe('2026-10');
    const future = screeningMonths('future', '2026-10-21');
    expect(future[0]).toBe('2026-10');
    expect(future[future.length - 1]).toBe('2031-12');
  });
});

describe('medicationForm', () => {
  it('shows every cholesterol and weight question, without hints, when no cascade is on', () => {
    const form = medicationForm({}, flat);
    expect(form.map((s) => s.title)).toEqual(['Your cholesterol medications', 'Your weight & blood sugar medications']);
    expect(keys(form)).toEqual(['statin', 'ezetimibe', 'bempedoic_acid', 'pcsk9i', 'glp1', 'sglt2i', 'metformin']);
    expect(field(form, 'statin').hint).toBeUndefined();
  });

  it('hides a section with no cascade and no values', () => {
    expect(medicationForm({}, { ...flat, hasLipidInput: false, hasWeightInput: false })).toEqual([]);
  });

  it('in a cascade, opens the plan\'s steps one at a time, with its words', () => {
    const form = medicationForm({}, elevated);
    expect(keys(form)).toEqual(['statin', 'glp1']);
    expect(form[0].intro).toMatch(/ApoB/);
    expect(field(form, 'statin').hint).toBe('Guidelines name statins the first medicine to consider when cholesterol stays above target. They reduce cholesterol production in the liver.');
    const onStatin: MedicationInputs = { statin: { drug: 'atorvastatin', dose: 10 } };
    expect(keys(medicationForm(onStatin, elevated))).toEqual(['statin', 'statin_dose', 'ezetimibe', 'glp1']);
    expect(field(medicationForm(onStatin, elevated), 'ezetimibe').hint).toMatch(/more ApoB reduction/);
  });

  // US-06 AC20 (Brad, 2026-11-02): with the statin not tolerated the form steps through the
  // plan's order, PCSK9 inhibitor, then ezetimibe, then bempedoic acid; on a statin it never
  // opens bempedoic acid.
  it('statin not tolerated: the PCSK9 inhibitor first, then ezetimibe, then bempedoic acid (US-06 AC20)', () => {
    const intolerant = { drug: 'not_tolerated', dose: null };
    const lipidKeys = (meds: MedicationInputs) => keys(medicationForm(meds, elevated)).filter((k) => k !== 'glp1');
    expect(lipidKeys({ statin: intolerant })).toEqual(['statin', 'pcsk9i']);
    // Interim default, pending Brad: a PCSK9 inhibitor not tolerated still moves on to ezetimibe.
    expect(lipidKeys({ statin: intolerant, pcsk9i: 'not_tolerated' })).toEqual(['statin', 'pcsk9i', 'ezetimibe']);
    expect(lipidKeys({ statin: intolerant, pcsk9i: 'yes' })).toEqual(['statin', 'pcsk9i', 'ezetimibe']);
    expect(lipidKeys({ statin: intolerant, pcsk9i: 'yes', ezetimibe: 'yes' })).toEqual(['statin', 'pcsk9i', 'ezetimibe', 'bempedoic_acid']);
    expect(field(medicationForm({ statin: intolerant, pcsk9i: 'yes', ezetimibe: 'yes' }, elevated), 'bempedoic_acid').hint)
      .toBe('Bempedoic acid lowers cholesterol production via a different pathway than statins. It is an option when a statin is not tolerated.');
    // On a statin, every step answered: no bempedoic acid question, unless one is already recorded.
    const allAnswered: MedicationInputs = { statin: { drug: 'rosuvastatin', dose: 40 }, ezetimibe: 'yes', pcsk9i: 'yes' };
    expect(lipidKeys(allAnswered)).toEqual(['statin', 'statin_dose', 'ezetimibe', 'pcsk9i']);
    expect(lipidKeys({ ...allAnswered, bempedoicAcid: 'bempedoic_acid' })).toEqual(['statin', 'statin_dose', 'ezetimibe', 'pcsk9i', 'bempedoic_acid']);
  });

  it('US-73 AC6: the cholesterol medicines intro is the target, then Brad\'s medicines sentence, no food list (Brad 2026-11-05)', () => {
    const intro = medicationForm({}, elevated)[0].intro!;
    expect(intro).toMatch(/ApoB/);
    expect(intro.endsWith(`. ${LIPID_MEDS_IN_STEPS}`)).toBe(true);
    expect(intro).not.toMatch(/oats|walnuts|psyllium/i);
  });

  it('shows an unrecorded dose as "Add dose", not pickable', () => {
    const form = medicationForm({ statin: { drug: 'atorvastatin', dose: null } }, flat);
    expect(field(form, 'statin_dose').options![0]).toEqual({ value: '', label: 'Add dose', disabled: true });
  });
});

describe('medicationWrites', () => {
  it('a statin picks its first dose and resets its own escalation in a cascade', () => {
    const meds: MedicationInputs = { statin: { drug: 'atorvastatin', dose: 80 }, statinEscalation: 'not_tolerated' };
    expect(medicationWrites(meds, true, 'statin', 'rosuvastatin')).toEqual([
      { medicationKey: 'statin_escalation', drugName: 'not_yet', doseValue: null, doseUnit: null },
      { medicationKey: 'statin', drugName: 'rosuvastatin', doseValue: 5, doseUnit: 'mg' },
    ]);
    expect(medicationWrites(meds, false, 'statin', 'none')).toEqual([{ medicationKey: 'statin', drugName: 'none', doseValue: null, doseUnit: null }]);
  });

  it('"yes" records ezetimibe 10mg and a PCSK9 inhibitor with no dose (US-06 AC24); a dose keeps the drug', () => {
    expect(medicationWrites({}, true, 'ezetimibe', 'yes')).toEqual([{ medicationKey: 'ezetimibe', drugName: 'ezetimibe', doseValue: 10, doseUnit: 'mg' }]);
    expect(medicationWrites({}, true, 'pcsk9i', 'yes')).toEqual([{ medicationKey: 'pcsk9i', drugName: 'yes', doseValue: null, doseUnit: null }]);
    expect(medicationWrites({ glp1: { drug: 'semaglutide_injection', dose: 0.5 } }, true, 'glp1_dose', '1.7')).toEqual([
      { medicationKey: 'glp1', drugName: 'semaglutide_injection', doseValue: 1.7, doseUnit: 'mg' },
    ]);
  });
});

describe('customSupplementKey', () => {
  it('is the web\'s rule', () => {
    expect(customSupplementKey('  Lion\'s Mane (500) ')).toBe('custom_lion_s_mane_500');
  });
});
