// One run at a time: a timed-out vitest case keeps running and would restore globals under the next case.
import fs from 'node:fs';
import { format } from 'node:util';
import { join } from 'node:path';
import { vi } from 'vitest';
import { REPO_ROOT } from './test-helpers';

const HARNESS = join(REPO_ROOT, 'tools/test-chatbot-matching.ts');

class Exit { constructor(readonly code: number) {} }

let claimed = false;

/** Raw stdout and stderr, colours kept. */
export interface HarnessRun { status: number | null; out: string; err: string }

export const noColour = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');

export interface HarnessOptions {
  /** The default stub rejects immediately. The CLI catches fetch errors,
   * so runHarness also throws after the run. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Replaces tools/test-queries.json. */
  fixtures?: unknown[];
  /** false omits the API key; default sets a stub key. */
  key?: boolean;
  cwd?: string;
  entry?: string;
}

export async function runHarness(argv: string[], opts: HarnessOptions = {}): Promise<HarnessRun> {
  if (claimed) throw new Error('runHarness: an earlier run has not restored its globals yet (a case abandoned on timeout?); runs must not overlap');
  claimed = true;
  let out = '', err = '', status: number | null = null;
  const unexpected: string[] = [];
  const saved = {
    argv: process.argv, fetch: globalThis.fetch, read: fs.readFileSync, exit: process.exit,
    log: console.log, error: console.error, warn: console.warn,
    stdout: process.stdout.write, stderr: process.stderr.write,
    env: { ...process.env },
  };
  let cwd: ReturnType<typeof vi.spyOn> | null = null;
  try {
    cwd = vi.spyOn(process, 'cwd').mockReturnValue(opts.cwd ?? REPO_ROOT);
    process.argv = [process.execPath, opts.entry ?? HARNESS, ...argv];
    delete process.env.ANTHROPIC_API_KEY; // Never use a real key or let a call leave the machine.
    delete process.env.ANTHROPIC_TEST_API_KEY;
    delete process.env.TOPIC_MASTER_HIDE;
    if (opts.key !== false) process.env.ANTHROPIC_TEST_API_KEY = 'stub';
    globalThis.fetch = (opts.fetch ?? (async (url: string) => { unexpected.push(String(url)); throw new Error(`unexpected fetch ${url}`); })) as typeof fetch;
    if (opts.fixtures) {
      const text = JSON.stringify(opts.fixtures);
      fs.readFileSync = ((p: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
        String(p).endsWith('tools/test-queries.json') ? text : (saved.read as (...a: unknown[]) => unknown)(p, ...rest)) as typeof fs.readFileSync;
    }
    console.log = (...a: unknown[]) => { out += format(...a) + '\n'; };
    console.error = console.warn = (...a: unknown[]) => { err += format(...a) + '\n'; };
    const writer = (append: (s: string) => void) => ((chunk: unknown, ...rest: unknown[]) => {
      append(String(chunk));
      const cb = rest.find(r => typeof r === 'function') as (() => void) | undefined;
      cb?.();
      return true;
    }) as typeof process.stdout.write;
    process.stdout.write = writer(s => { out += s; });
    process.stderr.write = writer(s => { err += s; });
    process.exit = ((code?: number) => { throw new Exit(code ?? 0); }) as typeof process.exit;
    vi.resetModules();
    await import(opts.entry ?? HARNESS);
    status = 0;
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    status = e.code;
  } finally {
    process.argv = saved.argv;
    globalThis.fetch = saved.fetch;
    fs.readFileSync = saved.read;
    process.exit = saved.exit;
    console.log = saved.log; console.error = saved.error; console.warn = saved.warn;
    process.stdout.write = saved.stdout; process.stderr.write = saved.stderr;
    for (const k of Object.keys(process.env)) if (!(k in saved.env)) delete process.env[k];
    Object.assign(process.env, saved.env);
    cwd?.mockRestore();
    claimed = false;
  }
  if (unexpected.length) throw new Error(`runHarness: unexpected fetch with no stub given: ${unexpected.join(', ')}`);
  return { status, out, err };
}

export function reply(content: unknown[], stopReason = 'end_turn', extra: object = {}): Response {
  return new Response(JSON.stringify({ content, stop_reason: stopReason, usage: { input_tokens: 1, output_tokens: 1 }, ...extra }),
    { status: 200, headers: { 'content-type': 'application/json' } });
}

export const textReply = (text: string) => reply([{ type: 'text', text }]);
