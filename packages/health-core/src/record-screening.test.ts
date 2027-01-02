// US-77: the record plan's screening follows a named authority's rule by age and sex (record-screening.ts).
process.env.TZ = 'Pacific/Auckland';

import { describe, expect, it } from 'vitest';
import { SCREENING_EVIDENCE } from './evidence-screening';
import { COLORECTAL_PAGE } from './library/screening-cancer';
import { BONE_DENSITY_PAGE } from './library/screening-more';
import { screeningForm } from './input-form';
import { computeRecordPlan } from './record-plan';
import { baseRecord, recordGoldenRecords, recordGrid } from './record-plan.fixtures';
import {
  COLORECTAL_AUTHORITY_START, RECORD_SCREENING_ROWS, RECORD_SCREENING_VIEWS, methodMonths, recordScreeningCards,
} from './record-screening';
import { recordScreeningForms } from './record-screening-form';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { BREAST_RECOMMENDED_FROM, COLORECTAL_GUIDELINE_FROM, LUNG_PACK_YEARS, opensFollowup, ruleOf, screeningAge, type AgeRange, type ScreeningId } from './screening-rules';
import { migrateFile } from './migrate';
import { recordReminderSchedule } from './record-reminders';
import { monthLabel } from './colonoscopy-schedule';
import { SCREENING_INTERVALS, type ScreeningInputs } from './types';

/** Mid-month and mid-day, so no zone moves the month. */
const NOW = new Date('2026-12-15T00:00:00Z');
/** Born in January, so the screening age is the year's difference (screeningAge at the UTC month). */
const bornAt = (age: number) => ({ birthYear: NOW.getUTCFullYear() - age, birthMonth: 1 });
const cards = (age: number, sex: string | undefined, s: ScreeningInputs = {}) => recordScreeningCards(bornAt(age), sex, s, NOW);
const ids = (age: number, sex: string | undefined, s: ScreeningInputs = {}) => cards(age, sex, s).map((c) => c.id);
const row = (id: ScreeningId) => RECORD_SCREENING_ROWS.find((r) => r.id === id)!;
const SMOKER: ScreeningInputs = { lungSmokingHistory: 'former_smoker', lungPackYears: LUNG_PACK_YEARS };

