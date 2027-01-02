import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
export const checks = {
  widget: [tsc, '--noEmit', '-p', 'widget-src/tsconfig.json'],
  'health-core': [tsc, '--noEmit', '-p', 'packages/health-core/tsconfig.json'],
  'health-core-tests': [tsc, '--noEmit', '-p', 'packages/health-core/tsconfig.tests.json'],
  server: [tsc, '--noEmit', '-p', 'tsconfig.server.json'],
  'server-tests': [tsc, '--noEmit', '-p', 'tsconfig.server-tests.json'],
  engine: [tsc, '--noEmit', '-p', 'tsconfig.engine.json'],
  'engine-tests': [tsc, '--noEmit', '-p', 'tsconfig.engine-tests.json'],
  tools: [tsc, '--noEmit', '-p', 'tsconfig.tools.json'],
};

export async function runChecks(commands, log = console.log) {
  const codes = await Promise.all(Object.entries(commands).map(([name, args]) => new Promise(resolve => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const print = line => log(`[${name}] ${line}`);
    for (const input of [child.stdout, child.stderr]) {
      createInterface({ input }).on('line', print);
    }
    child.on('error', error => { print(error.message); resolve(1); });
    child.on('close', (code, signal) => {
      if (signal) print(signal);
      resolve(code);
    });
  })));
  return codes.every(code => code === 0) ? 0 : 1;
}

// Compared by real path: run through a symlinked folder, the two spellings differ and nothing would run.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await runChecks(checks);
}
