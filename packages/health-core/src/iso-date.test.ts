/**
 * Untangle A3-7: one date-shape check, health-core's ISO_DATE (validation.ts). The files below held
 * their own copy of the same pattern; the tools now import it, and useMatrixDraft's kept day reads
 * isCalendarDay (measurement-history.ts), which tests ISO_DATE first.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ISO_DATE } from './validation';

const READERS = ['tools/knowledge-lint-rules.ts', 'tools/knowledge-batch-check-text.ts'];
const FORMER_COPIES = [...READERS, 'widget-src/src/lib/useMatrixDraft.ts'];

describe('A3-7: one date-shape check', () => {
  it('is the pattern the copies held, YYYY-MM-DD and nothing else', () => {
    expect(ISO_DATE.source).toBe('^\\d{4}-\\d{2}-\\d{2}$');
    expect(ISO_DATE.flags).toBe('');
    expect(['2026-12-04', '2026-02-31'].map((s) => ISO_DATE.test(s))).toEqual([true, true]);
    expect(['2026-1-04', '2026-12-04T00:00', ' 2026-12-04', ''].map((s) => ISO_DATE.test(s))).toEqual([false, false, false, false]);
  });

  it('each former copy is gone, and the tools read ISO_DATE', () => {
    const code = (file: string) => readFileSync(join(__dirname, '../../..', file), 'utf8');
    for (const file of READERS) expect(code(file), file).toMatch(/\bISO_DATE\.test\(/);
    for (const file of FORMER_COPIES) expect(code(file), file).not.toContain('/^\\d{4}-\\d{2}-\\d{2}$/');
  });
});
