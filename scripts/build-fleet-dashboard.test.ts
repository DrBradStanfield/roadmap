/**
 * The fleet page's "Needs attention" list reads every open issue and pull
 * request, whoever opened them, and says so when one may be short. Housekeeping: the page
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
function fakeGitHub({ fail, count, quiet }: Required<Fault>) {
  const many = <T,>(make: (n: number) => T) => Array.from({ length: count }, (_, i) => make(i + 1));
  const lists: Record<string, { user: { login: string } }[]> = {
    issues: many((n) => ({ number: n, html_url: `#i${n}`, title: n === 237 && !quiet ? '🎯 Decision needed: invented' : `Invented issue ${n}`, user: { login: n === 237 ? 'owner' : 'github-actions[bot]' } })),
    pulls: many((n) => ({ number: 1000 + n, html_url: `#p${n}`, title: `Invented change ${n}`, head: { ref: n === 237 && !quiet ? 'claude/invented' : 'other/branch' }, user: { login: n === 237 ? 'owner' : 'someone' } })),
  };
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    const kind = url.pathname.replace('/repos/DrBradStanfield/roadmap/', '');
    const list = lists[kind];
    if (url.host !== 'api.github.com' || !list || url.searchParams.get('state') !== 'open') throw new Error(`unexpected request: ${input}`);
    const page = Number(url.searchParams.get('page') ?? 1);
    if (page >= (fail[kind] ?? Infinity)) return new Response('{}', { status: 502 });
    const author = url.searchParams.get('creator');
    const size = Math.min(100, Number(url.searchParams.get('per_page') ?? 30));
    return Response.json(list.filter((item) => !author || item.user.login === author).slice((page - 1) * size).slice(0, size));
  }) as typeof fetch;
}

type Fault = { fail?: Record<string, number>; count?: number; quiet?: boolean };

/** Builds the page. `fail` names the first page of a list that GitHub refuses. */
function build({ fail = {}, count = 240, quiet = false }: Fault = {}) {
  const [stub, out] = [join(dir, 'github.mjs'), join(dir, 'fleet.html')];
  writeFileSync(stub, `(${fakeGitHub.toString()})(${JSON.stringify({ fail, count, quiet })});`);
  execFileSync(process.execPath, ['--import', stub, fileURLToPath(new URL('./build-fleet-dashboard.mjs', import.meta.url)), out], { env: { PATH: process.env.PATH } });
  const attention = readFileSync(out, 'utf8').match(/<h2>Needs attention<\/h2>(.*?)<\/section>/s)?.[1] ?? '';
  return {
    links: [...attention.matchAll(/<a href="[^"]*">([^<]*)<\/a>/g)].map(([, text]) => text),
    lines: [...attention.matchAll(/<p[^>]*>([^<]*)<\/p>/g)].map(([, text]) => text),
  };
}

const ISSUE = '#237 🎯 Decision needed: invented';
const PULL = '#1237 Invented change 237';

it('lists a decision issue and a pull request that are 237th of 240 open', () => {
  expect(build()).toEqual({ links: [ISSUE, PULL], lines: [] });
});

it.each<[string, Fault, string[], string[]]>([
  ['the issues cannot be read', { fail: { issues: 1 } }, [PULL], ['Open issues could not be read.']],
  ['the pull requests cannot be read', { fail: { pulls: 1 } }, [ISSUE], ['Open pull requests could not be read.']],
  ['the issues cannot be read and nothing else is listed', { fail: { issues: 1 }, quiet: true }, [], ['Open issues could not be read.']],
  ['the pull requests cannot be read and nothing else is listed', { fail: { pulls: 1 }, quiet: true }, [], ['Open pull requests could not be read.']],
  ['the third page of issues fails', { fail: { issues: 3 } }, [PULL], ['Some open issues may be missing from this list.']],
  ['the third page of pull requests fails', { fail: { pulls: 3 } }, [ISSUE], ['Some open pull requests may be missing from this list.']],
  ['a later page of each fails and nothing is listed', { fail: { issues: 2, pulls: 3 }, quiet: true }, [], ['Some open issues may be missing from this list.', 'Some open pull requests may be missing from this list.']],
  ['one list fails whole and the other part way', { fail: { issues: 1, pulls: 2 } }, [], ['Open issues could not be read.', 'Some open pull requests may be missing from this list.']],
  ['each list is longer than ten pages', { count: 1001 }, [ISSUE, PULL], ['Some open issues may be missing from this list.', 'Some open pull requests may be missing from this list.']],
  ['each list ends inside the tenth page', { count: 999 }, [ISSUE, PULL], []],
  ['neither list can be read', { fail: { issues: 1, pulls: 1 } }, [], ['GitHub API unreachable at build time.']],
  ['both lists are read and hold nothing for the owner', { quiet: true }, [], ['Nothing needs attention. 🎉']],
])('says what it could not read when %s', (_, fault, links, lines) => {
  expect(build(fault)).toEqual({ links, lines });
});