describe('US-77: each number in the record screening table is the repo\'s', () => {
  it('ages: the screening table where the authority agrees, the authority\'s own words where it does not', () => {
    const colorectal = SCREENING_EVIDENCE['screening-colorectal'].reason;
    expect(row('colorectal').ages).toEqual([COLORECTAL_GUIDELINE_FROM, (ruleOf('colorectal').cardAges as AgeRange)[1]]);
    expect(colorectal).toContain(`starting at ${COLORECTAL_GUIDELINE_FROM} for people at average risk and continuing through 75`);
    expect(row('breast').ages).toEqual(ruleOf('breast').cardAges);
    expect(SCREENING_EVIDENCE['screening-breast'].reason).toContain(`annual mammograms starting at age ${BREAST_RECOMMENDED_FROM} (optional from ${(row('breast').ages as AgeRange)[0]})`);
    expect(row('cervical').ages).toEqual(ruleOf('cervical').cardAges);
    expect(row('lung').ages).toEqual(ruleOf('lung').cardAges);
    const prostate = SCREENING_EVIDENCE['screening-prostate'].reason;
    expect(row('prostate').ages).toEqual([(ruleOf('prostate').cardAges as AgeRange)[0], 69]);
    expect(prostate).toContain('from 50 to 69 for men at average risk, and from 45 to 69 for Black men');
    expect(row('endometrial').ages).toEqual(ruleOf('endometrial').cardAges);
    expect(row('dexa').ages).toEqual({ female: [65], male: [70] });
    expect(SCREENING_EVIDENCE['screening-dexa'].reason).toContain('The USPSTF (2025) recommends screening women 65 and older');
    expect(SCREENING_EVIDENCE['screening-dexa'].reason).toContain('women 65 and older and men 70 and older');
  });

  it('intervals: only the methods whose interval the authority states, at the screening table\'s months', () => {
    const months = Object.assign({}, ...RECORD_SCREENING_ROWS.map(methodMonths)) as Record<string, number>;
    expect(months).toEqual({ fit_annual: 12, colonoscopy_10yr: 120, annual: 12, biennial: 24, hpv_every_5yr: 60, hpv_self_every_3yr: 36, cotest_every_5yr: 60, pap_every_3yr: 36, annual_ldct: 12 });
    for (const [method, m] of Object.entries(months)) expect(m, method).toBe(SCREENING_INTERVALS[method]);
  });

  it('each authority statement quotes the repo\'s numbers', () => {
    const statement = (id: ScreeningId, sex?: 'female' | 'male') => {
      const a = row(id).authority;
      return 'name' in a ? a.statement : a[sex!].statement;
    };
    expect(statement('colorectal')).toContain(`a colonoscopy every ${SCREENING_INTERVALS.colonoscopy_10yr / 12} years`);
    expect(statement('cervical')).toContain(`an HPV test collected by your doctor every ${SCREENING_INTERVALS.hpv_every_5yr / 12} years (preferred), or a self-collected HPV test every ${SCREENING_INTERVALS.hpv_self_every_3yr / 12} years, or an HPV and Pap co-test every ${SCREENING_INTERVALS.cotest_every_5yr / 12} years`);
    expect(statement('cervical')).toContain(`a Pap smear every ${SCREENING_INTERVALS.pap_every_3yr / 12} years`);
    expect(statement('lung')).toContain(`${LUNG_PACK_YEARS} pack-years`);
    for (const [id, sex] of [['lung'], ['prostate'], ['endometrial'], ['dexa', 'female']] as const) {
      const evidence = SCREENING_EVIDENCE[`screening-${id}`].reason;
      // Each sentence, its full stop aside (the evidence may go on after a semicolon).
      for (const sentence of statement(id, sex).split(/(?<=\.) /)) expect(evidence, id).toContain(sentence.replace(/\.$/, ''));
    }
    for (const sentence of statement('colorectal').split(/(?<=\.) /)) expect(JSON.stringify(COLORECTAL_PAGE)).toContain(sentence);
  });
});

/** The ages each row's card turns on and off at, and the sex it needs. */
const BOUNDS: Array<[ScreeningId, string | undefined, number, number | undefined, ScreeningInputs]> = [
  ['colorectal', 'male', 45, 75, {}],
  ['colorectal', undefined, 45, 75, {}],
  ['breast', 'female', 40, undefined, {}],
  ['cervical', 'female', 25, 65, {}],
  ['lung', 'male', 50, 80, SMOKER],
  ['lung', undefined, 50, 80, SMOKER],
  ['prostate', 'male', 45, 69, {}],
  ['endometrial', 'female', 45, undefined, {}],
  ['dexa', 'female', 65, undefined, {}],
  ['dexa', 'male', 70, undefined, {}],
];

