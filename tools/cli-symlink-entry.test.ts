import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// @ts-expect-error plain .mjs script
import { findVitest } from '../scripts/test-all-locked.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const IMPORT_LAST_ARG = 'process.stdout.write(Object.prototype.toString.call(await import(process.argv.at(-1))))';

// The child uses the real working directory. Vitest above it would start a real suite run.
const vitestAbove = (folder: string) => findVitest(realpathSync(folder));

let dir: string;
let linked: string;
let noBrowsers: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'cli-symlink-entry-'));
  linked = join(dir, 'repo');
  symlinkSync(ROOT, linked, 'dir');
  noBrowsers = join(dir, 'no-browsers');
  mkdirSync(noBrowsers);
  expect(vitestAbove(dir), `TMPDIR must sit outside any checkout (vitest found above ${realpathSync(dir)})`).toBeNull();
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Give children no tokens. Every case must fail before any network request or file write.
// Keep the browsers folder empty so WebKit fails at launch before any page opens.
const CASES = [
  { file: 'scripts/test-all-locked.mjs', args: [], says: 'test:all: no node_modules/.bin/vitest found above' },
  { file: 'tools/agent-channel.mjs', args: [], says: 'agent-channel: usage: agent-channel.mjs read' },
  { file: 'scripts/build-master-html.mjs', args: [], says: 'Usage: build-master-html.mjs <master.md>' },
  { file: 'tools/search-knowledge.ts', args: [], says: 'search_knowledge: ' },
  // Keep --probe so nothing is written even if the state file is missing.
  { file: 'tools/knowledge-lint.ts', args: ['--init-state', '--probe'], says: 'lint-state.json exists; --init-state writes only the first one.' },
  { file: 'tools/webkit-verify.mjs', args: [], says: "Executable doesn't exist" },
];

function node(file: string, argv: string[]) {
  const loader = file.endsWith('.ts') ? ['--import', TSX] : [];
  return spawnSync(process.execPath, [...loader, ...argv], {
    cwd: dir, encoding: 'utf8', timeout: 60_000,
    env: { PATH: process.env.PATH ?? '', TZ: 'UTC', CI: '1', PLAYWRIGHT_BROWSERS_PATH: noBrowsers },
  });
}

// By default Node resolves symlinks in import.meta.url but keeps the symlink in argv[1].
describe('US-32 AC56a: a CLI started through a symlinked folder runs', () => {
  for (const { file, args, says } of CASES) {
    describe(file, () => {
      it('through a symlink to the checkout, it runs and refuses the bad call', () => {
        const r = node(file, [join(linked, file), ...args]);
        expect(r.stdout + r.stderr).toContain(says);
        expect(r.status).toBe(1);
      }, 60_000);

      it('by its real path (control), the same', () => {
        const r = node(file, [join(ROOT, file), ...args]);
        expect(r.stdout + r.stderr).toContain(says);
        expect(r.status).toBe(1);
      }, 60_000);

      it('through a symlink with --preserve-symlinks-main, the same', () => {
        const r = node(file, ['--preserve-symlinks-main', join(linked, file), ...args]);
        expect(r.stdout + r.stderr).toContain(says);
        expect(r.status).toBe(1);
      }, 60_000);

      it('imported by other code, with an argument that names no file, it does not run', () => {
        const url = pathToFileURL(join(ROOT, file)).href;
        const r = node(file, ['--input-type=module', '-e', IMPORT_LAST_ARG, 'no-such-file', url]);
        expect(r.stdout + r.stderr).toBe('[object Module]');
        expect(r.status).toBe(0);
      }, 60_000);
    });
  }
});

describe('US-32 AC56a: the TMPDIR check before the rows', () => {
  it('finds a vitest above a temp folder reached through a symlink into a checkout', () => {
    const checkout = join(dir, 'checkout');
    mkdirSync(join(checkout, 'node_modules', '.bin'), { recursive: true });
    writeFileSync(join(checkout, 'node_modules', '.bin', 'vitest'), '');
    mkdirSync(join(checkout, 'tmp'));
    const alias = join(dir, 'tmp-alias');
    symlinkSync(join(checkout, 'tmp'), alias, 'dir');
    expect(findVitest(alias)).toBeNull();
    expect(vitestAbove(alias)).toBe(join(realpathSync(checkout), 'node_modules', '.bin', 'vitest'));
    expect(vitestAbove(dir)).toBeNull();
  });
});
