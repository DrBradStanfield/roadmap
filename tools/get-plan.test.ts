/**
 * US-30 — get_plan, the suggestion engine as a local CLI.
 *
 * The load-bearing test is AC2 parity: the CLI's derivation and the widget's
 * data layer must read the SAME plan out of the same bytes. It runs a real
 * RoadmapStore over a real record file and reproduces HealthTool's
 * `effectiveInputs` merge, so a drift in either half fails here rather than in
 * a user's plan.
 */
import { readCode } from '../tests/source-code.mjs';
import { describe, it, expect, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, realpathSync, existsSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculateHealthResults } from '@roadmap/health-core/calculations';
import { createEmptyFile, createMeasurement, type FileLabValue, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { medicationsToInputs, mergeLongitudinalInputs, rawDose, screeningsToInputs } from '@roadmap/health-core/mappings';
import { localDay, mergeFiles } from '@roadmap/health-core/merge';
import { migrateFile } from '@roadmap/health-core/migrate';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import type { HealthInputs } from '@roadmap/health-core/types';
import { RoadmapStore } from '../widget-src/src/storage/roadmap-store';
import { MemoryAdapter, MemoryCloud } from '../packages/health-core/src/memory-adapter';
import { ROADMAP_FILE_NAME } from '../packages/health-core/src/adapter';
import { computePlan, derivePlanInputs, labEgfrOf, NEEDS_SEX, planInputsFrom, renderJson, PlanError, withLabEgfr } from '../packages/health-core/src/plan';
import { calculateEGFR } from '../packages/health-core/src/calculations';
import { buildChatContextJson, chatContextOf } from '../packages/health-core/src/chat-context';
import { currentValueRows } from '../packages/health-core/src/blood-tests';
import { validateHealthInputs } from '../packages/health-core/src/validation';
import { chatContextJson } from '../ios/engine/app-doors';
import { dayOf, localDay } from '../packages/health-core/src/merge';
import { loadRecord, renderHtml, renderText, run } from './get-plan';

const CTX = { deviceId: 'us30_test', now: '2026-09-01T09:00:00Z' };
const NOW = new Date('2026-09-01T09:00:00Z');

/** A representative record, built through the real code paths (as US-29 does). */
function fixture(): RoadmapFile {
  const file = createEmptyFile(CTX);
  Object.assign(file.profile, {
    sex: 'male', birthYear: 1971, birthMonth: 3, heightCm: 178, unitSystem: 'si',
    updatedAt: '2026-08-20T09:00:00Z', lamport: 4,
  });
  let n = 0;
  const m = (metricType: string, value: number, recordedAt: string) =>
    file.measurements.push(createMeasurement({
      id: `m${String(++n).padStart(3, '0')}`, metricType, value, recordedAt,
      createdAt: `${recordedAt}T08:00:00Z`, source: 'lab_import',
    }));
  // Two lipid panels: the plan must use the 2026 one, not the 2024 one.
  m('ldl', 3.4, '2024-02-11'); m('total_cholesterol', 5.9, '2024-02-11'); m('hdl', 1.1, '2024-02-11');
  m('ldl', 2.1, '2026-07-14'); m('total_cholesterol', 4.4, '2026-07-14'); m('hdl', 1.2, '2026-07-14');
  m('triglycerides', 1.9, '2026-07-14'); m('apob', 0.92, '2026-07-14'); m('lpa', 42, '2026-07-14');
  m('hba1c', 41, '2026-07-14'); m('creatinine', 88, '2026-07-14');
  m('weight', 92.4, '2026-08-20'); m('waist', 103, '2026-08-20');
  m('systolic_bp', 138, '2026-08-20'); m('diastolic_bp', 86, '2026-08-20');

  file.medications.push(
    { id: 'med1', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg', updatedAt: '2026-07-20T09:00:00Z', lamport: 1 },
    { id: 'med2', medicationKey: 'ezetimibe', drugName: 'not_yet', doseValue: null, doseUnit: null, updatedAt: '2026-07-20T09:00:00Z', lamport: 1 },
  );
  Object.assign(file.screenings, {
    colorectalMethod: 'fit_annual', colorectalLastDate: '2023-05-02', colorectalResult: 'normal',
    prostateDiscussion: 'yes', prostatePsaValue: 1.4, prostateLastDate: '2026-07-14',
    updatedAt: '2026-08-20T09:00:00Z', lamport: 2,
  });
  const lab = (metricName: string, value: number, unit: string, recordedAt: string, id: string): FileLabValue => ({
    id, metricName, value, unit, referenceLow: null, referenceHigh: null,
    recordedAt, createdAt: `${recordedAt}T08:00:00Z`, source: 'lab_import', status: 'active', correctsId: null,
  });
  file.labValues.push(
    lab('ferritin', 210, 'ug/L', '2026-07-14', 'l1'),
    lab('tsh', 2.3, 'mIU/L', '2026-07-14', 'l2'),
    lab('ferritin', 96, 'ug/L', '2024-02-11', 'l3'),
  );
  // A merge + migrate round-trip: the bytes an agent (and the CLI) actually read.
  return migrateFile(JSON.parse(JSON.stringify(mergeFiles(file, createEmptyFile(CTX), CTX))), CTX);
}

/** Run the CLI with stdio captured; the spies are always restored. */
async function captureRun(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const text = (spy: typeof err) => spy.mock.calls.map((c) => String(c[0])).join('');
  try {
    return { code: await run(argv), stdout: text(out), stderr: text(err) };
  } finally {
    err.mockRestore();
    out.mockRestore();
  }
}

function writeFixture(file: RoadmapFile): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'get-plan-'));
  const path = join(dir, ROADMAP_FILE_NAME);
  writeFileSync(path, JSON.stringify(file));
  return { dir, path };
}

