// US-64 AC48: the doc budgets in CLAUDE.md "File budgets" and docs/loops/LOOP.md "The entropy constitution" were
// prose only: file-size-ratchet.test.ts counts code, never Markdown. Past these caps, models silently drop rules
// (LOOP.md). This holds every row of DOC_CAPS, the one list in tools/loop-push.mjs, over the tracked tree, counting
// with loop-push's own capProblems. A loop push can no longer land a file over its cap: loop-push refuses it first.
// The "finds files" case can still go red after a push that deletes every file of a row (AC48 Limits).
// Housekeeping (no user-facing behaviour).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './file-size-baseline.mjs';
import { DOC_CAPS, capProblems } from '../tools/loop-push.mjs';

const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
const rows = DOC_CAPS.map((cap: { re: RegExp; lines: number; bytes?: number }) => ({
  ...cap, rule: `${cap.re} at most ${cap.lines} lines${cap.bytes ? ` and ${cap.bytes} bytes` : ''}`, files: tracked.filter((f) => cap.re.test(f)),
}));

describe('doc line caps from CLAUDE.md and docs/loops/LOOP.md (DOC_CAPS in tools/loop-push.mjs)', () => {
  it('finds files for every cap (a broken pattern cannot pass silently)', () => {
    for (const row of rows) expect(row.files.length, row.rule).toBeGreaterThan(0);
  });

  it.each(rows)('$rule', ({ files }) => {
    expect(capProblems(files, (f: string) => readFileSync(join(ROOT, f)))).toEqual([]);
  });
});
