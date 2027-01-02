// US-13 AC32. Each table is checked against the product's own list, so a new metric, test, document type, scan or screening
// with no line here fails. `gap` names what is saved and not shown: it is not a wanted answer.
import { describe, expect, it } from 'vitest';
import { LAB_ARCHIVE_ROWS } from '../../packages/health-core/src/document-rows';
import { UNIFIED_SYSTEM_PROMPT } from '../../packages/health-core/src/lab-extraction-contract';
import { VALID_METRICS } from '../../packages/health-core/src/lab-extraction-units';
import { LAB_CATALOG, LAB_PLAUSIBLE_RANGES, labSlotKey } from '../../packages/health-core/src/lab-catalog';
import { formatLabValue } from '../../packages/health-core/src/lab-series';
import { rootIdOf } from '../../packages/health-core/src/merge';
import { SCREENING_RULES, type ScreeningId } from '../../packages/health-core/src/screening-rules';
import { screeningFieldName } from '../../packages/health-core/src/file-inputs';
import { SCREENING_BOX_TEXT } from '../../packages/health-core/src/upload-screening';
import { DOCUMENT_TYPES, type DocumentType } from '../../packages/health-core/src/validation';
import { getDisplayLabel } from '../../packages/health-core/src/units-display';
import type { MetricType } from '../../packages/health-core/src/units';
import { CLIENTS, DAY, land, letter, personRecord, report, type Landed } from './upload-lands.test-helpers';

const MONTH = 'Oct 2026';
const sexOf = (id: ScreeningId) => SCREENING_RULES.find((r) => r.id === id)!.sex ?? 'female';
const answers = (l: Landed, id: ScreeningId) => {
  const rule = SCREENING_RULES.find((r) => r.id === id)!;
  return [rule.choice.key, rule.dateKey!, ...(rule.result ? [rule.result.key] : [])].map((k) => (l.record.screenings as unknown as Record<string, unknown>)[screeningFieldName(k)]);
};

describe('US-13 AC32: every blood test value lands in its own row', () => {
  const core: Partial<Record<MetricType, { value: number; row: string; key?: string; topics: string[] }>> = {
    hba1c: { value: 37, row: '37 mmol/mol', topics: ['bloodTests', 'weight'] },
    ldl: { value: 3.1, row: '3.1 mmol/L', topics: ['bloodTests', 'cholesterol'] },
    total_cholesterol: { value: 5.2, row: '5.2 mmol/L', topics: ['bloodTests', 'cholesterol'] },
    hdl: { value: 1.3, row: '1.3 mmol/L', topics: ['bloodTests', 'cholesterol'] },
    triglycerides: { value: 1.4, row: '1.4 mmol/L', topics: ['bloodTests', 'cholesterol'] },
    apob: { value: 0.9, row: '0.90 g/L', topics: ['bloodTests', 'cholesterol'] },
    creatinine: { value: 80, row: '80 µmol/L', topics: ['bloodPressure', 'bloodTests'] },
    psa: { value: 1.2, row: '1.2 ng/mL', topics: ['bloodTests'] },
    lpa: { value: 40, row: '40 nmol/L', topics: ['bloodTests', 'cholesterol'] },
    systolic_bp: { value: 121, row: '121/79 mmHg', key: 'bp', topics: ['bloodPressure'] },
    diastolic_bp: { value: 79, row: '121/79 mmHg', key: 'bp', topics: ['bloodPressure'] },
  };
  const values = Object.entries(core).map(([metric, { value }]) => ({
    metric, valueSI: value, displayValue: value, displayUnit: getDisplayLabel(metric as MetricType, 'si'), displaySystem: 'si', confidence: 'high',
  }));

  it('the table names every core metric the reader may return', () => expect(Object.keys(core).sort()).toEqual([...VALID_METRICS].sort()));

  it.each(CLIENTS)('%s: each core metric, in the sections that hold it', async (client) => {
    const { rows, review } = await land(client, personRecord('male'), report({ values }));
    expect(review.view.save).toMatchObject({ enabled: true, label: `Save ${VALID_METRICS.length} values` });
    for (const [metric, { row, key = metric, topics }] of Object.entries(core)) {
      const drawn = rows.filter((r) => r.key === key && r.text === row && r.day === DAY);
      expect(drawn.map((r) => r.topic).sort(), metric).toEqual(topics);
    }
  });

  it.each(CLIENTS)('%s: a PSA is under Prostate once the person screens', async (client) => {
    const { rows } = await land(client, personRecord('male', { prostate_discussion: 'will_screen' }), report({ values: values.filter((v) => v.metric === 'psa') }));
    expect(rows.filter((r) => r.key === 'psa')).toEqual([{ topic: 'screening', key: 'psa', text: core.psa!.row, day: DAY }]);
  });

  const mid = (key: string) => { const r = LAB_PLAUSIBLE_RANGES[key]; return r ? Math.round((r.min + r.max) / 2) : 5; };
  const labs = [...LAB_CATALOG.map(({ key, unit }) => ({ name: key, value: mid(key), unit })), { name: 'invented_marker', value: 5, unit: 'mmol/L' }];
  it.each(CLIENTS)('%s: each catalogue test, and one the catalogue does not know, under Blood tests', async (client) => {
    const { rows, review } = await land(client, personRecord('female'), report({ additionalValues: labs }));
    expect(review.view.save).toMatchObject({ enabled: true, label: `Save ${labs.length} values` });
    const lost = labs.filter(({ name, value, unit }) => !rows.some((r) => r.topic === 'bloodTests' && r.key === `lab:${labSlotKey(name)}` && r.day === DAY
      && r.text === `${formatLabValue(value)} ${unit}`));
    expect(lost).toEqual([]);
  });
});

