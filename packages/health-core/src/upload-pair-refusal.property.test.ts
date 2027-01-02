/**
 * A blood pressure is one reading (US-13 AC27), as a property: over seeded uploads of blood pressure halves (in range,
 * out of range, the wrong way up, cleared, edited, repeated within a report, replacing a held pair) on a report's day and
 * its dated previous columns, from one or two reports that may share a day, onto a record that may hold a half or a pair
 * already. Checked on the written file after each Save:
 * - O1 (independent oracle, PR 2536 review R3): on a day only one report reads, nothing is written when a half the person
 *   selected there is outside the bounds written below, or the selected halves are the wrong way up.
 * - O2: a day that held no half holds both or neither after the Save (US-02 AC16).
 * - O3 (review R7): every row the list said saves is written, as many as are written, and no row it showed refused is.
 * - O4: a row the list shows refused for a reason its number does not show, a copy included (owner, 2026-12-07), has the
 *   same words on the phone. Mutation: `!v.copy` restored on the view row's `error` (upload-view.ts) fails O4.
 * Mutation: the pair rule in classifyImportValues skipped (import-review.ts, `refused` left empty)
 * fails O1 on seed 54. Synthetic values only.
 */
import { describe, expect, it } from 'vitest';
import { core, EMPTY, NOW, recordWith } from './import-review.test-helpers';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import type { RoadmapFile } from './roadmap-file';
import type { ExtractedValue } from './lab-extraction';
import { NO_CHOICES, type FileChoices } from './upload-choices';
import { transition, type UploadState } from './upload-flow';
import { candidates } from './upload-candidates';
import { uploadList } from './upload-list';
import { reviewedWrites, uploadReview } from './upload-review';
import { uploadSave } from './upload-save';
import { uploadView } from './upload-view';

type Open = Extract<UploadState, { phase: 'open' }>;
const SEEDS = 400;
const HALVES = ['systolic_bp', 'diastolic_bp'] as const;
/** Each report's own days: its test day, then two dated previous columns. The second report shares the first's test day
 *  half the time, so two reports can read one day. */
