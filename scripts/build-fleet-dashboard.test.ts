/**
 * The fleet page's "Needs attention" list reads every open issue and pull
 * request, whoever opened them. Housekeeping: the page
 * is an internal status page with no story. The build runs for real as a child
 * process; its fetch is a stand-in for GitHub's paging, so nothing leaves the machine.
 */
import { afterAll, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'fleet-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Runs in the child before the build. GitHub gives 30 a page unless asked, 100 at most, and can filter by author.
function fakeGitHub() {
  const many = <T,>(make: (n: number) => T) => Array.from({ length: 240 }, (_, i) => make(i + 1));
  const lists: Record<string, { user: { login: string } }[]> = {
    issues: many((n) => ({ number: n, html_url: `#i${n}`, title: n === 237 ? '🎯 Decision needed: invented' : `Invented issue ${n}`, user: { login: n === 237 ? 'owner' : 'github-actions[bot]' } })),
    pulls: many((n) => ({ number: 1000 + n, html_url: `#p${n}`, title: `Invented change ${n}`, head: { ref: n === 237 ? 'claude/invented' : 'other/branch' }, user: { login: n === 237 ? 'owner' : 'someone' } })),
  };
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    const list = lists[url.pathname.replace('/repos/DrBradStanfield/roadmap/', '')];
    if (url.host !== 'api.github.com' || !list || url.searchParams.get('state') !== 'open') throw new Error(`unexpected request: ${input}`);
    const author = url.searchParams.get('creator');
    const size = Math.min(100, Number(url.searchParams.get('per_page') ?? 30));
    return Response.json(list.filter((item) => !author || item.user.login === author).slice((Number(url.searchParams.get('page') ?? 1) - 1) * size).slice(0, size));
  }) as typeof fetch;
}

it('lists a decision issue and a pull request that are 237th of 240 open', () => {
  const [stub, out] = [join(dir, 'github.mjs'), join(dir, 'fleet.html')];
  writeFileSync(stub, `(${fakeGitHub.toString()})();`);
  execFileSync(process.execPath, ['--import', stub, fileURLToPath(new URL('./build-fleet-dashboard.mjs', import.meta.url)), out], { env: { PATH: process.env.PATH } });
  const attention = readFileSync(out, 'utf8').match(/<h2>Needs attention<\/h2>(.*?)<\/section>/s)?.[1] ?? '';
  expect([...attention.matchAll(/<a href="[^"]*">([^<]*)<\/a>/g)].map(([, text]) => text)).toEqual(['#237 🎯 Decision needed: invented', '#1237 Invented change 237']);
});
