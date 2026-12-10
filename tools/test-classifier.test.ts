/**
 * US-15 AC24c: the classifier test (tools/test-classifier.ts) reads --runs and --concurrency by the router
 * harness's rule (`positiveInt`): digits only and 1 or more, or exit 1 before the key check and any API call.
 * Before, `--runs abc` made no call and printed "Passing: 37/37" and "All classifier tests passed", exit 0.
 * Offline: each run is in this process with `fetch` stubbed and a stub key (runHarness), one synthetic fixture.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './test-helpers';
import { noColour, runHarness, textReply } from './test-chatbot-matching-inprocess';

const CLASSIFIER = join(REPO_ROOT, 'tools/test-classifier.ts');
const FIXTURES = [{ query: 'q-classifier-count', category: 'pin', expected_classification: 'GREETING' }];

async function run(flags: string[], key = true) {
  let calls = 0;
  const r = await runHarness(flags, {
    entry: CLASSIFIER, fixtures: FIXTURES, key,
    fetch: async () => { calls++; return textReply('GREETING'); },
  });
  return { status: r.status, out: noColour(r.out), err: r.err, calls };
}

describe('test-classifier count flags (US-15 AC24c)', () => {
  it.each([
    [['--runs', 'abc'], '--runs'],
    [['--concurrency', 'abc'], '--concurrency'],
    [['--runs', '0'], '--runs'],
    [['--concurrency', '1.5'], '--concurrency'],
    [['--concurrency', '--verbose'], '--concurrency'],
    [['--runs'], '--runs'],
  ])('%j exits 1 naming the flag, with no API call and no pass line', async (flags, flag) => {
    const r = await run(flags);
    expect(r.err, r.out).toContain(`Error: ${flag} must be a whole number of 1 or more`);
    expect(r.status).toBe(1);
    expect(r.calls).toBe(0);
    expect(r.out).not.toContain('Passing');
    expect(r.out).not.toContain('All classifier tests passed');
  });

  it.each(['--runs', '--concurrency'])('refuses %s abc before the key check: with no key set, the error names the flag, not the key', async (flag) => {
    const r = await run([flag, 'abc'], false);
    expect(r.err).toContain(`Error: ${flag} must be a whole number of 1 or more`);
    expect(r.err).not.toContain('API_KEY');
    expect(r.status).toBe(1);
    expect(r.calls).toBe(0);
  });

  it.each([
    [[], 3, 2],
    [['--runs', '2', '--concurrency', '1'], 2, 1],
  ])('%j runs the case that many times and passes', async (flags, calls, concurrency) => {
    const r = await run(flags);
    expect(r.out, r.err).toContain('Passing: 1/1');
    expect(r.out).toContain(`Runs each:   ${calls}`);
    expect(r.out).toContain(`Concurrency: ${concurrency}`);
    expect(r.out).toContain(`calls=${calls}`);
    expect(r.calls).toBe(calls);
    expect(r.status).toBe(0);
  });
});