const DAYS = [['2026-11-01', '2026-10-01', '2026-09-01'], ['2026-08-01', '2026-07-01', '2026-06-01']] as const;
const ALL_DAYS = [...new Set(DAYS.flat())];
const off = { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {}, now: () => NOW };
/** The units table's bounds, written here by hand so the oracle restates nothing it checks. */
const BOUNDS = { systolic_bp: [60, 250], diastolic_bp: [40, 150] } as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function genCase(seed: number) {
  const r = mulberry32(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  // The record: empty, a lone half (saved before US-02 AC16), or a whole pair, on one of the reports' days.
  const heldDay = pick(ALL_DAYS);
  const shape = r();
  const record: RoadmapFile = shape < 0.3 ? EMPTY : shape < 0.5
    ? recordWith([{ kind: 'measurement', metricType: pick(HALVES), value: pick([95, 130]), recordedAt: heldDay }])
    : recordWith([{ kind: 'measurement', metricType: 'systolic_bp', value: 130, recordedAt: heldDay }, { kind: 'measurement', metricType: 'diastolic_bp', value: 85, recordedAt: heldDay }]);
  const heldId = (metric: string, day: string) => record.measurements.find((m) => m.metricType === metric && m.recordedAt.slice(0, 10) === day)?.id;
  const shareDay = r() < 0.5;
  const files = DAYS.slice(0, 1 + Math.floor(r() * 2)).map((own, i) => {
    const days = i === 1 && shareDay ? [DAYS[0][0], own[1], own[2]] : own;
    const values: ExtractedValue[] = [];
    for (const [k, day] of days.entries()) {
      if (r() < 0.3) continue;
      for (const metric of HALVES) {
        // Usually one reading of each half; sometimes none, sometimes a repeat.
        const count = r() < 0.15 ? 0 : r() < 0.2 ? 2 : 1;
        for (let n = 0; n < count; n++) {
          const v = pick(metric === 'systolic_bp' ? [120, 135, 70, 400, 30] : [80, 90, 140, 200, 20]);
          values.push(core({ metric, valueSI: v, displayValue: v, displayUnit: 'mmHg', ...(k ? { recordedAt: day } : {}) }));
        }
      }
    }
    const choices: FileChoices = { ...NO_CHOICES, ticks: {}, edits: {}, replace: {} };
    values.forEach((v, j) => {
      if (r() < 0.1) choices.ticks[`v${j}`] = false;
      if (r() < 0.1) choices.edits[`v${j}`] = v.metric === 'systolic_bp' ? pick([125, 300]) : pick([85, 180]);
      const held = heldId(v.metric, v.recordedAt ?? days[0]);
      if (held && r() < 0.7) choices.replace[`v${j}`] = held;
    });
    return { id: `f${i}`, name: `f${i}.pdf`, bytes: 1, hash: `h-f${i}`, pages: { count: 1, truncated: false },
      status: { s: 'read' as const, extraction: { classification: 'lab_report' as const, reportDate: days[0], values, additionalValues: [], unrecognized: [], document: null }, choices } };
  });
  const s: Open = { phase: 'open', platform: pick(['web', 'phone'] as const), run: 1, files, started: NOW, firstRead: NOW };
  return { s, record, files };
}

type Files = ReturnType<typeof genCase>['files'];
const dayOfValue = (f: Files[number], j: number) => f.status.extraction.values[j].recordedAt ?? f.status.extraction.reportDate!;
/** The number Save would send for value `j`: the person's edit, else the one read. */
const valueOf = (f: Files[number], j: number) => f.status.choices.edits[`v${j}`] ?? f.status.extraction.values[j].valueSI;
const halvesOn = (f: RoadmapFile, day: string) => f.measurements.filter((m) => m.status === 'active' && m.recordedAt.slice(0, 10) === day).length;

/** O1's oracle, from the inputs alone: the days one report alone reads on which a selected half (ticked, and replacing
 *  any half the record holds that day) is out of bounds, or the selected halves are the wrong way up. */
function brokenDays(files: Files, record: RoadmapFile): Set<string> {
  const readers = new Map<string, Set<string>>();
  const broken = new Set<string>();
  for (const f of files) {
    const { extraction: x, choices } = f.status;
    const picked = new Map<string, Record<string, number[]>>();
    x.values.forEach((v, j) => {
      const ref = `v${j}`;
      const day = dayOfValue(f, j);
      readers.set(day, new Set([...(readers.get(day) ?? []), f.id]));
      const holds = record.measurements.some((m) => m.status === 'active' && m.metricType === v.metric && m.recordedAt.slice(0, 10) === day);
      if (choices.ticks[ref] === false || (holds && !choices.replace[ref])) return;
      const metric = v.metric as keyof typeof BOUNDS;
      const value = valueOf(f, j);
      const halves = picked.get(day) ?? {};
      (halves[metric] ??= []).push(value);
      picked.set(day, halves);
      if (value < BOUNDS[metric][0] || value > BOUNDS[metric][1]) broken.add(day);
    });
    for (const [day, h] of picked) {
      if (h.systolic_bp?.length === 1 && h.diastolic_bp?.length === 1 && h.systolic_bp[0] <= h.diastolic_bp[0]) broken.add(day);
      // A repeated half: the oracle does not pick between readings, so it judges that day by O2 and O3 alone.
      if ((h.systolic_bp?.length ?? 0) > 1 || (h.diastolic_bp?.length ?? 0) > 1) broken.delete(day);
    }
  }
  return new Set([...broken].filter((day) => readers.get(day)!.size === 1));
}

describe('US-13 AC27: no Save writes half a blood pressure whose other half was refused', () => {
  it(`holds for ${SEEDS} seeded uploads`, async () => {
    const reached = { broken: 0, sharedDay: 0, repeated: 0, leftOut: 0 };
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { s, record, files } = genCase(seed);
      const review = uploadReview(s, record, NOW);
      const view = uploadView(s, record, NOW, review, false);
      const list = uploadList(s, record, NOW, review, () => 'si');
      // O4: a row the list shows refused for a reason its number does not show, a copy included (owner, 2026-12-07), says
      // the same on the phone.
      const phone = new Map(view.sections.flatMap((x) => (x.kind === 'unsure' ? x.rows : [])).map((r) => [`${r.fileId}:${r.ref}`, r.error]));
      for (const c of candidates(review, s)) {
        const key = `${c.fileId}:${c.ref}`;
        if (!c.refused || c.fault?.kind !== 'refused') continue;
        expect(phone.get(key), `O4 seed ${seed}: ${key}`).toBe(list.rows.find((r) => r.key === key)!.error);
      }
      if (!view.save.enabled) continue;
      if (review.classification.values.some((v) => v.refusal && 'measurement' in v.refusal && v.refusal.measurement.message === PRESSURE_NEEDS_BOTH)) reached.leftOut++;
      const broken = brokenDays(files, record);
      const saving = transition(s, { type: 'saveStarted', reviewed: reviewedWrites(review) }).state;
      const out = await uploadSave(saving, record, NOW, false, off);
      if (!out.ok) throw new Error(`seed ${seed}: ${out.message}`);
      const { file } = out.commit(record);
      const before = new Set(record.measurements.map((m) => m.id));
      const written = file.measurements.filter((m) => !before.has(m.id) && m.status === 'active');
      // O1.
      for (const m of written) expect(broken.has(m.recordedAt.slice(0, 10)), `O1 seed ${seed}: ${m.metricType} written on a broken day`).toBe(false);
      // O2.
      for (const day of ALL_DAYS) if (halvesOn(record, day) === 0) expect([0, 2], `O2 seed ${seed}: ${day}`).toContain(halvesOn(file, day));
      // O3: each row by its metric, day and number.
      const isWritten = (key: string) => {
        const [fileId, ref] = key.split(':');
        const f = files.find((x) => x.id === fileId)!;
        const j = Number(ref.slice(1));
        const v = f.status.extraction.values[j];
        return written.some((m) => m.metricType === v.metric && m.recordedAt.slice(0, 10) === dayOfValue(f, j) && m.value === valueOf(f, j));
      };
      expect(written.length, `O3 seed ${seed}: written against rows that say they save`).toBe(list.rows.filter((row) => row.saves).length);
      for (const row of list.rows) {
        if (row.saves) expect(isWritten(row.key), `O3 seed ${seed}: ${row.key} said it saves`).toBe(true);
        if (row.status.kind === 'refused') expect(isWritten(row.key), `O3 seed ${seed}: ${row.key} showed refused`).toBe(false);
      }
      if (broken.size && written.length) reached.broken++;
      if (files.length === 2 && files[1].status.extraction.reportDate === DAYS[0][0] && written.length) reached.sharedDay++;
      if (files.some((f) => new Set(f.status.extraction.values.map((v, j) => `${v.metric} ${dayOfValue(f, j)}`)).size < f.status.extraction.values.length) && written.length) reached.repeated++;
    }
    // Each kind of upload was saved, not dodged.
    expect(reached.broken).toBeGreaterThan(10);
    expect(reached.sharedDay).toBeGreaterThan(10);
    expect(reached.repeated).toBeGreaterThan(10);
    expect(reached.leftOut).toBeGreaterThan(5);
  });
});
