// Do not spawn `npx tsx`. Concurrent installs can race over npm's cache and fail half-unpacked.
// Using process.execPath avoids relying on the script's exec bit or shebang.
import { spawnSync } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const TSX_CLI = createRequire(import.meta.url).resolve('tsx/cli');

// Entry point path first, then its argv.
export function tsxSpawn(args: string[]): [string, string[]] {
  return [process.execPath, [TSX_CLI, ...args]];
}

export function localCommand(command: string[]): [string, string[]] {
  const [bin, ...rest] = command;
  if (bin === 'npx' && rest[0] === 'tsx') return tsxSpawn(rest.slice(1));
  return [bin, rest];
}

// Runs a tool through a shell pipe. The reader takes one byte, waits while the tool fills the pipe, then reads on.
// A tool that waits for its reader passes at any machine speed. `status` is the tool's own exit code.
export function readLate(args: string[], cwd: string, reader = 'cat') {
  const [bin, argv] = tsxSpawn(args);
  const script = `"$@" | { dd bs=1 count=1 2>/dev/null; sleep 0.2; ${reader}; }; exit \${PIPESTATUS[0]}`;
  return spawnSync('bash', ['-c', script, 'bash', bin, ...argv], { cwd, encoding: 'utf8' });
}

// Runs a tool whose stdout refuses every write (EBADF: the descriptor is open for reading only).
export function refuseWrites(args: string[], cwd: string) {
  const [bin, argv] = tsxSpawn(args);
  const readOnly = openSync(args[0], 'r');
  try { return spawnSync(bin, argv, { cwd, encoding: 'utf8', stdio: ['ignore', readOnly, 'pipe'] }); } finally { closeSync(readOnly); }
}
