// US-09 AC16c: widget code reaches localStorage and sessionStorage through lib/storage.ts. A browser that blocks
// site storage throws on a bare access, or has no such global, or a null one (docs/loops/sentry-fix/LEARNINGS.md,
// 2026-09-24). Bare reads blanked the widget (JAVASCRIPT-REMIX-6T, 934568c53) and failed Record upkeep (-81,
// 41e72cf92), and a second hand-made reachability check then disagreed with storage.ts (32d5cf4d0).
// KNOWN lists today's uses. Only growth fails: a rise or a new file. A fall passes, keeps its entry until someone
// tightens it by hand, and prints a note asking for that (Brad 2026-11-28, as in scripts/file-size-ratchet.test.ts).
import { stripComments } from '../tests/source-code.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './file-size-baseline.mjs';

/** The files that own browser storage and may touch it directly. */
const OWNERS = ['widget-src/src/lib/storage.ts', 'widget-src/src/lib/stamped-storage.ts', 'widget-src/src/storage/local-storage-adapter.ts'];

// Uses at the time this test was written, by file. Only ever lower a count or remove a line.
const KNOWN: Record<string, number> = {
  'widget-src/src/lib/chat-request.ts': 2,
  'widget-src/src/lib/log-off-session.ts': 4,
  'widget-src/src/lib/server-api.ts': 2,
  'widget-src/src/storage/drive.ts': 1,
  'widget-src/src/storage/dropbox.ts': 1,
  'widget-src/src/storage/pkce.ts': 2,
  'widget-src/src/storage/web-record-host.ts': 1,
  'widget-src/standalone/connect.ts': 2,
  'widget-src/standalone/reminders-control.tsx': 2,
  'widget-src/standalone/reminders.ts': 1,
};

const HELP = 'Use safeGetItem, safeSetItem, safeRemoveItem, getJson or setJson from widget-src/src/lib/storage.ts: a browser that blocks storage throws on a bare access.';

/** Uses of the names localStorage and sessionStorage in code; comments do not count. */
function countBare(source: string, file?: string): number {
  const code = stripComments(source, file);
  return code.match(/\b(?:localStorage|sessionStorage)\b/g)?.length ?? 0;
}

/** Widget production files git lists (tracked, or new and not ignored), owners and tests left out. */
const widgetFiles = (): string[] =>
  execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'widget-src'], { cwd: ROOT, maxBuffer: 1 << 26 })
    .toString().split('\0')
    .filter((f) => /\.(ts|tsx|mts|js|mjs)$/.test(f) && !/\.(test|spec)\.|\.test-helpers\.|\.fixtures?\.|\/testing\/|\.d\.ts$|^widget-src\/dist\//.test(f))
    .filter((f) => !OWNERS.includes(f) && existsSync(join(ROOT, f)));

const files = (known: Record<string, number>, now: Record<string, number>): string[] => [...new Set([...Object.keys(known), ...Object.keys(now)])].sort();

/** Files with more uses than KNOWN records: a rise, or a new file. These fail. */
const grown = (known: Record<string, number>, now: Record<string, number>): string[] =>
  files(known, now).filter((f) => (now[f] ?? 0) > (known[f] ?? 0)).map((f) => `${f}: KNOWN records ${known[f] ?? 0}, now ${now[f]}. ${HELP}`);

/** Files with fewer uses than KNOWN records, a removed file included. These pass with a note. */
const shrunk = (known: Record<string, number>, now: Record<string, number>): string[] =>
  files(known, now).filter((f) => (now[f] ?? 0) < (known[f] ?? 0))
    .map((f) => `${f}: KNOWN records ${known[f]}, now ${now[f] ?? 0}. Not a failure: please lower its count in KNOWN in scripts/bare-storage-ratchet.test.ts by hand (remove the line at 0).`);

describe('bare browser storage ratchet (US-09 AC16c)', () => {
  it('no widget file outside the storage owners has more bare storage uses than KNOWN records (a fall passes with a note)', () => {
    const now = Object.fromEntries(widgetFiles().map((f) => [f, countBare(readFileSync(join(ROOT, f), 'utf8'), f)] as [string, number]).filter(([, n]) => n > 0));
    const notes = shrunk(KNOWN, now);
    if (notes.length) console.log(notes.join('\n'));
    expect(grown(KNOWN, now), grown(KNOWN, now).join('\n')).toEqual([]);
  });

  it('the growth check on a made-up list: a rise and a new file fail; a fall, an equal count or a removed file passes with a note', () => {
    const known = { 'a.ts': 2, 'b.ts': 1, 'c.ts': 1 };
    const now = { 'a.ts': 3, 'c.ts': 1, 'd.ts': 1 };
    expect(grown(known, now)).toEqual([`a.ts: KNOWN records 2, now 3. ${HELP}`, `d.ts: KNOWN records 0, now 1. ${HELP}`]);
    expect(shrunk(known, now)).toEqual(['b.ts: KNOWN records 1, now 0. Not a failure: please lower its count in KNOWN in scripts/bare-storage-ratchet.test.ts by hand (remove the line at 0).']);
    expect(grown({ 'a.ts': 2 }, { 'a.ts': 1 })).toEqual([]);
  });

  it('the counter: code counts, comments do not', () => {
    expect(countBare('const v = localStorage.getItem(K);')).toBe(1);
    expect(countBare('try { return Boolean(window.localStorage); } catch { return false; }')).toBe(1);
    expect(countBare('if (typeof sessionStorage === "undefined") return; sessionStorage.setItem(a, b);')).toBe(2);
    expect(countBare("const url = 'https://example.test'; localStorage.clear();")).toBe(1);
    expect(countBare('// localStorage is read by storage.ts\nconst x = safeGetItem(K);')).toBe(0);
    expect(countBare('/** reads localStorage */ const x = 1;')).toBe(0);
    expect(countBare('const localStorageKey = 1; readSessionStorage();')).toBe(0);
  });
});
