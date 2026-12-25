import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as z from './zod';
import { parseUnifiedResult, toUnifiedResult, unifiedSystemPrompt } from './lab-extraction';
import { readStoolTest } from './stool-test';
import { UPLOAD_EXTRACTION } from './upload-schema';

const report = { classification: 'lab_report', reportDate: '2026-10-09' };
const fit = { name: 'FIT', result: 'Positive', unit: '', flag: '', previous: false, range: '', day: '', symptoms: '' };
const full = (raw: unknown) => toUnifiedResult(parseUnifiedResult(raw), 'full');

describe('US-13 AC29 stool test extraction', () => {
  it('pins the connector and limits growth in full mode', () => {
    const connector = unifiedSystemPrompt('metadata');
    expect(createHash('sha256').update(connector).digest('hex'))
      .toBe('3aae25e9f248533c1d16e991090ad27bf9884445b9662eb72e744a2b68476953');
    const prompt = unifiedSystemPrompt('full');
    expect(prompt).toContain('"stoolTests"');
    expect(prompt.length - 9579).toBeLessThanOrEqual(700);
  });

  it('keeps an old answer unchanged and ignores the list outside full lab reads', () => {
    const old = full(report);
    expect(old).toStrictEqual({
      ...report, values: [], additionalValues: [], unrecognized: [], document: null, droppedValueCount: 0,
    });
    expect(UPLOAD_EXTRACTION.parse(old)).toStrictEqual(old);
    expect(readStoolTest(old.stoolTests)).toEqual({ kind: 'none' });
    expect(full({ ...report, stoolTests: [] })).toStrictEqual(old);
    const parsed = parseUnifiedResult({ ...report, stoolTests: [fit] });
    expect(toUnifiedResult(parsed, 'metadata')).toStrictEqual(old);
    expect(full({ ...report, classification: 'other', stoolTests: [fit] })).not.toHaveProperty('stoolTests');
  });

  it('an older loose review accepts a FIT alone, without reading the extra key', () => {
    const oldSchema = z.omit(UPLOAD_EXTRACTION.def.in, { stoolTests: true });
    const answer = full({ ...report, stoolTests: [{ ...fit, comment: 'Negative' }] });
    expect(oldSchema.parse(answer)).toMatchObject(full(report));
    expect(answer.stoolTests).toEqual([fit]);
    expect(readStoolTest(answer.stoolTests)).toEqual({
      kind: 'clear', result: 'abnormal', day: null, printed: 'Positive', symptoms: '',
    });
    const commentOnly = full({ ...report, stoolTests: [{ ...fit, result: '', comment: 'Negative' }] });
    expect(readStoolTest(commentOnly.stoolTests)).toEqual({ kind: 'unclear' });
  });

  it('keeps every numeric row, and drops the whole list when one entry is malformed, at both boundaries', () => {
    const numeric = { ...fit, result: '7', unit: 'µg/g', range: '<50' };
    const additionalValues = [
      { name: 'FIT', value: 7, unit: numeric.unit, referenceHigh: 50 },
      ...Array.from({ length: 40 }, (_, i) => ({ name: 'Test ' + i, value: i + 1, unit: 'mg/L' })),
    ];
    const raw = { ...report, additionalValues };
    const old = full(raw);
    expect(old.additionalValues).toHaveLength(41);
    expect(old.additionalValues[0]).toMatchObject(additionalValues[0]);
    expect(full({ ...raw, stoolTests: [numeric] })).toStrictEqual({ ...old, stoolTests: [numeric] });
    const blanks = { ...fit, unit: null, flag: null, range: null, day: null, symptoms: undefined };
    expect(full({ ...raw, stoolTests: [blanks] }).stoolTests).toEqual([fit]);
    for (const bad of [null, {}, { ...fit, result: 1 }, { ...fit, previous: 'false' }, { ...fit, flag: [] }]) {
      expect(full({ ...raw, stoolTests: [numeric, bad] })).toStrictEqual(old);
      expect(UPLOAD_EXTRACTION.parse({ ...old, stoolTests: [numeric, bad] })).toEqual(old);
    }
    expect(full({ ...raw, stoolTests: 'bad' })).toStrictEqual(old);
    expect(UPLOAD_EXTRACTION.parse({ ...old, stoolTests: {} })).toEqual(old);
  });
});
