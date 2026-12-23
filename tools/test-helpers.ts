// Do not spawn `npx tsx`. Concurrent installs can race over npm's cache and fail half-unpacked.
// Using process.execPath avoids relying on the script's exec bit or shebang.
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