describe('US-77: a record screening card shows by the authority\'s age and sex, at each boundary', () => {
  it.each(BOUNDS)('%s, %s: from %i to %s', (id, sex, min, max, s) => {
    const has = (age: number) => ids(age, sex, s).includes(`screening-${id}`);
    expect(has(min - 1)).toBe(false);
    expect(has(min)).toBe(true);
    expect(has(max ?? 100)).toBe(true);
    if (max !== undefined) expect(has(max + 1)).toBe(false);
  });

  it('a sexed screening never shows for the other sex or no sex', () => {
    for (let age = 18; age <= 100; age++) {
      expect(ids(age, 'male').filter((x) => /breast|cervical|endometrial/.test(x)), `${age}`).toEqual([]);
      expect(ids(age, 'female').filter((x) => /prostate/.test(x)), `${age}`).toEqual([]);
      expect(ids(age, undefined, SMOKER).filter((x) => !/colorectal|lung/.test(x)), `${age}`).toEqual([]);
    }
  });

  it('lung needs a former or current smoker with the pack-years the authority names', () => {
    expect(ids(60, 'male', { ...SMOKER, lungPackYears: LUNG_PACK_YEARS - 1 })).not.toContain('screening-lung');
    expect(ids(60, 'male', { lungSmokingHistory: 'never_smoked', lungPackYears: 40 })).not.toContain('screening-lung');
    expect(ids(60, 'male', { ...SMOKER, lungSmokingHistory: 'current_smoker' })).toContain('screening-lung');
    expect(cards(60, 'male', { ...SMOKER, lungPackYears: 32 }).find((c) => c.id === 'screening-lung')?.description).toContain('With 32 pack-years');
  });

  it('no card for an unknown age', () => {
    expect(recordScreeningCards({}, 'female', {}, NOW)).toEqual([]);
  });

  it('a 38-year-old (Dr Brad\'s colorectal range, not the authority\'s) gets no colorectal card; a 55-year-old woman no bone density card', () => {
    expect(ids(38, 'male')).toEqual([]);
    expect(ids(55, 'female')).not.toContain('screening-dexa');
  });
});