describe('US-13 AC32: every document lands on its shelf and in its folder', () => {
  const types: Record<DocumentType, { shelf: 'scans' | 'others'; label: string; folder: string }> = {
    scan_result: { shelf: 'scans', label: 'Scan Result', folder: 'Scans' },
    clinic_letter: { shelf: 'others', label: 'Clinic Letter', folder: 'Clinic letters' },
    discharge_summary: { shelf: 'others', label: 'Discharge Summary', folder: 'Clinic letters' },
    pathology_report: { shelf: 'others', label: 'Pathology Report', folder: 'Lab results' },
    vaccination_record: { shelf: 'others', label: 'Vaccination Record', folder: 'Other documents' },
    other: { shelf: 'others', label: 'Document', folder: 'Other documents' },
  };
  it('the table names every document type', () => expect(Object.keys(types).sort()).toEqual([...DOCUMENT_TYPES].sort()));

  it.each(CLIENTS.flatMap((client) => DOCUMENT_TYPES.map((type) => [client, type] as const)))('%s: %s', async (client, type) => {
    const { shelf, originals } = await land(client, personRecord('female'), letter(type));
    const { shelf: at, label, folder } = types[type];
    expect(shelf).toEqual({ scans: [], others: [], [at]: [{ title: `Invented ${type}`, label }] });
    expect(originals).toEqual([expect.stringMatching(new RegExp(`^${folder}/${DAY} Invented ${type} \\w+\\.pdf$`))]);
  });

  it.each(CLIENTS)('%s: a lab report\'s original is in Lab results, off the shelves, with its rows linked', async (client) => {
    const { shelf, originals, record } = await land(client, personRecord('female'), report({ additionalValues: [{ name: 'ferritin', value: 90, unit: 'µg/L' }, { name: 'sodium', value: 140, unit: 'mmol/L' }] }));
    expect(shelf).toEqual({ scans: [], others: [] });
    expect(originals).toEqual([expect.stringMatching(/^Lab results\//)]);
    expect(record.labValues).toHaveLength(2);
    expect(record.documents.map((d) => d.metadata?.[LAB_ARCHIVE_ROWS])).toEqual([record.labValues.map((r) => rootIdOf(r.id))]);
  });
});

describe('US-13 AC32: every screening a document can name', () => {
  const words = (pattern: RegExp) => pattern.exec(UNIFIED_SYSTEM_PROMPT)![1].split(', ');
  const scans = ['colonoscopy', 'mri', 'ct', 'dexa', 'mammogram', 'ultrasound', 'xray', 'echocardiogram', 'other', 'none'];
  // row: ticked, and once its result is given the row shows month and result.
  // gap: ticked and saved, but the row stays blank, because the scan names no method.
  // letter: no box. The document alone is saved, and the row stays as it was.
  const table: Partial<Record<ScreeningId, string>> = {
    //          colonoscopy mri ct dexa mammogram ultrasound xray echocardiogram other none
    colorectal: 'row gap gap gap gap gap gap gap gap gap',
    breast: 'gap gap gap gap row gap gap gap gap gap',
    cervical: 'gap gap gap gap gap gap gap gap gap gap',
    lung: 'gap gap gap gap gap gap gap gap gap gap',
    prostate: 'letter letter letter letter letter letter letter letter letter letter',
    dexa: 'gap gap gap row gap gap gap gap gap gap',
  };
  it('the table names every dated screening and every scan type the reader may return', () => {
    expect(Object.keys(table)).toEqual(SCREENING_RULES.filter((r) => r.dateKey).map((r) => r.id));
    expect(words(/screeningType \(one of: ([^—]+) —/).sort()).toEqual(Object.keys(table).sort());
    expect(scans).toEqual([...words(/scanType \(([^)]+)\)/), 'none']);
  });

  const rows: Record<string, [string, string]> = {
    colonoscopy: ['colonoscopy_10yr', `Colonoscopy (every 10 years) · ${MONTH} · Normal`],
    mammogram: ['annual', `Annual · ${MONTH} · Normal`],
    dexa: ['dexa_scan', `${MONTH} · Normal`],
  };
  const cases = Object.entries(table).flatMap(([id, line]) => line.split(' ').map((want, i) => [id as ScreeningId, scans[i], want] as const));
  it.each(CLIENTS.flatMap((client) => cases.map((c) => [client, ...c] as const)))('%s: %s by %s: %s', async (client, id, scan, want) => {
    const extraction = letter('scan_result', { screeningType: id, ...(scan === 'none' ? {} : { scanType: scan }) });
    const blank = await land(client, personRecord(sexOf(id)), extraction);
    expect(blank.shelf.scans).toHaveLength(1);
    expect(blank.screening(id)).toBeNull();
    const box = blank.review.letters[0]?.screening;
    if (want === 'letter') {
      expect(box).toBeUndefined();
      expect(answers(blank, id).filter(Boolean)).toEqual([]);
      return;
    }
    // With no result yet, nothing but the document is saved, and the review says so.
    expect(box).toMatchObject({ checked: true, disabled: false, result: { value: '', hint: expect.stringContaining(SCREENING_BOX_TEXT.noResult(false)) as string } });
    expect(answers(blank, id).filter(Boolean)).toEqual([]);
    const saved = await land(client, personRecord(sexOf(id)), extraction, { result: 'normal' });
    if (want === 'row') {
      const [method, text] = rows[scan];
      expect(answers(saved, id)).toEqual([method, DAY, 'normal']);
      expect(saved.screening(id)).toBe(text);
      return;
    }
    expect(answers(saved, id).slice(1)).toEqual([DAY, 'normal']);
    expect(saved.screening(id), 'the gap is closed: change this line to row').toBeNull();
  });

  // The scan the reader gives for each stored method.
  const byMethod: Record<string, string> = {
    fit_annual: 'other', colonoscopy_10yr: 'colonoscopy', 'colorectal other': 'other', annual: 'mammogram', biennial: 'mammogram',
    hpv_every_5yr: 'other', hpv_self_every_3yr: 'other', cotest_every_5yr: 'other', pap_every_3yr: 'none', 'cervical other': 'other', annual_ldct: 'ct', dexa_scan: 'dexa',
  };
  const methods = SCREENING_RULES.filter((r) => r.result).flatMap((r) => r.choice.options.filter((o) => o.months).map((o) => ({ rule: r, method: o.value, scan: byMethod[o.value] ?? byMethod[`${r.id} ${o.value}`] })));
  it.each(CLIENTS.flatMap((client) => methods.map((m) => [client, m.rule.id, m.method, m.scan, m.rule] as const)))('%s: %s with %s stored, by %s: the row moves to the new test', async (client, id, method, scan, rule) => {
    expect(scan, 'name the scan for this method').toBeDefined();
    const stored = { [rule.choice.key]: method, [rule.dateKey!]: '2020-03', [rule.result!.key]: 'normal' };
    const extraction = letter('scan_result', { screeningType: id, ...(scan === 'none' ? {} : { scanType: scan }) });
    const saved = await land(client, personRecord(sexOf(id), stored), extraction, { result: 'normal' });
    expect(saved.screening(id)).toContain(`${MONTH} · Normal`);
    expect(answers(saved, id)[0]).toBe(method);
  });

  it.each(CLIENTS.flatMap((client) => [['Negative', 'Normal'], ['Positive', 'Abnormal']].map(([printed, word]) => [client, printed, word] as const)))('%s: a %s FIT in a lab report starts ticked and shows as %s', async (client, printed, word) => {
    const extraction = report({ stoolTests: [{ name: 'FIT', result: printed, range: '', flag: '', day: DAY, unit: '', symptoms: '', previous: false }] });
    const saved = await land(client, personRecord('female'), extraction);
    expect(saved.review.fits).toMatchObject([{ ready: true, screening: { checked: true } }]);
    expect(answers(saved, 'colorectal')).toEqual(['fit_annual', DAY, word.toLowerCase()]);
    expect(saved.screening('colorectal')).toContain(`FIT test (annual) · ${MONTH} · ${word}`);
  });
});