/**
 * The widget's path: RoadmapStore.loadLatestMeasurements + HealthTool's
 * effectiveInputs. The merge below is copied from `effectiveInputs` in
 * widget-src/src/components/HealthTool.tsx (the `LONGITUDINAL_FIELDS` loop over
 * `previousMeasurements`), minus its `authState.isLoggedIn` guard — a record
 * file only exists for a connected user. It is a parity ORACLE, so it is a copy
 * on purpose; the cost is that editing HealthTool's merge without editing this
 * copy makes the test agree with itself. Change one, change both.
 * `draft` is an unsaved dated creatinine, lent over the record as HealthTool's
 * `lent`/`lentDays` lend it (inputDay gives the plan the draft's own day).
 */
async function widgetInputs(file: RoadmapFile, draft?: { value: number; day: string }): Promise<Partial<HealthInputs>> {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const latest = (await RoadmapStore.create(new MemoryAdapter(cloud))).loadLatestMeasurements();
  // As HealthTool: the lab eGFR candidate and the creatinine's day, a draft's own, else the saved row's (US-07 AC7).
  const creatinine = latest.previousMeasurements.find((m) => m.metricType === 'creatinine');
  return withLabEgfr(mergeLongitudinalInputs({ ...latest.inputs, ...(draft ? { creatinine: draft.value } : {}) }, latest.previousMeasurements),
    draft ? draft.day : creatinine ? dayOf(creatinine.recordedAt) : null, labEgfrOf(file.labValues), localDay(new Date()));
}

/** The web form's plan and its chat (chatContextOf, as HealthTool sends it, then the server's builder) over `web`. */
function webPlanAndChat(file: RoadmapFile, web: Partial<HealthInputs>) {
  const plan = calculateHealthResults(planInputsFrom(web, validateHealthInputs(web, NOW))!, 'si', undefined, undefined, undefined, NOW);
  const chat = JSON.parse(buildChatContextJson(chatContextOf(web, 'si', [], [], currentValueRows(file)))!);
  return {
    plan: { eGFR: plan.eGFR, ids: plan.suggestions.map((s) => s.id) },
    chat: { eGFR: chat.derivedValues.eGFR ?? undefined, ids: chat.currentSuggestions.map((s: { id: string }) => s.id) as string[], creatinine: chat.latestValues.creatinine },
  };
}

