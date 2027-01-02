// US-20 AC5a: the root `npm run dev` refuses and names the two local servers.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };

describe('US-20 AC5a: npm run dev', () => {
  it('no root script starts the Shopify dev preview', () => {
    expect(Object.keys(scripts).filter((name) => /shopify\s+app\s+dev\b/.test(scripts[name]))).toEqual([]);
  });

  it('dev prints one sentence that names servers that exist, and exits 1', () => {
    // With no PATH the shell finds its built-in echo and exit, and no program.
    const run = spawnSync('/bin/sh', ['-c', scripts.dev], { env: { PATH: '/nonexistent' }, encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr.trim().split('\n')).toHaveLength(1);
    const named = [...run.stderr.matchAll(/npm run ([\w:]+)/g)].map((m) => m[1]);
    expect(named).toEqual(['dev:shopify', 'dev:pages']);
    for (const name of named) expect(scripts[name]).toMatch(/\bvite --config\b/);
  });
});
