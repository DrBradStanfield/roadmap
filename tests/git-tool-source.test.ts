import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readCode } from './source-code.mjs';

it('US-64 AC39 routes the only push through pushArgs', () => {
  const src = readCode(join(__dirname, '../tools/loop-push.mjs'));
  expect(src).toContain('git(pushArgs(sha))');
  expect(src.match(/'push'/g)).toHaveLength(1);
});

it('US-64 AC4 keeps the package folder list out of worktree-done', () => {
  expect(readCode(join(__dirname, '../tools/worktree-done.sh'))).not.toContain('widget-src/node_modules');
});

it('US-64 AC6 the TypeScript live-write tools run the gate as the first statement of their command-line entry', () => {
  for (const f of ['tools/backfill-shopify-link-proof.ts', 'tools/repair-trigger-first-links.ts', 'tools/mcp-reviewer-token.ts']) {
    const src = readCode(join(__dirname, '..', f));
    expect(src, f).toMatch(/import\.meta\.url[^\n]*\{\n\s*(if \(process\.argv\.includes\('--execute'\)\) )?requireMergedCode\('/);
  }
});