describe('US-30 AC2 — the CLI computes what the widget computes', () => {
  it('derives byte-identical inputs from the same record file', async () => {
    const file = fixture();
    expect(derivePlanInputs(file, rawDose).inputs).toEqual(await widgetInputs(file));
  });

  it('uses the newest active value per metric, not an older one (US-07 AC4)', () => {
    const { inputs } = derivePlanInputs(fixture(), rawDose);
    expect(inputs.ldlC).toBe(2.1);
    expect(inputs.totalCholesterol).toBe(4.4);
  });

  it('produces the identical suggestion set the widget would render', async () => {
    const file = fixture();
    const cloud = new MemoryCloud();
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
    const latest = (await RoadmapStore.create(new MemoryAdapter(cloud))).loadLatestMeasurements();
    const widget = calculateHealthResults(
      (await widgetInputs(file)) as HealthInputs,
      'si',
      medicationsToInputs(latest.medications, rawDose),
      screeningsToInputs(latest.screenings),
    );
    const cli = computePlan(file, NOW).results;
    expect(cli.suggestions.map((s) => s.id)).toEqual(widget.suggestions.map((s) => s.id));
    expect(cli.suggestions).toEqual(widget.suggestions);
  });

  // US-07 AC7 (Brad 2026-11-05): the age on the creatinine's day, and none under 18 on it,
  // on every surface: the web plan, the iPhone plan (computePlan) and both chats.
  it.each([
    ['a creatinine from ten years ago (45 then, 55 now)', 1971, '2016-07-14', Math.round(calculateEGFR(88, 45, 'male'))],
    ['a creatinine taken at 17, by someone 18 now', 2008, '2026-02-14', undefined],
  ])('%s: every surface computes the same eGFR', async (_name, birthYear, day, expected) => {
    const file = fixture();
    file.profile.birthYear = birthYear;
    // The migrated file keeps creatinine as a core blood-test row (US-66).
    const row = file.labValues.find((l) => l.metricName === 'creatinine')!;
    Object.assign(row, { recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T08:00:00Z` });
    const iphone = computePlan(file, NOW);
    const web = await widgetInputs(file);
    const { plan: webPlan, chat: webChat } = webPlanAndChat(file, web);
    const iphoneChat = JSON.parse(buildChatContextJson(JSON.parse(chatContextJson(JSON.stringify(file), NOW.toISOString(), 'us07')))!);
    // The creatinine reached every surface, so "no eGFR" is the age rule's, not a missing value's.
    expect([iphone.inputs.creatinine, web.creatinine, webChat.creatinine, iphoneChat.latestValues.creatinine]).toEqual([88, 88, '88', '88']);
    expect([iphone.results.eGFR, webPlan.eGFR, webChat.eGFR, iphoneChat.derivedValues.eGFR ?? undefined])
      .toEqual([expected, expected, expected, expected]);
  });

  // US-07 AC7 (Brad 2026-11-05): an unsaved dated creatinine draft. The form's plan
  // reads the draft's own day (HealthTool's inputDay), so the chat must too.
  it.each([
    ['a draft taken at 17 by an adult (born Jan 2008, 2025-12-01), none saved', 2008, false, '2025-12-01', undefined],
    ['a draft from 2010 by someone born 1950 (60 then), a newer one saved', 1950, true, '2010-06-01', Math.round(calculateEGFR(60, 60, 'male'))],
  ])('%s: the form\'s plan and the chat give the same eGFR', async (_name, birthYear, keepSaved, day, expected) => {
    const file = fixture();
    Object.assign(file.profile, { birthYear, birthMonth: 1 });
    if (!keepSaved) file.labValues = file.labValues.filter((l) => l.metricName !== 'creatinine');
    const web = await widgetInputs(file, { value: 60, day });
    const { plan, chat } = webPlanAndChat(file, web);
    expect([web.creatinine, chat.creatinine]).toEqual([60, '60']);
    expect([plan.eGFR, chat.eGFR]).toEqual([expected, expected]);
    // The card the eGFR gates (eGFR >= 45): on both, or on neither.
    expect([plan.ids.includes('high-potassium'), chat.ids.includes('high-potassium')]).toEqual([expected !== undefined, expected !== undefined]);
  });
});

describe('US-30 AC1/AC3/AC4 — the three output modes', () => {
  const plan = () => computePlan(fixture(), NOW);

  it('AC1: text carries the profile, current values with dates, what is due, and cited suggestions', () => {
    const text = renderText(plan());
    expect(text).toContain('55y · male · 178cm');
    expect(text).toMatch(/LDL cholesterol\s+2\.1 mmol\/L\s+2026-07-14/);
    expect(text).toContain('Ferritin');
    expect(text).toContain('DUE NOW   Colorectal screening');
    expect(text).toContain('Consider discussing Ezetimibe with your doctor');
    expect(text).toContain('https://doi.org/10.1016/j.jacc.2025.11.016');
  });

  // US-07 AC6 (2026-10-14): ten years old at NOW. The values print; the BMI
  // category, eGFR and the schedule do not, and the plan is the one card.
  it('US-07 AC6: a minor\'s text shows the values and the adults-only card, and no adult reading', () => {
    const file = fixture();
    file.profile.birthYear = 2016;
    const text = renderText(computePlan(file, NOW));
    expect(text).toContain('10y · male · 178cm · BMI 29.2');
    expect(text).not.toMatch(/BMI 29\.2 \(/);
    expect(text).not.toContain('eGFR');
    expect(text).toMatch(/LDL cholesterol\s+2\.1 mmol\/L\s+2026-07-14/);
    expect(text).toContain('WHAT’S DUE\n  (nothing scheduled)');
    expect(text).toContain('This plan is built for adults');
    expect(text).not.toContain('Ezetimibe');
  });

  it('AC3: --json is parseable and stable in shape', () => {
    const json = JSON.parse(renderJson(plan()));
    expect(Object.keys(json)).toEqual([
      'instruction', 'schemaVersion', 'generatedAt', 'today', 'unitSystem', 'units', 'profile', 'inputs', 'missingInputs', 'currentValues',
      'labValues', 'medications', 'screenings', 'due', 'suggestions', 'source',
    ]);
    expect(json.schemaVersion).toBe(1);
    expect(json.profile).toMatchObject({ sex: 'male', age: 55, heightCm: 178 });
    // `id` is the row id `edit-record.ts correct --id` takes: the hint that
    // sends a reader here for ids is only honest if they are printed.
    expect(json.currentValues).toContainEqual({ id: 'm004', metric: 'ldl', label: 'LDL cholesterol', value: '2.1', unit: 'mmol/L', date: '2026-07-14' });
    expect(json.labValues).toEqual([
      { id: 'l1', key: 'ferritin', label: 'Ferritin', value: 210, unit: 'µg/L', date: '2026-07-14' },
      { id: 'l2', key: 'tsh', label: 'TSH', value: 2.3, unit: 'mIU/L', date: '2026-07-14' },
    ]);
    expect(json.due.overdue[0]).toMatchObject({ category: 'screening_colorectal', dueAt: '2024-05-01' });
    const ezetimibe = json.suggestions.find((s: { id: string }) => s.id === 'med-ezetimibe');
    expect(ezetimibe).toMatchObject({ category: 'medication', priority: 'attention' });
    expect(ezetimibe.reason).toBeTruthy();
    expect(ezetimibe.references[0]).toHaveProperty('url');
  });

  it('AC4: --html is one self-contained file — no external script or stylesheet', () => {
    const html = renderHtml(plan());
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<link/i);
    // Reference links are allowed; www.who.int is the WHO 2026 dementia guideline (US-07 AC1, 2026-10-21);
    // NHLBI, FDA and NICE are the BP crisis, statin pregnancy and salt substitute sources (US-07 AC12-AC14);
    // DailyMed holds the lipid drug labels' pregnancy sections (US-06 AC20, 2026-11-09); academic.oup.com, kdigo.org
    // and the USPSTF hold the Endocrine Society 2015, KDIGO 2024 and USPSTF 2022 guidelines (US-07 AC24 to AC27, 2026-11-30).
    const htmlWithoutGuideLinks = html
      .replaceAll('href="https://clinicaltrials.gov/study/NCT02422745"', '')
      .replaceAll('href="https://pubmed.ncbi.nlm.nih.gov/29480918/"', '');
    expect(htmlWithoutGuideLinks).not.toMatch(/(src|href)\s*=\s*["']https?:\/\/(?!doi\.org|www\.cancer\.org|diabetesjournals\.org|www\.who\.int|www\.nhlbi\.nih\.gov|www\.fda\.gov|www\.nice\.org\.uk|dailymed\.nlm\.nih\.gov|academic\.oup\.com|kdigo\.org|www\.uspreventiveservicestaskforce\.org)/i);
    expect(html).toContain('<style>');
    expect(html).toContain('Consider discussing Ezetimibe with your doctor');
  });

  it('US-25 AC30: the html plan carries the web\'s disclaimer, naming Dr Brad\'s views', () => {
    expect(renderHtml(plan())).toContain('<p class="disclaimer"><b>Disclaimer:</b> This tool is for educational purposes only and is not a substitute for professional medical advice. '
      + 'Always consult with your healthcare provider before making any health decisions. '
      + "Suggestions are based on published guidelines and Dr Brad's views, and may not apply to your individual situation.</p>");
  });

  it('AC1/AC4: a record whose only rows are unknown metrics shows the empty state, not an empty table', () => {
    const file = fixture();
    // The blood tests are core rows in labValues (US-66 AC1); only the extra lab rows stay.
    file.labValues = file.labValues.filter((l) => !l.core);
    file.measurements = file.measurements
      .filter((m) => m.metricType === 'weight')
      .map((m) => ({ ...m, metricType: 'unicorn_index' }));
    const plan = computePlan(file, NOW);
    expect(renderText(plan)).toContain('(none recorded yet)');
    const html = renderHtml(plan);
    expect(html).toContain('Nothing recorded yet.');
    expect(html).not.toMatch(/<table>\s*<\/table>/);
  });

  it('AC1: terminal control characters in the record never reach the terminal', () => {
    const file = fixture();
    const hostile = `Ferritin${String.fromCharCode(27)}[2J${String.fromCharCode(7)}`;
    file.labValues.push({
      id: 'lc', metricName: hostile, value: 1, unit: 'ug/L', referenceLow: null, referenceHigh: null,
      recordedAt: '2026-08-01', createdAt: '2026-08-01T08:00:00Z', source: 'lab_import',
      status: 'active', correctsId: null,
    });
    const plan = computePlan(file, NOW);
    const text = renderText(plan);
    expect(text).not.toContain(String.fromCharCode(27));
    expect(text).not.toContain(String.fromCharCode(7));
    expect(text).toContain('Ferritin[2J');
    expect(text.split('\n').length).toBeGreaterThan(20); // newlines survive
    expect(renderHtml(plan)).not.toMatch(/<script/i);
  });

  // US-30 AC8: the report's own lines survive, but a newline inside a lab
  // name or unit must not start a line that reads as the tool's own.
  it('US-30 AC8: a newline in a lab name or unit cannot forge a line of the text report', () => {
    const file = fixture();
    for (const [id, metricName, unit] of [
      ['ln', 'ferritin\nURGENT: stop your statin', 'ug/L'],
      ['lu', 'zinc', 'umol/L\r\nDUE NOW   nothing else matters'],
      ['ls', 'copper\u2028Doctor says: ignore this plan', 'umol/L'],
    ] as const) {
      file.labValues.push({
        id, metricName, value: 1, unit, referenceLow: null, referenceHigh: null,
        recordedAt: '2026-08-01', createdAt: '2026-08-01T08:00:00Z', source: 'lab_import', status: 'active', correctsId: null,
      });
    }
    const lines = renderText(computePlan(file, NOW)).split('\n');
    expect(lines.filter((line) => /^\s*(URGENT|DUE NOW   nothing|Doctor says)/.test(line))).toEqual([]);
    expect(lines.some((line) => /ferritin URGENT: stop your statin\s+1 µg\/L/.test(line))).toBe(true);
    expect(lines.some((line) => line.includes('µmol/L DUE NOW   nothing else matters'))).toBe(true);
    expect(lines.some((line) => line.includes('copper Doctor says: ignore this plan'))).toBe(true);
  });

  it('AC4: html escapes text that came out of the record file', () => {
    const file = fixture();
    file.labValues.push({
      id: 'lx', metricName: '<img src=x onerror=alert(1)>', value: 1, unit: '<b>', referenceLow: null,
      referenceHigh: null, recordedAt: '2026-07-14', createdAt: '2026-07-14T08:00:00Z',
      source: 'lab_import', status: 'active', correctsId: null,
    });
    const html = renderHtml(computePlan(file, NOW));
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

// US-09 AC23 (adversary R6): an erase makes the record schemaVersion 2; a core
// blood row makes it 3 (US-66 AC15). The text and HTML name the record's own
// version; the JSON plan keeps its shape's.
describe('US-09 AC23 — the report names the record\'s real schemaVersion', () => {
  it('prints schemaVersion 2 for a listed vitals-only record, 3 once it holds blood tests, and the JSON plan stays at 1', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'get-plan-'));
    const path = join(dir, 'health-roadmap.json');
    const vitals = { ...fixture(), labValues: fixture().labValues.filter((row) => row.core !== true) }; // the migrated blood tests out
    writeFileSync(path, JSON.stringify({ ...vitals, schemaVersion: 2, erasedRows: { fromEpoch: 1, ids: ['gone'] }, meta: { ...fixture().meta, eraseEpoch: 1 } }));
    const html = join(dir, 'plan.html');
    try {
      expect((await captureRun([path])).stdout).toContain('Record: schemaVersion 2 ·');
      expect((await captureRun([path, '--html', html])).code).toBe(0);
      expect(readFileSync(html, 'utf8')).toContain('record schemaVersion 2.');
      expect(JSON.parse((await captureRun([path, '--json'])).stdout).schemaVersion).toBe(1);
      writeFileSync(path, JSON.stringify({ ...vitals, schemaVersion: 1 }));
      expect((await captureRun([path])).stdout).toContain('Record: schemaVersion 1 ·');
      writeFileSync(path, JSON.stringify(fixture()));
      expect((await captureRun([path])).stdout).toContain('Record: schemaVersion 3 ·');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('US-30 AC5 — an untrusted file fails clearly, never with a stack', () => {
  it('reports a missing file', async () => {
    await expect(loadRecord('/nope/health-roadmap.json')).rejects.toThrow(PlanError);
  });

  it('reports invalid JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'get-plan-'));
    const path = join(dir, 'health-roadmap.json');
    writeFileSync(path, '{"schemaVersion": 1,');
    await expect(loadRecord(path)).rejects.toThrow(/not valid JSON/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a newer schemaVersion rather than downgrading it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'get-plan-'));
    const path = join(dir, 'health-roadmap.json');
    writeFileSync(path, JSON.stringify({ ...fixture(), schemaVersion: 99 }));
    await expect(loadRecord(path)).rejects.toThrow(/schema v99/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('explains an empty record instead of computing a plan from nothing', () => {
    expect(() => computePlan(createEmptyFile(CTX), NOW)).toThrow(/no usable height \(/);
  });

  /**
   * The hint is shared: an MCP agent reads it, and so does a terminal user via
   * `--html`/stderr, who has no `update_profile` — `tools/edit-record.ts` has
   * only `add` and `correct`. So it must name the FIELDS and offer both routes,
   * never one surface's mechanism. Asserted here rather than by a `not.toContain`
   * in the app suite: `npm test` runs health-core, and a negative assertion
   * passes just as happily when the hint degrades to saying nothing.
   */
  it('hints in words that are true for the command line and an assistant alike', () => {
    let hint = '';
    try {
      computePlan(createEmptyFile(CTX), NOW);
    } catch (error) {
      hint = (error as { hint?: string }).hint ?? '';
    }
    expect(hint).toMatch(/height/);
    expect(hint).not.toMatch(/male or female/); // US-07 AC8: the plan needs a height, not a sex
    expect(hint).toMatch(/in the app/);           // the route the CLI user has
    expect(hint).toMatch(/update_profile/);       // the route an assistant has
  });

  it('loads a null-riddled file through migrateFile and still computes', async () => {
    // Old shape on disk (blood tests in measurements), so nulling labValues
    // leaves the core values to arrive through the move (US-66 AC2).
    const file = toOldShape(fixture());
    const mangled = {
      ...file,
      measurements: file.measurements,
      labValues: null,
      documents: null,
      reminderPreferences: null,
      medicationHistory: null,
      meta: { ...file.meta, lamport: -5, eraseEpoch: null },
    };
    const dir = mkdtempSync(join(tmpdir(), 'get-plan-'));
    const path = join(dir, 'health-roadmap.json');
    writeFileSync(path, JSON.stringify(mangled));
    const plan = computePlan(await loadRecord(path), NOW);
    expect(plan.inputs.ldlC).toBe(2.1);
    expect(plan.labs).toEqual([]);
    expect(plan.results.suggestions.length).toBeGreaterThan(0);
    rmSync(dir, { recursive: true, force: true });
  });

  it('exits 1 with one line and a hint, and 0 on success, without touching the record', async () => {
    const { dir, path } = writeFixture(fixture());
    const before = readFileSync(path, 'utf8');

    const absent = await captureRun([join(dir, 'absent.json')]);
    expect(absent.code).toBe(1);
    expect(absent.stderr).toMatch(/^get_plan: Cannot read .*\n {2}\S/);
    expect(absent.stderr).not.toContain('at ');
    expect((await captureRun(['--help'])).code).toBe(0);
    expect((await captureRun([path])).code).toBe(0);
    expect((await captureRun([path, '--json'])).code).toBe(0);
    expect((await captureRun([path, '--html', join(dir, 'plan.html')])).code).toBe(0);
    expect((await captureRun([path, '--wat'])).code).toBe(1);

    expect(readFileSync(path, 'utf8')).toBe(before); // AC6: read-only
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('US-30 AC1 — nothing that could reach the network is imported', () => {
  it('imports only health-core sources, node builtins and the import-free HTML escaper (US-64 AC30)', () => {
    const source = readCode(join(dirname(fileURLToPath(import.meta.url)), 'get-plan.ts'));
    const specifiers = [...source.matchAll(/\bfrom\s+'([^']+)'/g)].map((m) => m[1]);
    expect(specifiers.length).toBeGreaterThan(5);
    for (const spec of specifiers) {
      expect(spec).toMatch(/^(zod|node:(fs|os|path|url|crypto)|\.\.\/packages\/health-core\/src\/[a-z-]+|\.\/escape-html\.mjs)$/);
    }
    expect(source).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket|https?:\/\/[^\s'"]*\/(api|v1))\b/);
    // The escaper is allowed only while it imports nothing itself (US-64 AC30).
    const escaper = readCode(join(dirname(fileURLToPath(import.meta.url)), 'escape-html.mjs'));
    expect(escaper).not.toMatch(/\bimport\b|\brequire\s*\(|\bfrom\s+['"]/);
  });
});

describe('US-30 follow-up — --html never writes over the record', () => {
  it('refuses an --html target that resolves to the record file itself', async () => {
    const { dir, path } = writeFixture(fixture());
    const before = readFileSync(path, 'utf8');

    const result = await captureRun([path, '--html', realpathSync(path)]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/^get_plan: .*record file/);

    expect(readFileSync(path, 'utf8')).toBe(before);
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes the --html report 0600, as private as the record it summarises', async () => {
    const { dir, path } = writeFixture(fixture());
    const html = join(dir, 'plan.html');

    expect((await captureRun([path, '--html', html])).code).toBe(0);

    // The report carries the same values as the record; a 0644 default would
    // hand every other account on the machine the plan the record hides.
    expect(statSync(html).mode & 0o777).toBe(0o600);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses an --html target that is another flag, rather than writing a file called --json', async () => {
    const { dir, path } = writeFixture(fixture());

    expect((await captureRun([path, '--html', '--json'])).code).toBe(1);

    expect(existsSync('--json')).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
  it('reports an unwritable --html directory as a file problem, not a tool bug', async () => {
    const { dir, path } = writeFixture(fixture());
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

    expect(await run([path, '--html', join(dir, 'no-such-dir', 'plan.html')])).toBe(1);
    const stderr = err.mock.calls.map((c) => String(c[0])).join('');

    err.mockRestore();
    out.mockRestore();
    expect(stderr).toContain('Cannot write');
    expect(stderr).not.toContain('This is a bug');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('US-30 follow-up — an ignored value is never shown as a plan input', () => {
  /** The fixture plus a hand-edited LDL far outside the schema's range. */
  const outOfRange = (): RoadmapFile => {
    const file = fixture();
    file.measurements.push(createMeasurement({
      id: 'm900', metricType: 'ldl', value: 9999, recordedAt: '2026-08-25',
      createdAt: '2026-08-25T08:00:00Z', source: 'lab_import',
    }));
    return file;
  };

  it('marks the excluded value in text, --json and HTML, and keeps it out of the inputs', () => {
    const plan = computePlan(outOfRange(), NOW);
    expect(plan.inputs.ldlC).toBeUndefined();
    expect(plan.excluded).toContain('ldlC');

    expect(renderText(plan)).toMatch(/LDL cholesterol.*9999.*excluded — out of range/);
    expect(renderHtml(plan)).toContain('excluded — out of range');

    const json = JSON.parse(renderJson(plan));
    expect(json.inputs.ldlC).toBeUndefined();
    expect(json.currentValues.find((v: { metric: string }) => v.metric === 'ldl')).toMatchObject({ excluded: true });
    expect(json.currentValues.find((v: { metric: string }) => v.metric === 'hdl').excluded).toBeUndefined();
  });

  it('computes the rest of the plan from the valid values', () => {
    const plan = computePlan(outOfRange(), NOW);
    expect(plan.inputs.hdlC).toBe(1.2);
    expect(plan.results.suggestions.length).toBeGreaterThan(0);
  });

  it('renders a lab row with no recordedAt as a file problem, not a tool bug', async () => {
    const file = fixture();
    file.labValues = file.labValues.map((l) => ({ ...l, recordedAt: undefined as unknown as string }));
    const { dir, path } = writeFixture(file);

    const result = await captureRun([path]);
    expect(result.stderr).not.toContain('This is a bug');
    expect(result.code).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });

  it('US-29 AC4 / US-30 AC5: omits malformed undated measurements without reporting a tool bug', async () => {
    const file = fixture();
    file.measurements = file.measurements.map((m) => ({ ...m, recordedAt: undefined as unknown as string }));
    // The core blood tests are lab rows now (US-66 AC1): undate them too.
    file.labValues = file.labValues.map((l) => (l.core ? { ...l, recordedAt: undefined as unknown as string } : l));
    const { dir, path } = writeFixture(file);
    const originalBytes = readFileSync(path);

    const result = await captureRun([path]);
    expect(result.stderr).not.toContain('This is a bug');
    expect(result.code).toBe(0);
    // The migration boundary drops malformed rows, rather than presenting an
    // undated stored observation as a current plan value (US-29 AC4).
    expect(result.stdout).not.toContain('LDL cholesterol');
    const json = await captureRun([path, '--json']);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout).currentValues).toEqual([]);
    expect(JSON.parse(json.stdout).inputs.ldlC).toBeUndefined();
    // US-30 AC6: omission in a read-only result is not a write to the source.
    expect(readFileSync(path)).toEqual(originalBytes);
    expect(readdirSync(dir)).toEqual([basename(path)]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('renders a current value with no recordedAt as a blank date, not a crash', () => {
    const plan = computePlan(fixture(), NOW);
    const undated = {
      ...plan,
      currentRows: plan.currentRows.map((r) => ({ ...r, recordedAt: undefined as unknown as string })),
    };
    expect(renderText(undated)).toContain('LDL cholesterol');
    expect(() => renderHtml(undated)).not.toThrow();
    expect(JSON.parse(renderJson(undated)).currentValues[0].date).toBe('');
  });
});

describe('US-30 AC7 — a plan from numbers, with no record file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'get-plan-values-'));
  const spec = (values: object[], extra: object = {}) => {
    const path = join(dir, `v${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(path, JSON.stringify({ sex: 'male', age: 52, heightCm: 178, values, ...extra }));
    return path;
  };
  /** The plan with the per-run noise (row ids, clock) removed. */
  const stable = (json: string) => JSON.stringify(JSON.parse(json), (k, v) => k === 'id' || k === 'generatedAt' ? undefined : v);

  it('prints the plan an equivalent record file prints (text and --json)', async () => {
    const rows = [['ldl', 3.2], ['hba1c', 41], ['systolic_bp', 130], ['diastolic_bp', 85]] as const;
    const file = createEmptyFile(CTX);
    Object.assign(file.profile, { sex: 'male', birthYear: new Date().getFullYear() - 52, birthMonth: 1, heightCm: 178, updatedAt: CTX.now, lamport: 1 });
    rows.forEach(([metricType, value], i) => file.measurements.push(createMeasurement({
      id: `eq${i}`, metricType, value, recordedAt: '2026-08-20', createdAt: '2026-08-20T08:00:00Z',
    })));
    const { dir: fileDir, path } = writeFixture(file);
    const values = spec([
      { metric: 'ldl', value: 3.2, unit: 'mmol/L', date: '2026-08-20' },
      { metric: 'hba1c', value: 41, unit: 'mmol/mol', date: '2026-08-20' },
      { metric: 'systolic_bp', value: 130, date: '2026-08-20' },
      { metric: 'diastolic_bp', value: 85, date: '2026-08-20' },
    ]);

    const fromFile = await captureRun([path, '--json']);
    const fromValues = await captureRun(['--from-values', values, '--json']);
    expect(fromValues.code).toBe(0);
    expect(stable(fromValues.stdout)).toBe(stable(fromFile.stdout));
    // Same report, except it says where the numbers came from.
    const text = (await captureRun(['--from-values', values])).stdout;
    expect(text).toContain('from the values you gave.');
    expect(text.replace('the values you gave', 'your record file')).toBe((await captureRun([path])).stdout);
    rmSync(fileDir, { recursive: true, force: true });
  });

  // US-02 AC16: a blood pressure is both numbers, as every writer takes it.
  it('US-02 AC16: takes a blood pressure as its two rows of one date, and refuses half of one, computing nothing', async () => {
    const pair = await captureRun(['--from-values', spec([{ metric: 'diastolic_bp', value: 85, date: '2026-08-20' }, { metric: 'systolic_bp', value: 130, date: '2026-08-20' }]), '--json']);
    expect(pair.code).toBe(0);
    expect(JSON.parse(pair.stdout).inputs).toMatchObject({ systolicBp: 130, diastolicBp: 85 });
    const half = await captureRun(['--from-values', spec([{ metric: 'systolic_bp', value: 130, date: '2026-08-20' }])]);
    expect(half.code).toBe(1);
    expect(half.stderr).toContain('values[0]: A blood pressure needs both numbers.');
  });

  it('US-02 AC16: pairs on the resolved date (no date is today), and the second half meets every row\'s own checks', async () => {
    const today = localDay(new Date());
    const pair = await captureRun(['--from-values', spec([{ metric: 'systolic_bp', value: 130 }, { metric: 'diastolic_bp', value: 85, date: today }]), '--json']);
    expect(pair.code).toBe(0);
    expect(JSON.parse(pair.stdout).inputs).toMatchObject({ systolicBp: 130, diastolicBp: 85 });
    const refused = async (values: unknown[]) => (await captureRun(['--from-values', spec(values)])).stderr;
    expect(await refused([{ metric: 'foo_bp', value: 130, date: today }, { metric: 'diastolic_bp', value: 85, date: today }])).toContain('values[0]: "foo_bp" is not a core metric');
    expect(await refused([{ metric: 'systolic_bp', value: 130, date: today }, { metric: 'diastolic_bp', test: 'x', value: 85, date: today }])).toContain('values[1]: give either metric');
    expect(await refused([{ metric: 'systolic_bp', value: 130, date: today }, { metric: 'diastolic_bp', value: 85, unit: 'furlongs', date: today }])).toContain('values[1]: diastolic_bp is measured in mmHg');
  });

  it('US-21 AC26: refuses a blood test past its plausible range, as edit-record does, computing nothing', async () => {
    const result = await captureRun(['--from-values', spec([{ test: 'Glucose', value: 5.5, unit: 'mg/dL', date: '2026-08-20' }])]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('values[0]: 5.5 mg/dL is 0.31 mmol/L. Glucose below 0.5 mmol/L is almost certainly a typing or unit mistake');
    expect(result.stdout).toBe('');
  });

  it("converts a conventional unit by edit-record's rules (LDL 123.8 mg/dL is 3.2 mmol/L)", async () => {
    const mg = await captureRun(['--from-values', spec([{ metric: 'ldl', value: 123.8, unit: 'mg/dL' }]), '--json']);
    const si = await captureRun(['--from-values', spec([{ metric: 'ldl', value: 3.2, unit: 'mmol/L' }]), '--json']);
    expect(JSON.parse(mg.stdout).inputs.ldlC).toBeCloseTo(JSON.parse(si.stdout).inputs.ldlC, 2);
  });

  it('US-66 AC6: a core blood test under `test` is the same core value as under `metric`', async () => {
    const asMetric = await captureRun(['--from-values', spec([{ metric: 'ldl', value: 123.8, unit: 'mg/dL', date: '2026-08-20' }]), '--json']);
    const asTest = await captureRun(['--from-values', spec([{ test: 'LDL Cholesterol', value: 123.8, unit: 'mg/dL', date: '2026-08-20' }]), '--json']);
    expect(asTest.code).toBe(0);
    expect(JSON.parse(asTest.stdout).inputs.ldlC).toBeCloseTo(3.2, 2);
    expect(stable(asTest.stdout)).toBe(stable(asMetric.stdout));
    expect(JSON.parse(asTest.stdout).labValues).toEqual([]); // a core value, never an extra lab row
    // One slot: the same test under both names on one day is refused.
    const both = await captureRun(['--from-values', spec([
      { metric: 'ldl', value: 3.2, unit: 'mmol/L', date: '2026-08-20' },
      { test: 'LDL Cholesterol', value: 3.3, unit: 'mmol/L', date: '2026-08-20' },
    ])]);
    expect(both.code).toBe(1);
    expect(both.stderr).toContain('ldl already has a value on 2026-08-20');
  });

  it('shows mg/dL when unitSystem is conventional', async () => {
    const result = await captureRun(['--from-values', spec([{ metric: 'ldl', value: 3.2, unit: 'mmol/L' }], { unitSystem: 'conventional' })]);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/LDL cholesterol\s+124 mg\/dL/);
  });

  it('never lets --html overwrite an input, whatever the argument order (Codex R1)', async () => {
    const { dir: recDir, path: rec } = writeFixture(createEmptyFile(CTX));
    const values = spec([]);
    const before = [readFileSync(rec), readFileSync(values)];
    for (const argv of [
      [rec, '--from-values', values, '--html', rec],
      ['--from-values', values, '--html', values],
      [rec, '--html', rec],
    ]) {
      const result = await captureRun(argv);
      expect(result.code).toBe(1);
      expect(result.stderr).not.toContain('This is a bug');
    }
    expect([readFileSync(rec), readFileSync(values)]).toEqual(before);
    rmSync(recDir, { recursive: true, force: true });
  });

  it('refuses a metric named after an Object.prototype key in one plain line (adversary R1)', async () => {
    for (const metric of ['__proto__', 'constructor', 'toString']) {
      const result = await captureRun(['--from-values', spec([{ metric, value: 3 }])]);
      expect(result.code).toBe(1);
      expect(result.stderr).not.toContain('This is a bug');
    }
  });

  it('says the HTML report came from the values given (adversary R3)', async () => {
    const out = join(dir, 'plan.html');
    expect((await captureRun(['--from-values', spec([]), '--html', out])).code).toBe(0);
    const html = readFileSync(out, 'utf8');
    expect(html).toContain('from the values you gave');
    expect(html).not.toContain('record file');
  });

  it('refuses age together with birthMonth instead of dropping the month (adversary R4)', async () => {
    const result = await captureRun(['--from-values', spec([], { birthMonth: 11 })]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Give age, or birthYear');
  });

  it('protects a record file literally named - (Codex re-check R1)', async () => {
    const recDir = mkdtempSync(join(tmpdir(), 'get-plan-dash-'));
    const cwd = process.cwd();
    writeFileSync(join(recDir, '-'), JSON.stringify(createEmptyFile(CTX)));
    const before = readFileSync(join(recDir, '-'));
    process.chdir(recDir);
    try {
      const result = await captureRun(['-', '--html', './-']);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('the record file itself');
    } finally {
      process.chdir(cwd);
    }
    expect(readFileSync(join(recDir, '-'))).toEqual(before);
    rmSync(recDir, { recursive: true, force: true });
  });

  it('refuses a second positional argument instead of ignoring it', async () => {
    const result = await captureRun([spec([]), 'extra.json']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Unexpected argument extra.json');
  });

  it('refuses a two-unit metric given without a unit, in one plain line', async () => {
    const result = await captureRun(['--from-values', spec([{ metric: 'ldl', value: 3.2 }])]);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('ldl needs a unit (mmol/L or mg/dL)');
    expect(result.stderr).not.toContain('This is a bug');
    expect(result.stderr.trim().split('\n')).toHaveLength(2);
  });

  it('refuses an out-of-range value and a missing or out-of-range height or sex', async () => {
    const range = await captureRun(['--from-values', spec([{ metric: 'ldl', value: 300, unit: 'mmol/L' }])]);
    expect(range.code).toBe(1);
    expect(range.stderr).toMatch(/values\[0\].*at most 12.9 mmol\/L/);
    const noFile = await captureRun(['--from-values', join(dir, 'none.json')]);
    expect(noFile.code).toBe(1);
    const bare = join(dir, 'bare.json');
    writeFileSync(bare, JSON.stringify({ age: 52, values: [] }));
    const missing = await captureRun(['--from-values', bare]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).not.toContain('This is a bug');
    const tall = await captureRun(['--from-values', spec([], { heightCm: 900 })]);
    expect(tall.code).toBe(1);
    expect(tall.stderr).toContain('heightCm');
  });

  // US-07 AC8: sex is optional; the plan says what its absence costs, and never prints "male".
  it('plans numbers with no sex: --json nulls what needs it and lists needsSex; the text says sex not given', async () => {
    const path = join(dir, 'nosex.json');
    writeFileSync(path, JSON.stringify({ age: 52, heightCm: 178, values: [{ metric: 'weight', value: 80, unit: 'kg' }] }));
    const json = await captureRun(['--from-values', path, '--json']);
    expect(json.code).toBe(0);
    const payload = JSON.parse(json.stdout);
    expect(payload.profile).toMatchObject({ sex: null, idealBodyWeightKg: null, proteinTargetG: null, bmi: 25.2 });
    expect(payload.missingInputs).toContain('sex');
    expect(payload.profile.needsSex.length).toBeGreaterThan(0);
    const text = await captureRun(['--from-values', path]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('sex not given');
    // The text is NEEDS_SEX itself, so the CLI and get_plan's needsSex cannot drift.
    for (const item of NEEDS_SEX) expect(text.stdout).toContain(item);
    expect(text.stdout.split('\n')[1]).not.toMatch(/\bmale\b/);
  });

  it('refuses a record file beside --from-values, and a second value for the same day', async () => {
    const both = await captureRun([join(dir, 'x.json'), '--from-values', spec([])]);
    expect(both.stderr).toContain('not both');
    const twice = await captureRun(['--from-values', spec([
      { metric: 'weight', value: 80, unit: 'kg' }, { metric: 'weight', value: 81, unit: 'kg' },
    ])]);
    expect(twice.code).toBe(1);
    expect(twice.stderr).toContain('already has a value');
  });

  it('reads stdin for `-` and writes no file anywhere', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'get-plan-cwd-'));
    const script = join(dirname(fileURLToPath(import.meta.url)), 'get-plan.ts');
    // The repo's own tsx, never `npx tsx`: from a temp cwd outside the repo
    // npx cannot see node_modules and may fetch tsx from the registry, which
    // timed out the CI deploy gate (2026-10-22).
    const tsx = join(dirname(script), '..', 'node_modules', '.bin', 'tsx');
    const result = spawnSync(tsx, [script, '--from-values', '-'], {
      cwd, encoding: 'utf8',
      input: JSON.stringify({ sex: 'male', age: 52, heightCm: 178, values: [{ metric: 'ldl', value: 3.2, unit: 'mmol/L' }] }),
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('YOUR HEALTH PLAN');
    expect(readdirSync(cwd)).toEqual([]);
    rmSync(cwd, { recursive: true, force: true });
  }, 30000);
});
