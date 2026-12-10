// The doc budgets in CLAUDE.md "File budgets" and docs/loops/LOOP.md "The entropy constitution" were
// prose only: file-size-ratchet.test.ts counts code, never Markdown. Past these caps, models silently
// drop rules (LOOP.md). This holds each cap as written, counting lines the way the ratchet does.
// docs/loops changelogs and CSVs are history and data, cap-exempt (LOOP.md), so they are not listed.
// Housekeeping (no user-facing behaviour).
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, lineCount } from './file-size-baseline.mjs';

const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
const match = (re: RegExp) => tracked.filter((f) => re.test(f));

type Cap = { rule: string; files: string[]; lines: number; bytes?: number };
const CAPS: Cap[] = [
  { rule: 'CLAUDE.md: target ≤250 lines (CLAUDE.md "File budgets")', files: ['CLAUDE.md'], lines: 250 },
  {
    rule: 'Skills (.claude/) and on-demand docs: ≤500 lines (CLAUDE.md "File budgets")',
    files: [...match(/^\.claude\/.*\.md$/), 'docs/reference.md', 'docs/deploy-runbook.md'],
    lines: 500,
  },
  {
    rule: 'Operative loop files (constitution, charters, LEARNINGS, RULES): ≤200 lines / 25 KB (docs/loops/LOOP.md)',
    files: match(/^docs\/loops\/(LOOP\.md|[^/]+\/(LOOP|LEARNINGS|RULES)\.md)$/),
    lines: 200,
    bytes: 25 * 1024,
  },
  { rule: 'Loop notes: ≤500 lines (docs/loops/LOOP.md)', files: match(/^docs\/loops\/[^/]+\/notes\/[^/]+\.md$/), lines: 500 },
  { rule: 'Loop weekly reports: ≤150 lines (docs/loops/LOOP.md)', files: match(/^docs\/loops\/[^/]+\/\d{4}-W\d{2}\.md$/), lines: 150 },
];

describe('doc line caps from CLAUDE.md and docs/loops/LOOP.md', () => {
  it('finds files for every cap (a broken pattern cannot pass silently)', () => {
    for (const cap of CAPS) expect(cap.files.length, cap.rule).toBeGreaterThan(0);
  });

  it.each(CAPS)('$rule', ({ files, lines, bytes }) => {
    const over = files.flatMap((f) => {
      const n = lineCount(f);
      const b = statSync(join(ROOT, f)).size;
      return [
        ...(n > lines ? [`${f}: ${n} lines (cap ${lines})`] : []),
        ...(bytes && b > bytes ? [`${f}: ${b} bytes (cap ${bytes})`] : []),
      ];
    });
    expect(over).toEqual([]);
  });
});
