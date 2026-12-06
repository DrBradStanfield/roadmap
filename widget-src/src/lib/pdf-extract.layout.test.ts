/**
 * US-12 AC35: the repo's one real lab PDF, read through real pdf.js as the website reads it, reaches
 * the model one printed line per line, each result row as test name, value, unit and reference range,
 * each label beside its value. Node has no Web Worker, so pdf.js runs its worker in-process, as in
 * pdf-extract.release.test.ts. The report is synthetic (docs/chatgpt-review/make-sample-lab-report.mjs).
 */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

/** The report's own answers. A non-literal specifier keeps tsc from asking for the script's types. */
const maker = new URL('../../../docs/chatgpt-review/make-sample-lab-report.mjs', import.meta.url).href;
const { REPORT, ROWS } = (await import(/* @vite-ignore */ maker)) as {
  REPORT: Record<'patient' | 'collected' | 'reported' | 'labNumber', string>;
  ROWS: Array<{ name: string; value: string; unit: string; range: string; flag?: string }>;
};

const { extractFromPdf } = await import('./pdf-extract');
const { PDF_READ_RULES } = await import('./pdf-read-rules');

const sample = () => new File([readFileSync(new URL('../../../docs/chatgpt-review/sample-lab-report.pdf', import.meta.url))], 'sample-lab-report.pdf', { type: 'application/pdf' });

beforeAll(async () => {
  // pdf.js ships no types for its worker build; a non-literal specifier keeps tsc from asking for them.
  const workerBuild = 'pdfjs-dist/build/pdf.worker.mjs';
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = await import(/* @vite-ignore */ workerBuild);
});

describe('US-12 AC35: the sample lab report keeps its rows and columns', () => {
  it('sends one text page whose lines are the printed rows', async () => {
    const { pages, truncated } = await extractFromPdf(sample(), PDF_READ_RULES);
    expect(truncated).toBe(false);
    expect(pages.map(p => p.type)).toEqual(['text']);
    const lines = pages[0].content.split('\n');
    expect(lines[0]).toBe('[Page 1/1]');
    expect(lines).toContain('Test\tResult\tFlag\tUnits\tReference range');
    for (const r of ROWS) {
      expect(lines, r.name).toContain([r.name, r.value, ...(r.flag ? [r.flag] : []), r.unit, r.range].join('\t'));
    }
    for (const [label, value] of [['Patient', REPORT.patient], ['Collected', REPORT.collected], ['Reported', REPORT.reported], ['Lab number', REPORT.labNumber]]) {
      // Two label columns share each line: each label's next cell is its value.
      expect(lines.some(l => `${l}\t`.includes(`${label}\t${value}\t`)), label).toBe(true);
    }
  });
});