describe('US-77: the cards reuse today\'s words where true, name their authority, and never Dr Brad', () => {
  it('start cards: today\'s text, but colorectal\'s, which names the authority\'s rule', () => {
    const start = (age: number, sex: string, id: ScreeningId, s: ScreeningInputs = {}) => cards(age, sex, s).find((c) => c.id === `screening-${id}`)!;
    expect(start(50, 'male', 'colorectal')).toMatchObject(COLORECTAL_AUTHORITY_START);
    expect(start(42, 'female', 'breast')).toMatchObject({ title: 'Start breast cancer screening', priority: 'info', description: 'Mammography is optional at your age (40–44). Discuss with your doctor.' });
    expect(start(47, 'female', 'breast')).toMatchObject({ priority: 'attention', description: 'Mammography is recommended at your age. Discuss with your doctor.' });
    expect(start(30, 'female', 'cervical')).toMatchObject(ruleOf('cervical').cards.start);
    expect(start(47, 'male', 'prostate').description).toMatch(/^Prostate screening usually starts at 50\. The American Cancer Society recommends starting at 45/);
    expect(start(55, 'male', 'prostate').description).toBe('PSA testing is an option after an informed discussion with your doctor. Benefits and risks vary by individual.');
    expect(start(50, 'female', 'endometrial')).toMatchObject(ruleOf('endometrial').cards.start);
    expect(start(66, 'female', 'dexa').description).toContain('Guidelines recommend it at your age.');
    expect(start(71, 'male', 'dexa').description).toContain('The Bone Health and Osteoporosis Foundation recommends it at your age.');
  });

  it('every card names its authority: name, tag, reason and a sourced reference', () => {
    for (let age = 18; age <= 100; age += 1) {
      for (const sex of ['male', 'female', undefined]) {
        for (const c of cards(age, sex, { ...SMOKER, colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01' })) {
          expect(c.authority, c.id).toMatch(/American Cancer Society|US Preventive Services Task Force|Bone Health and Osteoporosis Foundation/);
          expect(c.guidelines?.length, c.id).toBe(1);
          expect(c.reason, c.id).toBeTruthy();
          expect(c.references?.every((r) => r.url.startsWith('https://')), c.id).toBe(true);
          expect(`${c.title} ${c.description} ${c.reason}`, c.id).not.toMatch(/Dr Brad/);
        }
      }
    }
  });

  it('the bone density authority follows the sex', () => {
    expect(cards(66, 'female').find((c) => c.id === 'screening-dexa')?.guidelines).toEqual(['USPSTF 2025']);
    expect(cards(71, 'male').find((c) => c.id === 'screening-dexa')?.guidelines).toEqual(['BHOF 2022']);
  });
});

describe('US-77: due or up to date, by the authority\'s interval from the recorded month', () => {
  const status = (s: ScreeningInputs, age = 50, sex = 'female') => cards(age, sex, s).filter((c) => /-(overdue|upcoming)$/.test(c.id)).map((c) => [c.id, c.title, c.description]);

  it.each([
    [{ colorectalMethod: 'fit_annual', colorectalLastDate: '2025-11' }, 'screening-colorectal-overdue', 'Your next colorectal screening was due Nov 2026. Please schedule your screening.'],
    [{ colorectalMethod: 'fit_annual', colorectalLastDate: '2025-12' }, 'screening-colorectal-overdue', 'Your next colorectal screening was due Dec 2026. Please schedule your screening.'],
    [{ colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01' }, 'screening-colorectal-upcoming', 'Next screening due Jan 2027.'],
    [{ colorectalMethod: 'colonoscopy_10yr', colorectalLastDate: '2017-01' }, 'screening-colorectal-upcoming', 'Next screening due Jan 2027.'],
    [{ colorectalMethod: 'colonoscopy_10yr', colorectalLastDate: '2016-11' }, 'screening-colorectal-overdue', 'Your next colorectal screening was due Nov 2026. Please schedule your screening.'],
    [{ breastFrequency: 'biennial', breastLastDate: '2025-01' }, 'screening-breast-upcoming', 'Next mammogram due Jan 2027.'],
    [{ breastFrequency: 'annual', breastLastDate: '2025-01' }, 'screening-breast-overdue', 'Your next mammogram was due Jan 2026. Please schedule your screening.'],
    [{ cervicalMethod: 'hpv_every_5yr', cervicalLastDate: '2022-06' }, 'screening-cervical-upcoming', 'Next screening due Jun 2027.'],
    [{ cervicalMethod: 'hpv_self_every_3yr', cervicalLastDate: '2026-04' }, 'screening-cervical-upcoming', 'Next screening due Apr 2029.'],
    [{ cervicalMethod: 'cotest_every_5yr', cervicalLastDate: '2026-04' }, 'screening-cervical-upcoming', 'Next screening due Apr 2031.'],
    [{ cervicalMethod: 'pap_every_3yr', cervicalLastDate: '2022-06' }, 'screening-cervical-overdue', 'Your next cervical screening was due Jun 2025. Please schedule your screening.'],
    [{ ...SMOKER, lungScreening: 'annual_ldct', lungLastDate: '2026-03' }, 'screening-lung-upcoming', 'Next low-dose CT due Mar 2027.'],
  ] as Array<[ScreeningInputs, string, string]>)('%j: %s', (s, id, description) => {
    expect(status(s).map(([i, , d]) => [i, d])).toEqual([[id, description]]);
  });

  it('overdue only once now is past the first instant of the due month, as the full plan counts it', () => {
    const at = (now: Date) => recordScreeningCards(bornAt(50), 'male', { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-11' }, now).map((c) => c.id).filter((x) => x.startsWith('screening-colorectal'));
    expect(at(new Date(2026, 10, 1, 0, 0, 0))).toEqual(['screening-colorectal-upcoming']);
    expect(at(new Date(2026, 10, 1, 0, 0, 1))).toEqual(['screening-colorectal-overdue']);
  });

  it('no date worked out where the authority states no interval, or without a recorded month', () => {
    expect(status({ colorectalMethod: 'other', colorectalLastDate: '2020-01' })).toEqual([]);
    expect(status({ cervicalMethod: 'other', cervicalLastDate: '2020-01' })).toEqual([]);
    expect(status({ colorectalMethod: 'fit_annual' })).toEqual([]);
    expect(status({ dexaScreening: 'dexa_scan', dexaLastDate: '2020-01' }, 70)).toEqual([]);
    expect(cards(55, 'male', { prostateDiscussion: 'will_screen', prostateLastDate: '2020-01', prostatePsaValue: 1 })).toEqual(cards(55, 'male', { prostateDiscussion: 'will_screen' }));
    expect(cards(55, 'male', { prostateDiscussion: 'will_screen' }).filter((c) => c.id.startsWith('screening-prostate'))).toEqual([]);
  });

  it('a started screening outside the authority\'s ages gets no card (a 40-year-old on yearly FIT)', () => {
    expect(ids(40, 'male', { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-01' })).toEqual([]);
  });
});

/** The full plan's result cards, which the record never shows (US-77 AC16): its follow-up and raised-PSA cards. */
const RESULT_CARD = /^screening-(colorectal|breast|cervical|lung|dexa)-followup$|^screening-prostate-(repeat|elevated)$/;

describe('US-77 AC9, AC16: no card id or text is driven by a result value', () => {
  /** Every result a row offers, each follow-up status, and a raised PSA and an abnormal bleeding answer. */
  const RESULT_CASES: Array<[string, ScreeningInputs, number, string]> = [
    ...(['colorectal', 'breast', 'cervical', 'lung'] as const).flatMap((id) => {
      const rule = ruleOf(id);
      const base: ScreeningInputs = { ...SMOKER, colorectalMethod: 'fit_annual', colorectalLastDate: '2026-06', breastFrequency: 'annual', breastLastDate: '2026-06', cervicalMethod: 'pap_every_3yr', cervicalLastDate: '2026-06', lungScreening: 'annual_ldct', lungLastDate: '2026-06' };
      const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
      return rule.result!.options.flatMap((o) => ['', 'not_organized', 'scheduled', 'completed'].map((f): [string, ScreeningInputs, number, string] =>
        [`${id} ${o.value} ${f}`, { ...base, [camel(rule.result!.key)]: o.value, ...(f ? { [camel(`${id}_followup_status`)]: f, [camel(`${id}_followup_date`)]: '2026-08' } : {}) }, 60, 'female']));
    }),
    ...(['normal', 'osteopenia', 'osteoporosis', 'awaiting'] as const).map((r): [string, ScreeningInputs, number, string] => [`dexa ${r}`, { dexaScreening: 'dexa_scan', dexaLastDate: '2026-01', dexaResult: r }, 70, 'female']),
    ['prostate PSA 9', { prostatePsaValue: 9, prostatePsaBand: { kind: 'raised', line: 3 } }, 55, 'male'],
    ['prostate PSA 9, will screen', { prostateDiscussion: 'will_screen', prostatePsaValue: 9, prostateLastDate: '2026-01' }, 55, 'male'],
    ['bleeding to report', { endometrialAbnormalBleeding: 'yes_need_to_report' }, 55, 'female'],
  ];

  it.each(RESULT_CASES)('%s: every card is one the answers without a result give, word for word (a completed follow-up\'s due date aside)', (_name, s, age, sex) => {
    const strip = (x: ScreeningInputs) => Object.fromEntries(Object.entries(x).filter(([k]) => !/Result$|Followup|Psa|Bleeding/.test(k))) as ScreeningInputs;
    const without = cards(age, sex, strip(s));
    const completed = Object.entries(s).some(([k, v]) => k.endsWith('FollowupStatus') && v === 'completed');
    // A completed follow-up dates its due card as the reminder does (US-77 AC9): the same card, maybe another month.
    for (const c of cards(age, sex, s)) {
      if (completed && /-(overdue|upcoming)$/.test(c.id)) expect(without.map((x) => x.id.replace(/-(overdue|upcoming)$/, '')), c.id).toContain(c.id.replace(/-(overdue|upcoming)$/, ''));
      else expect(without, c.id).toContainEqual(c);
    }
  });

  it('no organise, follow-up, raised-PSA or bleeding card shows', () => {
    const all = RESULT_CASES.flatMap(([, s, age, sex]) => cards(age, sex, s));
    expect(all.length).toBeGreaterThan(10);
    expect(all.filter((c) => RESULT_CARD.test(c.id))).toEqual([]);
    expect(all.filter((c) => !/^screening-(colorectal|breast|cervical|lung|prostate|endometrial|dexa)(-overdue|-upcoming)?$/.test(c.id))).toEqual([]);
    expect(all.filter((c) => /Organi[sz]e|follow-up|Following your|Elevated|Repeat PSA|bleeding/i.test(`${c.title} ${c.description}`))).toEqual([]);
  });

  it('a result that opens a follow-up withholds the routine date while the follow-up is open; completed or normal keeps it', () => {
    const s: ScreeningInputs = { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-06' };
    expect(ids(50, 'male', s)).toEqual(['screening-colorectal-upcoming', 'screening-prostate']);
    expect(ids(50, 'male', { ...s, colorectalResult: 'abnormal' })).toEqual(['screening-prostate']);
    expect(ids(50, 'male', { ...s, colorectalResult: 'abnormal', colorectalFollowupStatus: 'scheduled' })).toEqual(['screening-prostate']);
    expect(ids(50, 'male', { ...s, colorectalResult: 'abnormal', colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2026-08' })).toEqual(['screening-colorectal-upcoming', 'screening-prostate']);
    expect(ids(50, 'male', { ...s, colorectalResult: 'normal' })).toEqual(['screening-colorectal-upcoming', 'screening-prostate']);
    expect(ids(50, 'female', { cervicalMethod: 'pap_every_3yr', cervicalLastDate: '2026-06', cervicalResult: 'normal' })).toContain('screening-cervical-upcoming');
  });
});

describe('US-77: Dr Brad\'s view is the same fixed notes for every user', () => {
  const migrate = (raw: unknown) => migrateFile(raw, { deviceId: 'views', now: NOW.toISOString() });

  it('the notes are the library\'s view words, without the result-driven intervals', () => {
    const viewOf = (page: typeof COLORECTAL_PAGE) => page.sections.flatMap((s) => s.blocks).find((b) => b.kind === 'view');
    expect(RECORD_SCREENING_VIEWS.map((v) => v.screening)).toEqual(['colorectal', 'dexa']);
    expect(RECORD_SCREENING_VIEWS[0].paragraphs).toEqual((viewOf(COLORECTAL_PAGE) as { paragraphs: readonly string[] }).paragraphs.slice(0, 2));
    expect(RECORD_SCREENING_VIEWS[1].paragraphs).toEqual((viewOf(BONE_DENSITY_PAGE) as { paragraphs: readonly string[] }).paragraphs.slice(0, 1));
    expect(RECORD_SCREENING_VIEWS.every((v) => v.label === 'Dr Brad\'s view')).toBe(true);
    const text = RECORD_SCREENING_VIEWS.flatMap((v) => v.paragraphs).join(' ');
    expect(text).toContain(`starting colorectal screening at ${(ruleOf('colorectal').cardAges as AgeRange)[0]}`);
    expect(text).toContain('a stool test (FIT) every year until 55');
    expect(text).toContain(`all women from ${(ruleOf('dexa').cardAges as { female: AgeRange }).female[0]} and all men from ${(ruleOf('dexa').cardAges as { male: AgeRange }).male[0]}`);
    expect(text).not.toMatch(/report|osteopenia|normal scan/);
  });

  it('every record plan carries the same notes, whatever the age, sex or values (minors, no sex, no age included)', () => {
    const plans = [
      ...Object.values(recordGoldenRecords()).map((raw) => computeRecordPlan(migrate(raw), NOW)),
      ...recordGrid().map(([, file]) => computeRecordPlan(file, NOW)),
      ...[20, 38, 50, 66, 90].flatMap((age) => (['male', 'female', undefined] as const).map((sex) => computeRecordPlan(baseRecord({ sex, ...bornAt(age) }), NOW))),
    ].filter((p) => p !== null);
    expect(plans.length).toBeGreaterThan(100);
    for (const p of plans) expect(p.screeningViews).toBe(RECORD_SCREENING_VIEWS);
  });
});

describe('US-77: the record plan composes the screening cards', () => {
  it('a man of 56 with no answers: the colorectal and prostate start cards, between sleep and the supplements', () => {
    const plan = computeRecordPlan(baseRecord({ ...bornAt(56) }), NOW)!;
    const order = plan.suggestions.map((s) => s.id);
    expect(order.filter((x) => x.startsWith('screening-'))).toEqual(['screening-colorectal', 'screening-prostate']);
    expect(order.indexOf('screening-colorectal')).toBe(order.indexOf('sleep-light-evening') + 1);
    expect(order[order.indexOf('screening-prostate') + 1]).toMatch(/^(supplement|skin)-/);
  });

  it('a known minor still gets only the adults-only card', () => {
    expect(computeRecordPlan(baseRecord({ ...bornAt(15) }), NOW)!.suggestions.map((s) => s.id)).toEqual(['adults-only']);
  });
});

describe('US-77: the record screening questions', () => {
  const record = (age: number, sex: 'male' | 'female' | undefined): RoadmapFile => {
    const file = createEmptyFile({ deviceId: 'form', now: NOW.toISOString() });
    file.profile = { ...file.profile, sex, ...bornAt(age), heightCm: 170 };
    return file;
  };

  it('are the web form\'s own questions, with no note that gives Dr Brad\'s view by age', () => {
    // US-77 AC48: S2 names Dr Brad in its follow-up advice.
    const stopNote = 'Routine PSA screening stops at 80, as the American Cancer Society advises, and the plan no longer follows up a raised PSA. If your last PSA was raised, Dr Brad suggests following it up with your doctor.';
    for (let age = 18; age <= 100; age++) {
      for (const sex of ['male', 'female', undefined] as const) {
        const { screenings } = recordScreeningForms(record(age, sex), NOW);
        const web = screeningForm(screeningAge(bornAt(age), NOW), sex, {});
        const fields = (sections: typeof web) => sections.map((s) => s.groups.map((g) => [g.id, g.fields]));
        const sameQuestions = age >= 80 && sex === 'male' ? web.map(section => ({
          ...section, groups: section.groups.map(g => g.id === 'prostate'
            ? screeningForm(79, sex, {})[0].groups.find(group => group.id === 'prostate')! : g),
        })) : web;
        expect(fields(screenings), `${age} ${sex}`).toEqual(fields(sameQuestions));
        const groups = screenings.flatMap(s => s.groups);
        const expected = age >= 80 && sex === 'male' ? [stopNote] : [];
        expect(groups.flatMap(g => g.notes).filter(n => /Dr Brad/.test(n)), `${age} ${sex}`).toEqual(expected);
        if (age >= 70 && sex === 'male') expect(groups.find(g => g.id === 'prostate')?.notes).toEqual(expected);
      }
    }
  });

  it('US-77 AC48: the record still requires will screen for the PSA field after 79', () => {
    const file = record(80, 'male');
    for (const choice of [undefined, 'elected_not_to', 'will_screen'] as const) {
      file.screenings.prostateDiscussion = choice;
      const group = recordScreeningForms(file, NOW).screenings[0].groups.find(g => g.id === 'prostate')!;
      expect(group.fields.map(f => f.kind)).toEqual(choice === 'will_screen' ? ['choice', 'measurement'] : ['choice']);
    }
  });

  it('a 38-year-old keeps the colorectal questions (record keeping) and the web\'s other notes', () => {
    const { screenings, screeningNote } = recordScreeningForms(record(38, 'male'), NOW);
    expect(screenings[0].groups.map((g) => g.id)).toEqual(['colorectal']);
    expect(screenings[0].groups[0].notes).toEqual([]);
    expect(screeningNote).toBeNull();
    expect(recordScreeningForms(record(80, 'male'), NOW).screenings[0].groups.find((g) => g.id === 'colorectal')?.notes).toEqual([(ruleOf('colorectal').notes.find((n) => 'above' in n) as { text: string }).text]);
  });

  it('the note where no question applies', () => {
    expect(recordScreeningForms(record(20, 'male'), NOW)).toEqual({ screenings: [], screeningNote: 'No screening questions apply at your age and sex yet.' });
  });
});

// US-77 AC9: the withhold holds only while a follow-up is open. Once the follow-up is completed, the due card shows
// again, dated as the iPhone's kept reminder for that screening (recordReminderSchedule), so the card and the reminder
// cannot part.
describe('US-77 AC9: a completed follow-up shows the due card again, on the reminder\'s date', () => {
  const NOW_FILE = new Date('2026-12-15T00:00:00Z');
  const fileWith = (sex: 'female' | 'male', birthYear: number, s: Record<string, unknown>): RoadmapFile => {
    const file = baseRecord({ sex, birthYear, birthMonth: 1, heightCm: 165 });
    return { ...file, screenings: { ...file.screenings, ...s } as RoadmapFile['screenings'] };
  };
  const CASES: Array<[ScreeningId, Record<string, unknown>]> = [
    ['colorectal', { colorectalMethod: 'fit_annual', colorectalLastDate: '2024-01', colorectalResult: 'abnormal', colorectalFollowupDate: '2024-03' }],
    ['breast', { breastFrequency: 'annual', breastLastDate: '2024-06', breastResult: 'abnormal', breastFollowupDate: '2024-08' }],
    ['cervical', { cervicalMethod: 'pap_every_3yr', cervicalLastDate: '2024-01', cervicalResult: 'abnormal', cervicalFollowupDate: '2024-03' }],
    ['lung', { ...SMOKER, lungScreening: 'annual_ldct', lungLastDate: '2026-01', lungResult: 'abnormal', lungFollowupDate: '2026-03' }],
  ];

  it.each(CASES)('%s: open follow-up withholds the due card; completed shows it on the reminder\'s month', (id, s) => {
    const rule = ruleOf(id);
    expect(opensFollowup(rule, String(s[`${id}Result`]))).toBe(true);
    const card = (status: string) => (computeRecordPlan(fileWith('female', 1966, { ...s, [`${id}FollowupStatus`]: status }), NOW_FILE)?.suggestions ?? [])
      .find((c) => c.id.startsWith(`screening-${id}-`));
    for (const open of ['not_organized', 'scheduled']) expect(card(open), open).toBeUndefined();
    const completed = fileWith('female', 1966, { ...s, [`${id}FollowupStatus`]: 'completed' });
    const shown = card('completed');
    expect(shown?.id).toMatch(new RegExp(`^screening-${id}-(overdue|upcoming)$`));
    const reminder = recordReminderSchedule(completed, NOW_FILE).find((r) => r.category === `screening_${id}`);
    expect(reminder).toBeDefined();
    const [y, m] = reminder!.dueAt.split('-').map(Number);
    expect(shown!.description).toContain(monthLabel(new Date(y, m - 1)));
  });

  it('DEXA: a completed follow-up after osteoporosis shows what a normal scan shows (the record dates no DEXA card)', () => {
    const dexa = (result: string, status?: string) => (computeRecordPlan(fileWith('female', 1955, { dexaScreening: 'dexa_scan', dexaLastDate: '2024-01', dexaResult: result,
      ...(status ? { dexaFollowupStatus: status, dexaFollowupDate: '2024-03' } : {}) }), NOW_FILE)?.suggestions ?? []).map((c) => c.id).filter((x) => x.startsWith('screening-dexa'));
    expect(opensFollowup(ruleOf('dexa'), 'osteoporosis')).toBe(true);
    expect(dexa('osteoporosis', 'completed')).toEqual(dexa('normal'));
    expect(dexa('osteoporosis', 'not_organized')).toEqual(dexa('normal'));
  });
});
