/**
 * US-09 AC44a: `build-privacy-page.mjs --publish` exits non-zero, naming the
 * status and Shopify's answer, when Shopify refuses the page write, as
 * publish-guides.mjs does; a run that exits 0 means the page was saved.
 *
 * Each run uses a copy of the script outside the repo with the write gate
 * replaced by a no-op (the real gate refuses any copy, tests/write-gate.test.ts)
 * and fetch answered locally: no request leaves the machine. Synthetic answers.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['scripts/build-privacy-page.mjs', 'tools/escape-html.mjs', 'docs/privacy-connector-addendum.md', 'docs/privacy-app-addendum.md'];

/** Runs the copy with --publish; the page lookup finds nothing, and the write answers `status` with `body`. */
function publish(pageArg: string, status: number, body: string) {
  const dir = mkdtempSync(join(tmpdir(), 'privacy-publish-'));
  try {
    for (const f of FILES) {
      mkdirSync(dirname(join(dir, f)), { recursive: true });
      copyFileSync(join(ROOT, f), join(dir, f));
    }
    writeFileSync(join(dir, 'tools/write-gate.mjs'), 'export function requireMergedCode() {}\n');
    const log = join(dir, 'fetches.log');
    writeFileSync(join(dir, 'fake-fetch.mjs'), `import { appendFileSync } from 'node:fs';\n`
      + `globalThis.fetch = async (u, init) => { const m = init?.method ?? 'GET'; appendFileSync(${JSON.stringify(log)}, m + ' ' + String(u) + '\\n');`
      + ` if (m === 'GET') return new Response('{"pages":[]}', { status: 200 });`
      + ` return new Response(${JSON.stringify(body)}, { status: ${status} }); };\n`);
    const r = spawnSync('node', ['--import', join(dir, 'fake-fetch.mjs'), join(dir, 'scripts/build-privacy-page.mjs'), pageArg, '--publish'], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, SHOPIFY_EDU_SHOP: 'example.invalid', SHOPIFY_EDU_ACCESS_TOKEN: 'test-token-good' },
    });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, fetches: readFileSync(log, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const OK_PAGE = JSON.stringify({ page: { handle: 'connector-privacy', updated_at: '2026-12-20T00:00:00Z', body_html: '<p>x</p>' } });

describe('build-privacy-page.mjs --publish', () => {
  it.each([
    ['connector', 'PUT', 422, '{"errors":{"body_html":["is invalid"]}}', '{"body_html":["is invalid"]}'],
    ['connector', 'PUT', 401, '{"errors":"[API] Invalid API key or access token"}', 'Invalid API key or access token'],
    ['connector', 'PUT', 502, '<html>Bad gateway</html>', '<html>Bad gateway</html>'],
    ['app', 'POST', 403, '{"errors":"Forbidden"}', 'Forbidden'],
  ])('%s page: %s answered %i exits 1, names the status and the answer, and logs no saved page', (page, verb, status, body, shown) => {
    const r = publish(page, status, body);
    expect(r.fetches).toMatch(new RegExp(`^${verb} https://example\\.invalid/admin/api/[^/]+/pages(/\\d+)?\\.json$`, 'm'));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`${verb} ${status}: Shopify did not save the page`);
    expect(r.stderr).toContain(shown);
    expect(r.stdout).not.toMatch(new RegExp(`^${verb} `, 'm'));
  });

  it.each([['connector', 'PUT', 200], ['app', 'POST', 201]])('%s page: %s answered %i exits 0 and logs the saved page', (page, verb, status) => {
    const r = publish(page, status, OK_PAGE);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(new RegExp(`^${verb} ${status} connector-privacy 2026-12-20T00:00:00Z len 8 $`, 'm'));
  });
});
