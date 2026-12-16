// US-71: the listing is a fixture. No browser, simulator or scratch job runs.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const scan = (listing: string) => spawnSync('sh', [join(__dirname, 'mac-leftovers.sh')], {
  encoding: 'utf8', env: { ...process.env, MAC_LEFTOVERS_PS: listing },
});

it('lists old browser and simulator jobs and orphaned scratch scripts, then prints one kill command', () => {
  const r = scan(`  101  31 10-04:05:06  8.5 /Library/Caches/ms-playwright/webkit/pw_run.sh
102 101 12-00:00:00 14.0 /ms-playwright/WebKit Web Process
103 1 04-11:22:33 0.1 sh -c loop /tmp/sim-run-test-abcd
104 1 1-00:00:01 0.0 /opt/bin/node /private/tmp/check.mjs
105 9 02-00:00:00 0.0 sh pw_run.sh`);
  expect(r.status).toBe(1);
  expect(r.stdout).toContain('101 10-04:05:06 8.5 /Library/Caches/ms-playwright/webkit/pw_run.sh');
  expect(r.stdout.trim().split('\n').at(-1)).toBe('kill 101 102 103 104 105');
});

it('leaves recent jobs, attached scripts and unrelated daemons alone', () => {
  const r = scan(`201 1 01-00:00:00 1.0 sh pw_run.sh
202 1 23:59:59 0.0 /ms-playwright/WebKit
203 1 03:00 0.0 sh /tmp/sim-run-test-123
204 77 02-00:00:00 0.0 node /tmp/test.js
205 1 02-00:00:00 0.0 node /srv/server.js
206 1 02-00:00:00 0.0 node /srv/server.js /tmp/data.js`);
  expect(r.status).toBe(0);
  expect(r.stdout).toBe('');
});
