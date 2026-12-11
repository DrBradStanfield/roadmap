/**
 * US-09 AC41a: shipped code calls no browser API newer than the supported
 * floor unless it feature-detects it first.
 *
 * THE FLOOR IS SAFARI 16.4 (iOS 16.4): US-09 AC41, Brad 2026-11-09. Not
 * Safari 14: AC13g's Safari 14/15 fallbacks predate AC41 and are kept but
 * optional. So `throwIfAborted` (15.4) and `AbortSignal.timeout` (16.0) are
 * fine; `AbortSignal.any` (17.4) is not, and breaks a supported browser.
 *
 * Each entry's Safari version is from MDN browser-compat-data 6.0.0
 * (safari and safari_ios agree for all of these). Scanned: non-test files in
 * the four trees that ship to a browser or the iPhone engine. Comment lines
 * are skipped. Not covered: CSS; generic
 * method names this scan cannot tell apart (Set `.union` / `.difference` vs
 * zod's, `.bytes()` vs our own, `.transfer()`); iterator helpers on anything
 * but `.values()` / `.keys()` / `.entries()` (a generator's `.map().toArray()`);
 * and destructured statics (`const { withResolvers } = Promise`). Dependencies
 * are covered only as built into the committed storefront bundles (the last
 * describe below).
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TREES = ['packages/health-core/src', 'widget-src/src', 'widget-src/standalone', 'ios/engine'];

/** API, the Safari version that added it, and the one file allowed to use it behind a feature-detect. */
const ABOVE_FLOOR: Array<{ api: string; safari: string; pattern: RegExp; sample: string; allowedIn?: string }> = [
  { api: 'AbortSignal.any', safari: '17.4', pattern: /\bAbortSignal\.any\s*\(/, sample: 'AbortSignal.any([a, b])', allowedIn: 'packages/health-core/src/adapter.ts' },
  { api: 'Promise.withResolvers', safari: '17.4', pattern: /\bPromise\.withResolvers\b|\bP\.withResolvers\s*\(/, sample: 'Promise.withResolvers()', allowedIn: 'widget-src/src/lib/promise-with-resolvers.ts' },
  { api: 'Object.groupBy', safari: '17.4', pattern: /\bObject\.groupBy\s*\(/, sample: 'Object.groupBy(rows, f)' },
  { api: 'Map.groupBy', safari: '17.4', pattern: /\bMap\.groupBy\s*\(/, sample: 'Map.groupBy(rows, f)' },
  { api: 'Element.checkVisibility', safari: '17.4', pattern: /\.checkVisibility\s*\(/, sample: 'el.checkVisibility()' },
  { api: 'Set methods', safari: '17.0', pattern: /\.(symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom|intersection)\s*\(/, sample: 'a.isSubsetOf(b)' },
  { api: 'URL.canParse', safari: '17.0', pattern: /\bURL\.canParse\s*\(/, sample: 'URL.canParse(s)' },
  { api: 'RegExp v flag', safari: '17.0', pattern: /\bnew RegExp\((?:[^()]|\([^()]*\))*?,\s*["'`][dgimsuy]*v[dgimsuy]*["'`]\s*\)/, sample: "new RegExp(s, 'v')" }, // esbuild prints a `/.../v` literal this way below Safari 17
  { api: 'RegExp v flag (literal)', safari: '17.0', pattern: /(?:^|[=(,:!&|?{};[]\s*)\/(?![*/])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[dgimsuy]*v[dgimsuy]*(?![\w$>])/, sample: 'const r = /[\\p{L}--[a-z]]/v;' },
  { api: 'Response.json (static)', safari: '17.0', pattern: /\bResponse\.json\s*\(/, sample: 'Response.json({})' },
  { api: 'URL.parse', safari: '18.0', pattern: /\bURL\.parse\s*\(/, sample: 'URL.parse(s)' },
  { api: 'Document.startViewTransition', safari: '18.0', pattern: /\.startViewTransition\s*\(/, sample: 'document.startViewTransition(f)' },
  { api: 'Promise.try', safari: '18.2', pattern: /\bPromise\.try\s*\(/, sample: 'Promise.try(f)' },
  { api: 'RegExp.escape', safari: '18.2', pattern: /\bRegExp\.escape\s*\(/, sample: 'RegExp.escape(s)' },
  { api: 'Uint8Array base64', safari: '18.2', pattern: /\bUint8Array\.fromBase64\s*\(|\.toBase64\s*\(/, sample: 'Uint8Array.fromBase64(s)' },
  { api: 'Iterator helpers', safari: '18.4', pattern: /\bIterator\.from\s*\(|\.(values|keys|entries)\(\)\.(map|filter|take|drop|flatMap|reduce|toArray|forEach|some|every|find)\s*\(/, sample: 'm.values().map(f)' },
  { api: 'ReadableStream.from', safari: 'none', pattern: /\bReadableStream\.from\s*\(/, sample: 'ReadableStream.from(it)' },
  { api: 'requestIdleCallback', safari: 'none', pattern: /\brequestIdleCallback\s*\(/, sample: 'requestIdleCallback(f)' },
];

const isComment = (line: string) => /^\s*(\/\/|\/?\*)/.test(line);

function shippedFiles(): string[] {
  return execFileSync('git', ['ls-files', ...TREES.flatMap((t) => [`${t}/*.ts`, `${t}/*.tsx`, `${t}/*.js`, `${t}/*.mjs`])], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && !/\.(test|spec|pins\.test)\.|\/__tests__\/|\.d\.ts$/.test(f));
}

function hits(): Array<{ file: string; line: number; api: string; safari: string }> {
  const out: Array<{ file: string; line: number; api: string; safari: string }> = [];
  for (const file of shippedFiles()) {
    readFileSync(join(ROOT, file), 'utf8').split('\n').forEach((text, i) => {
      if (isComment(text)) return;
      for (const { api, safari, pattern } of ABOVE_FLOOR) if (pattern.test(text)) out.push({ file, line: i + 1, api, safari });
    });
  }
  return out;
}

describe('US-09 AC41a: no browser API newer than Safari 16.4 (AC41) outside its feature-detect', () => {
  it('every pattern matches its own sample, so none is dead', () => {
    for (const { api, pattern, sample } of ABOVE_FLOOR) expect(pattern.test(sample), api).toBe(true);
  });

  it('shipped code uses none of them, except at its one feature-detecting site', () => {
    const found = hits();
    const unguarded = found
      .filter((h) => ABOVE_FLOOR.find((a) => a.api === h.api)!.allowedIn !== h.file)
      .map((h) => `${h.file}:${h.line} uses ${h.api} (Safari ${h.safari}; floor 16.4, US-09 AC41)`);
    expect(unguarded).toEqual([]);
  });

  it('each allowed site still holds its feature-detect', () => {
    expect(readFileSync(join(ROOT, 'packages/health-core/src/adapter.ts'), 'utf8')).toMatch(/typeof AbortSignal\.any === 'function'\s*\n?\s*\? AbortSignal\.any\(/);
    expect(readFileSync(join(ROOT, 'widget-src/src/lib/promise-with-resolvers.ts'), 'utf8')).toMatch(/if \(typeof P\.withResolvers === 'function'\) return;/);
  });
});

/**
 * The same scan over the built storefront bundles, so a dependency counts too
 * (B12). pdf.js 4.x called Promise.withResolvers unguarded and every PDF read
 * failed below Safari 17.4 (b3d33a38a, sentry 6W); the source scan above never
 * reads node_modules. The bundles are committed, so CI needs no build step;
 * `build:shopify-prod` and `build:widget` write the same folder, so a local
 * build is scanned too.
 * A bundled use passes only if it is feature-detected at its site, its fallback
 * is installed in the same chunk, or it is a pinned pdf.js site our reader
 * (getDocument, getTextContent, render) never runs.
 */
const BUILT = 'extensions/health-tool-widget/assets';
/** Feature-detects as the minifier prints them, read in the text just before a use. */
const SITE_GUARD: Record<string, RegExp> = {
  'AbortSignal.any': /typeof AbortSignal\.any\s*===?\s*["']function["']\s*\?\s*$/, // fetchOrFail, health-core adapter.ts
  'Uint8Array base64': /Uint8Array(\.prototype)?\.(toBase64|fromBase64)\s*\?\s*[\w$]*$/, // pdf.js: `X ? use X : fallback`
};
/** Fallbacks installed for a whole chunk, its inlined pdf.js worker included. */
const CHUNK_GUARD: Record<string, RegExp> = {
  'Promise.withResolvers': /const ([\w$]+)=Promise;typeof \1\.withResolvers\s*!==?\s*["']function["']\s*&&\s*\(\1\.withResolvers\s*=/, // promise-with-resolvers.ts, bound to Promise
  'Promise.try': /(typeof Promise\.try\s*!==?\s*["']function["']|["']function["']\s*!==?\s*typeof Promise\.try)\s*&&\s*\(Promise\.try\s*=/, // pdf.js's own
};
/**
 * The pdf.js worker runs in its own realm, so the chunk that builds it from a
 * Blob must prepend the same installer: `const X=`(${installer})();\n``, then
 * `new Blob([X, worker])`. Checked in every chunk that inlines the worker.
 */
const WORKER_PREFIX = /function ([\w$]+)\(\)\{const ([\w$]+)=Promise;typeof \2\.withResolvers[\s\S]*?const ([\w$]+)=`\(\$\{\1\}\)\(\);\n`[\s\S]*new Blob\(\[\3,/;
const PDF_CHUNK = 'health-plan-v2-pdf-extract.js';
/**
 * Unguarded pdf.js uses our reader never runs, each pinned by its chunk and a
 * name near it that minifying keeps (read in pdfjs-dist 4.10.38, not run on an
 * old Safari). A new, moved or missing site fails and asks to be read.
 */
const UNREACHED: Array<{ file: string; api: string; near: string }> = [
  { file: PDF_CHUNK, api: 'AbortSignal.any', near: 'combinedSignal(' }, // AnnotationEditorUIManager: only pdf.js's viewer builds it, and we do not bundle the viewer
  { file: PDF_CHUNK, api: 'AbortSignal.any', near: '"touchstart"' }, // TouchManager constructor, same viewer-only editor
  { file: PDF_CHUNK, api: 'AbortSignal.any', near: '"touchmove"' }, // TouchManager pinch handler, same
  { file: PDF_CHUNK, api: 'Iterator helpers', near: 'needAppearances' }, // the worker's SaveDocument handler: we never call saveDocument
];

function builtHits(): Array<{ file: string; api: string; guarded: boolean; at: string; near: string }> {
  const out: Array<{ file: string; api: string; guarded: boolean; at: string; near: string }> = [];
  for (const file of readdirSync(join(ROOT, BUILT)).filter((f) => f.endsWith('.js'))) {
    const code = readFileSync(join(ROOT, BUILT, file), 'utf8');
    for (const { api, pattern } of ABOVE_FLOOR) {
      for (const m of code.matchAll(new RegExp(pattern.source, 'g'))) {
        const guarded = !!(SITE_GUARD[api]?.test(code.slice(Math.max(0, m.index - 80), m.index)) || CHUNK_GUARD[api]?.test(code));
        out.push({ file, api, guarded, at: code.slice(Math.max(0, m.index - 40), m.index + 40), near: code.slice(Math.max(0, m.index - 100), m.index + 120) });
      }
    }
  }
  return out;
}

describe('US-09 AC41a: the built widget bundles, dependencies included, use no API newer than Safari 16.4 unguarded', () => {
  const found = builtHits();

  it('the scan reads the bundles and finds pdf.js\'s Promise.withResolvers calls behind their fallback (the control)', () => {
    expect(found.filter((h) => h.api === 'Promise.withResolvers' && h.guarded).length).toBeGreaterThan(0);
  });

  it('every chunk that inlines the pdf.js worker prepends the Promise.withResolvers fallback to it', () => {
    const workers = readdirSync(join(ROOT, BUILT)).filter((f) => f.endsWith('.js') && readFileSync(join(ROOT, BUILT, f), 'utf8').includes('class WorkerMessageHandler'));
    expect(workers.length, 'no bundle inlines the pdf.js worker; read how it is loaded now').toBeGreaterThan(0);
    for (const f of workers) expect(readFileSync(join(ROOT, BUILT, f), 'utf8'), f).toMatch(WORKER_PREFIX);
  });

  it('every use is feature-detected, has its fallback in its chunk, or is a pinned pdf.js site our reader never runs', () => {
    const unguarded = found.filter((h) => !h.guarded);
    const pinsOf = (h: (typeof found)[number]) => UNREACHED.filter((p) => p.file === h.file && p.api === h.api && h.near.includes(p.near));
    const unexplained = unguarded.filter((h) => pinsOf(h).length !== 1).map((h) => `${BUILT}/${h.file} uses ${h.api} (floor 16.4, US-09 AC41): ...${h.at}...`);
    const perPin = UNREACHED.map((p) => `${p.file} ${p.api} near ${p.near}: ${unguarded.filter((h) => pinsOf(h).includes(p)).length}`);
    expect({ unexplained, perPin }).toEqual({ unexplained: [], perPin: UNREACHED.map((p) => `${p.file} ${p.api} near ${p.near}: 1`) });
  });
});
