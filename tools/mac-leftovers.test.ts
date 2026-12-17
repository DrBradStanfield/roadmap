// US-71: the listing is a fixture. No browser, simulator or scratch job runs.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const scan = (listing: string) => spawnSync('sh', [join(__dirname, 'mac-leftovers.sh')], {
  encoding: 'utf8', env: { ...process.env, MAC_LEFTOVERS_PS: listing },
});

it('lists day-old test browsers, their runner and a sim-run test loop, and prints no command', () => {
  const r = scan(`  101  31 10-04:05:06  8.5 /Library/Caches/ms-playwright/webkit/pw_run.sh --headless
102 101 12-00:00:00 14.0 /Users/x/Library/Caches/ms-playwright/webkit-1/WebKit Web Process
103 1 04-11:22:33 0.1 sh -c while :; do sleep 0.2; done /tmp/sim-run-test-abcd/T22
105 9 02-00:00:00 0.0 bash /cache/pw_run.sh`);
  expect(r.status).toBe(1);
  expect(r.stdout).toContain('101 10-04:05:06 8.5 /Library/Caches/ms-playwright/webkit/pw_run.sh --headless');
  for (const pid of ['102', '103', '105']) expect(r.stdout).toMatch(new RegExp(`^${pid} `, 'm'));
  expect(r.stdout).not.toMatch(/\bkill\b/);
  expect(r.stdout.trim().split('\n').at(-1)).toBe('Check each line is not in use before you stop it.');
});

it('leaves recent jobs alone, and anything that only names such a path in its arguments', () => {
  const r = scan(`201 1 01-00:00:00 1.0 sh pw_run.sh
202 1 23:59:59 0.0 /ms-playwright/WebKit
203 1 03:00 0.0 sh -c loop /tmp/sim-run-test-123
421 76 02-03:00:00 0.2 /usr/bin/vim /work/ms-playwright-notes.md
422 1 02-03:00:00 0.2 /usr/bin/vim /tmp/sim-run-test-1/notes
424 1 02-01:00:00 0.1 node /work/scratch/server.js
425 1 02-01:00:00 0.1 node /private/tmp/check.mjs
426 1 02-01:00:00 0.1 less /cache/pw_run.sh`);
  expect(r.status).toBe(0);
  expect(r.stdout).toBe('');
});
