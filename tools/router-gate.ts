#!/usr/bin/env tsx
/**
 * The chat-health loop's gate for a summary edit (US-15 AC101, owner decision 2026-12, issue 2565): both
 * routers, the web one (ROUTER_MODEL) and the YouTube one (YOUTUBE_MODEL), four arms each, run in turn
 * (web, YouTube, web, ...) through tools/test-chatbot-matching.ts with the charter's flags.
 *
 * Usage (from the repo root; every arm is a paid harness run, so price it first):
 *   npx tsx tools/router-gate.ts --category <cat> --estimate               # price it, no API call
 *   npx tsx tools/router-gate.ts --category <cat> --save <baseline.json>    # before the edit
 *   npx tsx tools/router-gate.ts --category <cat> --baseline <baseline.json> # after the edit and rebuild-index
 *
 * After the edit it exits 0 (keep) only when neither router's mean passing count falls below its baseline
 * and at least one rises: the charter's "lower or unchanged reverts", over both routers. A run whose fixture
 * count or category differs from the baseline, an arm with an API error, or other than four arms is refused.
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROUTER_MODEL, YOUTUBE_MODEL, getArg } from '../packages/health-core/src/models';
import { printBeforePaying } from './anthropic-messages';

export const ARMS = 4;
export const ROUTERS = { web: ROUTER_MODEL, youtube: YOUTUBE_MODEL } as const;
type Router = keyof typeof ROUTERS;
const ROUTER_NAMES = Object.keys(ROUTERS) as Router[];
export interface ArmResult { passed: number; total: number; apiErrors: number }
export interface GateRecord { category: string; arms: Record<Router, ArmResult[]> }

/** One arm's numbers from the harness's SUMMARY router line. Throws when there is none: never a zero. */
export function parseArm(out: string): ArmResult {
  const m = out.match(/SUMMARY router model=\S+ arm=\S+ pass=(\d+)\/(\d+) .*?apiErrors=(\d+)/);
  if (!m) throw new Error(`the harness printed no SUMMARY router line:\n${out.slice(-2000)}`);
  return { passed: Number(m[1]), total: Number(m[2]), apiErrors: Number(m[3]) };
}

const mean = (arms: ArmResult[]) => arms.reduce((t, a) => t + a.passed, 0) / arms.length;

/** Keep the edit, or not, with the lines that say why. */
export function verdict(before: GateRecord, after: GateRecord): { keep: boolean; lines: string[] } {
  const lines: string[] = [];
  const refused: string[] = [];
  if (before.category !== after.category) refused.push(`category ${after.category}, baseline ${before.category}`);
  let rose = false;
  for (const r of ROUTER_NAMES) {
    const [b, a] = [before.arms[r] ?? [], after.arms[r] ?? []];
    if (b.length !== ARMS || a.length !== ARMS) { refused.push(`${r}: ${a.length} arms, baseline ${b.length}; need ${ARMS}`); continue; }
    if ([...a, ...b].some(x => x.apiErrors > 0)) refused.push(`${r}: an arm had an API error, so its numbers are not trustworthy`);
    const odd = [...a, ...b].find(x => x.total !== b[0].total);
    if (odd) refused.push(`${r}: ${odd.total} fixtures, baseline ${b[0].total}`);
    const [mb, ma] = [mean(b), mean(a)];
    lines.push(`${r} ${mb.toFixed(2)} → ${ma.toFixed(2)} (arms ${a.map(x => x.passed).join(', ')} of ${a[0].total})`);
    if (ma < mb) refused.push(`${r} fell: ${mb.toFixed(2)} → ${ma.toFixed(2)}`);
    if (ma > mb) rose = true;
  }
  if (!rose && refused.length === 0) refused.push('neither router rose: unchanged reverts');
  lines.push(refused.length ? `REVERT: ${refused.join('; ')}` : 'GATE keep: neither router fell and one rose');
  return { keep: refused.length === 0, lines };
}

const HARNESS = fileURLToPath(new URL('./test-chatbot-matching.ts', import.meta.url));

/** One harness run in a child process, after `label` is printed; resolves with its stdout. Its exit code is not the gate's. */
async function spawnArm(args: string[], label?: string): Promise<string> {
  if (label) await printBeforePaying(label);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...process.execArgv, HARNESS, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d: Buffer) => { out += d; });
    child.on('error', reject);
    child.on('close', () => resolve(out));
  });
}

/** The gate. `runArm` runs one harness command and returns its stdout. Returns the exit code. */
export async function runGate(args: string[], runArm: (args: string[], label?: string) => Promise<string> = spawnArm, log: (line: string) => void = console.log): Promise<number> {
  const category = getArg(args, '--category', '');
  const save = getArg(args, '--save', '');
  const baseline = getArg(args, '--baseline', '');
  const estimate = args.includes('--estimate');
  if (!category || !(estimate || save || baseline)) {
    log('Usage: npx tsx tools/router-gate.ts --category <cat> (--estimate | --save <file> | --baseline <file>)');
    return 1;
  }
  const armArgs = (r: Router) => ['--category', category, '--runs', '3', '--concurrency', '5', '--model', ROUTERS[r]];
  if (estimate) {
    for (const r of ROUTER_NAMES) {
      const line = (await runArm([...armArgs(r), '--estimate'])).split('\n').find(l => l.startsWith('ESTIMATE')) ?? '(no estimate)';
      log(`${r} (${ROUTERS[r]}), one arm, priced at Sonnet 5.5 rates whatever the model: ${line}`);
    }
    log(`The gate runs each × ${ARMS} arms, once before the edit and once after.`);
    return 0;
  }
  // Read the baseline before any paid arm, and refuse another category there and then.
  const before = baseline ? JSON.parse(readFileSync(baseline, 'utf-8')) as GateRecord : null;
  if (before && before.category !== category) {
    log(`REVERT: category ${category}, baseline ${before.category}`);
    return 1;
  }
  const run: GateRecord = { category, arms: { web: [], youtube: [] } };
  for (let i = 0; i < ARMS; i++) {
    for (const r of ROUTER_NAMES) {
      const result = parseArm(await runArm(armArgs(r), `arm ${i + 1} ${r}:`));
      run.arms[r].push(result);
      log(` ${result.passed}/${result.total}`);
      // An API error makes the run untrustworthy: stop before paying for the rest.
      if (result.apiErrors) { log(`REVERT: ${result.apiErrors} API errors in arm ${i + 1} ${r}; nothing saved or compared`); return 1; }
    }
  }
  if (save) {
    writeFileSync(save, JSON.stringify(run, null, 2) + '\n');
    log(`Baseline saved to ${save}`);
    return 0;
  }
  const v = verdict(before!, run);
  for (const line of v.lines) log(line);
  return v.keep ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runGate(process.argv.slice(2)).then(code => process.exit(code), (e: Error) => { console.error(e.message); process.exit(1); });
}
