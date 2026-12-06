/**
 * US-15 AC101: a summary edit is gated on both routers, the web one (ROUTER_MODEL) and the YouTube one
 * (YOUTUBE_MODEL), four arms each, in one command. Offline: arms are faked, or run through the in-process
 * harness with fetch stubbed, so no call leaves the machine.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROUTER_MODEL, YOUTUBE_MODEL } from '../packages/health-core/src/models';
import { ARMS, parseArm, runGate, verdict, type ArmResult, type GateRecord } from './router-gate';
import { noColour, runHarness, textReply } from './test-chatbot-matching-inprocess';

const arm = (passed: number, total = 65, apiErrors = 0): ArmResult => ({ passed, total, apiErrors });
const record = (web: number[], youtube: number[], total = 65): GateRecord =>
  ({ category: 'cardiovascular', arms: { web: web.map(p => arm(p, total)), youtube: youtube.map(p => arm(p, total)) } });

describe('parseArm reads the harness\'s own SUMMARY line (US-15 AC101)', () => {
  const INDEX = [{ title: 'Pin A', handle: 'pin-a', url: 'https://example.com/a', type: 'article', summary: 'Synthetic summary A.' }];
  const FIXTURES = [
    { query: 'q-gate-one', category: 'pin', expected: ['pin-a'] },
    { query: 'q-gate-two', category: 'pin', expected: ['pin-a'] },
  ];
  async function harness(answer: (query: string) => Response) {
    const dir = mkdtempSync(join(tmpdir(), 'router-gate-'));
    try {
      writeFileSync(join(dir, 'index.json'), JSON.stringify(INDEX));
      const r = await runHarness(['--index', join(dir, 'index.json'), '--category', 'pin', '--runs', '1', '--model', YOUTUBE_MODEL], {
        fixtures: FIXTURES,
        fetch: async (_url, init) => answer(JSON.stringify(JSON.parse(String(init.body)).messages)),
      });
      return noColour(r.out);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('one case routed, one not: 1 of 2, no API error', async () => {
    const out = await harness(q => textReply(q.includes('q-gate-two') ? '{"handles":[]}' : '{"handles":["pin-a"]}'));
    expect(parseArm(out)).toEqual({ passed: 1, total: 2, apiErrors: 0 });
  }, 60_000);

  it('counts API errors, so the gate can refuse the arm', async () => {
    const out = await harness(q => (q.includes('q-gate-two') ? new Response('overloaded', { status: 529 }) : textReply('{"handles":["pin-a"]}')));
    expect(parseArm(out)).toMatchObject({ passed: 1, total: 2 });
    expect(parseArm(out).apiErrors).toBeGreaterThan(0);
  }, 60_000);

  it('a run with no SUMMARY line is an error, never a zero', () => {
    expect(() => parseArm('No queries match category "made-up"')).toThrow(/SUMMARY/);
  });
});

describe('verdict: neither router may fall, and one must rise (US-15 AC101)', () => {
  const before = record([59, 59, 59, 59], [55, 56, 53, 54]);
  it.each<[string, GateRecord, boolean, RegExp]>([
    ['web rises, YouTube holds its mean', record([61, 61, 61, 61], [54, 55, 55, 54]), true, /web 59\.00 → 61\.00.*youtube 54\.50 → 54\.50/s],
    ['web rises, YouTube falls (W49 edit A)', record([61, 61, 61, 61], [54, 54, 53, 54]), false, /youtube fell: 54\.50 → 53\.75/],
    ['YouTube rises, web falls', record([58, 59, 59, 59], [56, 56, 56, 56]), false, /web fell: 59\.00 → 58\.75/],
    ['both unchanged', record([59, 59, 59, 59], [55, 56, 53, 54]), false, /neither router rose/],
    ['both rise', record([60, 60, 60, 60], [55, 55, 55, 55]), true, /keep/],
  ])('%s', (_label, after, keep, says) => {
    const v = verdict(before, after);
    expect(v.keep).toBe(keep);
    expect(v.lines.join('\n')).toMatch(says);
  });

  it('refuses a run whose fixture count differs from the baseline', () => {
    const v = verdict(before, record([62, 62, 62, 62], [57, 57, 57, 57], 66));
    expect(v.keep).toBe(false);
    expect(v.lines.join('\n')).toMatch(/66 fixtures, baseline 65/);
  });

  it('refuses a run with an API error in any arm', () => {
    const after = record([62, 62, 62, 62], [57, 57, 57, 57]);
    after.arms.youtube[2] = arm(57, 65, 1);
    const v = verdict(before, after);
    expect(v.keep).toBe(false);
    expect(v.lines.join('\n')).toMatch(/API error/);
  });

  it('refuses a baseline or run with other than four arms per router', () => {
    expect(verdict(record([59, 59, 59], [55, 55, 55, 55]), record([60, 60, 60, 60], [55, 55, 55, 55])).keep).toBe(false);
  });
});

describe('runGate: one command, both routers, four interleaved arms each (US-15 AC101)', () => {
  const SUMMARY = (p: number) => `SUMMARY router model=x arm=thinking-off pass=${p}/65 (90.0%) calls=196 apiErrors=0 p50=1ms p90=1ms tokens in=1 cacheRead=1 cacheWrite=1 out=1 cost=$0.1000 per1000calls=$0.500`;

  function fake(score: (model: string) => number) {
    const calls: string[][] = [];
    const runArm = async (args: string[]) => { calls.push(args); return SUMMARY(score(args[args.indexOf('--model') + 1])); };
    return { calls, runArm };
  }

  it('--save runs web and YouTube arms in turn, with the charter\'s flags, and writes the baseline', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'router-gate-'));
    try {
      const file = join(dir, 'baseline.json');
      const { calls, runArm } = fake(m => (m === ROUTER_MODEL ? 59 : 55));
      const code = await runGate(['--category', 'cardiovascular,condition-guides', '--save', file], runArm, () => {});
      expect(code).toBe(0);
      expect(calls).toHaveLength(2 * ARMS);
      expect(calls.map(a => a[a.indexOf('--model') + 1])).toEqual(Array(ARMS).fill([ROUTER_MODEL, YOUTUBE_MODEL]).flat());
      for (const a of calls) expect(a.join(' ')).toMatch(/^--category cardiovascular,condition-guides --runs 3 --concurrency 5 --model /);
      const saved = JSON.parse(readFileSync(file, 'utf-8')) as GateRecord;
      expect(saved.arms.web.map(a => a.passed)).toEqual([59, 59, 59, 59]);
      expect(saved.arms.youtube.map(a => a.passed)).toEqual([55, 55, 55, 55]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('--baseline exits 0 when the edit keeps, 1 when a router falls or the category differs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'router-gate-'));
    try {
      const file = join(dir, 'baseline.json');
      writeFileSync(file, JSON.stringify(record([59, 59, 59, 59], [55, 55, 55, 55])));
      const run = (web: number, yt: number, category = 'cardiovascular') =>
        runGate(['--category', category, '--baseline', file], fake(m => (m === ROUTER_MODEL ? web : yt)).runArm, () => {});
      expect(await run(61, 55)).toBe(0);
      expect(await run(61, 54)).toBe(1);
      expect(await run(61, 56, 'supplement')).toBe(1);
      // Another category is refused before any paid arm runs.
      const other = fake(() => 61);
      expect(await runGate(['--category', 'supplement', '--baseline', file], other.runArm, () => {})).toBe(1);
      expect(other.calls).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stops at the first arm with an API error, saving nothing', async () => {
    const calls: string[][] = [];
    const lines: string[] = [];
    const runArm = async (args: string[]) => { calls.push(args); return SUMMARY(55).replace('apiErrors=0', calls.length === 2 ? 'apiErrors=1' : 'apiErrors=0'); };
    expect(await runGate(['--category', 'pin', '--save', join(tmpdir(), 'router-gate-never.json')], runArm, l => lines.push(l))).toBe(1);
    expect(calls).toHaveLength(2);
    expect(lines.join('\n')).toMatch(/REVERT: 1 API errors in arm 1 youtube/);
  });

  it('refuses a command with no --category, or with neither --save nor --baseline, before any arm runs', async () => {
    const { calls, runArm } = fake(() => 1);
    expect(await runGate(['--save', 'x.json'], runArm, () => {})).toBe(1);
    expect(await runGate(['--category', 'pin'], runArm, () => {})).toBe(1);
    expect(calls).toHaveLength(0);
  });

  it('--estimate prices one arm per router through the harness\'s --estimate, and runs no arm', async () => {
    const { calls, runArm } = fake(() => 1);
    const lines: string[] = [];
    const code = await runGate(['--category', 'pin', '--estimate'], async (args) => { await runArm(args); return 'ESTIMATE router calls=4 x'; }, l => lines.push(l));
    expect(code).toBe(0);
    expect(calls.map(a => a.at(-1))).toEqual(['--estimate', '--estimate']);
    expect(lines.join('\n')).toMatch(/× 4 arms/);
  });
});
