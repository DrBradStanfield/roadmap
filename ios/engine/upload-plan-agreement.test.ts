// Design PR 8 (US-52 AC8c, US-13 AC13, AC14): health-core's upload plan classifies every file of
// one upload together, as the web does, and the view counts what the plan writes. Its comparison
// with the first iPhone save (lab-review.ts) went with that path (US-52 AC8, retired 2026-12-04).
// Seeded, no dependency.
import { describe, expect, it } from 'vitest';
import { createEmptyFile, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { bulkAppendValues, type BulkRow } from '../../packages/health-core/src/record-edits-bulk';
import type { UploadFile, UploadState } from '../../packages/health-core/src/upload-flow';
import { uploadSavePlan } from '../../packages/health-core/src/upload-plan';
import { uploadReview } from '../../packages/health-core/src/upload-review';
import { uploadView } from '../../packages/health-core/src/upload-view';
import type { AdditionalLabValue, DocumentResult, ExtractedValue } from '../../packages/health-core/src/lab-extraction';

/** The server's read of one file, as the upload holds it. */
type Extraction = { classification: string; reportDate: string | null; values?: ExtractedValue[]; additionalValues?: AdditionalLabValue[]; document?: DocumentResult | null };

const NOW = '2026-11-15T00:00:00.000Z';
const DAYS = ['2026-10-01', '2026-10-02', '2026-10-03'];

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

const CORE = [['ldl', 3.1, 'mmol/L'], ['hdl', 1.2, 'mmol/L'], ['triglycerides', 1.5, 'mmol/L'], ['hba1c', 39, 'mmol/mol']] as const;
const LABS = [['Ferritin', 80, 'µg/L'], ['Vitamin B12', 400, 'pmol/L'], ['Ferritin', 900000, 'µg/L']] as const;

/** One lab report over `metrics` (a slice of CORE and LABS), its own days drawn from `days`. */
function genLab(r: () => number, metrics: { core: typeof CORE[number][]; labs: typeof LABS[number][] }, days: string[]): Extraction {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const coin = (p: number) => r() < p;
  return {
    classification: 'lab_report',
    reportDate: coin(0.2) ? null : pick(days),
    values: metrics.core.map(([metric, v, unit]) => ({
      metric, valueSI: coin(0.3) ? v * 1.5 : v, displayValue: v, displayUnit: unit, displaySystem: 'si' as const,
      confidence: pick(['high', 'high', 'medium', 'low'] as const),
      ...(coin(0.15) ? { question: 'Was this a blood test?' } : {}),
      ...(coin(0.25) ? { recordedAt: pick(days) } : {}),
    })),
    additionalValues: metrics.labs.map(([name, value, unit]) => ({ name, value, unit, ...(coin(0.25) ? { recordedAt: pick(days) } : {}) })),
  };
}

function genRecord(r: () => number): RoadmapFile {
  const rows: BulkRow[] = [];
  for (const [metric, v] of CORE) if (r() < 0.3) rows.push({ kind: 'measurement', metricType: metric, value: r() < 0.5 ? v : v * 2, recordedAt: DAYS[Math.floor(r() * DAYS.length)], source: 'manual' });
  return bulkAppendValues(createEmptyFile({ deviceId: 't', now: NOW }), rows, NOW).file;
}

const readFile = (id: string, extraction: Extraction, ticks: Record<string, boolean> = {}, testDay: string | null = null, hash = `h-${id}`): UploadFile => ({
  id, name: `${id}.pdf`, bytes: 1, hash, pages: { count: 1, truncated: false },
  status: { s: 'read', extraction: { unrecognized: [], document: null, ...extraction } as never, choices: { ticks, testDay, previousDay: null, replace: {}, edits: {}, document: {} } },
});
/** The caller's way: one review, handed to the plan. */
const planOf = (s: UploadState, record: RoadmapFile, now: string) => uploadSavePlan(s, record, now, uploadReview(s, record, now), true);
const open = (files: UploadFile[]): UploadState => ({ phase: 'open', platform: 'phone', run: 1, files, started: NOW, firstRead: null });

describe('upload plan classifies one upload\'s files together', () => {
  it('two reports with the same test on the same day: one copy saves, as the web classifies them together', () => {
    const x: Extraction = { classification: 'lab_report', reportDate: DAYS[0], values: [{ metric: 'ldl', valueSI: 3.1, displayValue: 3.1, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' }] };
    const plan = planOf(open([readFile('a', x), readFile('b', x)]), createEmptyFile({ deviceId: 't', now: NOW }), NOW);
    expect(plan.counts.values).toBe(1);
    expect(plan.labRows.map((l) => l.fileId)).toEqual(['a']);
  });
});

describe('the view counts what the plan writes', () => {
  it('the numbers in Save\'s label, the documents line and the sure line equal what the plan writes, for 300 seeds', () => {
    const num = (text: string, word: RegExp) => Number(word.exec(text)?.[1] ?? 0);
    const letter = (i: number): Extraction => ({ classification: 'clinic_letter', reportDate: null, document: { classification: 'clinic_letter', title: `L${i}`, documentDate: null, contentMarkdown: 't', metadata: {} } });
    let withDocs = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const r = mulberry32(seed);
      const files = Array.from({ length: 1 + Math.floor(r() * 4) }, (_, i) => (r() < 0.3
        ? readFile(`f${i}`, letter(i), {}, null, r() < 0.2 ? 'h-same' : `h-${i}`)
        : readFile(`f${i}`, genLab(r, { core: CORE.filter(() => r() < 0.5), labs: LABS.filter(() => r() < 0.3) }, DAYS))));
      const s = open(files);
      const record = genRecord(r);
      const review = uploadReview(s, record, NOW);
      const plan = uploadSavePlan(s, record, NOW, review, true);
      const view = uploadView(s, record, NOW, review, true);
      const written = plan.labRows.reduce((n, l) => n + l.rows.length, 0);
      // The label's own numbers, read back from its words, against the rows and payloads Save would write.
      if (written || plan.documents.length) {
        expect([seed, num(view.save.label, /(\d+) values?/), num(view.save.label, /(\d+) documents?/)]).toEqual([seed, written, plan.documents.length]);
      }
      expect([seed, view.documents ? num(view.documents.line, /^(\d+)/) : 0]).toEqual([seed, plan.documents.length]);
      // The sure line counts the sure rows whose value the plan writes, row by row.
      const planned = new Set(plan.labRows.flatMap((l) => l.rows));
      const writes = (fileId: string, ref: string) => review.classification.values.some((v) => v.ref === ref && review.labFiles[v.file].fileId === fileId && v.writes)
        && planned.size > 0;
      const sureWrites = (view.sure?.rows ?? []).filter((row) => writes(row.fileId, row.ref)).length;
      expect([seed, view.sure ? num(view.sure.line, /^(\d+)/) : 0]).toEqual([seed, sureWrites]);
      if (plan.documents.length) withDocs++;
    }
    expect(withDocs).toBeGreaterThan(30);
  });
});
