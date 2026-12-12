/**
 * US-15 AC98: the chat bundle's entry and its lazy chunk, as the build emits them. A browser keeps a
 * module's failed fetch failed for that URL, so the entry must ask for the chunk again under
 * `?retry=<n>`, and the chunk must import the entry only by its plain relative name (the URL the page
 * already loaded), so a retried chunk shares the one entry.
 * US-15 AC99: its stylesheet, health-site-chat.css, carries only what the chat draws. Every store page
 * loads it at once (the chat blocks' stylesheet tag), so the tool's rules stay out, and the rules the
 * storefront themes need stay in. Builds the chat bundle in memory, once for both.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { build, type Rollup } from 'vite';
import { gzipSync } from 'node:zlib';
import siteChat from './vite.config.site-chat';

// About 16 KB today; it was 93 KB (17.5 KB gzip) when it was the whole widget sheet.
const CEILING_BYTES = 20_000;
// The tool's own selector families: none of them is drawn by the chat.
// Read with no fallback, and defined in neither the chat's sheet nor the tool's (so unset before this
// sheet was cut down too): listed so a new one fails here. Behaviour left as it was.
const UNSET_TOKENS = ['--color-bg-light', '--color-border'];
// Words an `animation` shorthand may hold that are not a keyframes name.
const ANIMATION_WORDS = new Set(['none', 'infinite', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear', 'step-start', 'step-end',
  'forwards', 'backwards', 'both', 'normal', 'reverse', 'alternate', 'alternate-reverse', 'running', 'paused', 'initial', 'inherit', 'unset']);
const TOOL_ONLY = ['bt-', 'mh-', 'alr-', 'suggestion', 'supplement', 'history-', 'review-', 'upload-', 'section-card', 'screening-', 'about-', 'hr-sync', 'hr-hero', 'stat-'];

// The build cannot depend on the time zone, so CI runs it on the UTC leg only (ci.yml ZONE_FREE_TESTS, TA-W13).
describe.skipIf(process.env.ZONE_FREE_TESTS === 'skip')('the chat bundle as built (US-15 AC98, AC99)', () => {
  let output: (Rollup.OutputChunk | Rollup.OutputAsset)[] = [];
  beforeAll(async () => {
    const result = await build({ ...siteChat, configFile: false, logLevel: 'silent', build: { ...siteChat.build, write: false, sourcemap: false } });
    output = (Array.isArray(result) ? result : [result as Rollup.RollupOutput]).flatMap((r) => r.output);
  }, 120_000);

  it('the entry imports nothing statically and the chunk dynamically, by its fixed name and under ?retry=n; the chunk imports only the entry, by name', () => {
    const chunks = output.filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
    expect(chunks.map((c) => c.fileName).sort()).toEqual(['health-site-chat-chat-bundle.js', 'health-site-chat.js']);
    const entry = chunks.find((c) => c.fileName === 'health-site-chat.js')!;
    const chat = chunks.find((c) => c.fileName === 'health-site-chat-chat-bundle.js')!;
    expect(entry.imports).toEqual([]);
    expect(entry.dynamicImports).toEqual(['health-site-chat-chat-bundle.js']);
    expect(entry.code).toContain('import("./health-site-chat-chat-bundle.js")');
    // The retry asks for the chunk's fixed name under a live attempt count (a constant URL would fail again).
    expect(entry.code).toContain('"health-site-chat-chat-bundle.js"');
    expect(/\?retry=\$\{\w+\}/.test(entry.code), 'the retry URL').toBe(true);
    // The chunk reaches the entry only by its plain relative name: no query, no other file.
    expect(chat.imports).toEqual(['health-site-chat.js']);
    expect(chat.dynamicImports).toEqual([]);
    expect(chat.code).toMatch(/^import\s*\{[^}]*\}\s*from\s*"\.\/health-site-chat\.js";/);
    expect(chat.code).not.toMatch(/health-site-chat\.js[?#]/);
  });

  it('US-15 AC99 keeps the feedback form and its request out of both scripts', () => {
    const chunks = output.filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
    const modules = chunks.flatMap(c => c.moduleIds);
    expect(modules.some(id => id.endsWith('/ChatSection.tsx'))).toBe(true);
    expect(modules.filter(id => id.endsWith('/FeedbackForm.tsx'))).toEqual([]);
    for (const chunk of chunks) expect(chunk.code).not.toContain('/api/feedback');
  });

  describe('its stylesheet (US-15 AC99)', () => {
    let css = '';
    beforeAll(() => {
      const sheets = output.filter((o): o is Rollup.OutputAsset => o.type === 'asset' && o.fileName.endsWith('.css'));
      expect(sheets.map((s) => s.fileName)).toEqual(['health-site-chat.css']);
      css = String(sheets[0].source);
    });

    it('stays under its ceiling and carries no tool-only selector family', () => {
      expect(css.length).toBeGreaterThan(0);
      expect(css.length, `${css.length} B, ${gzipSync(css).length} B gzip`).toBeLessThan(CEILING_BYTES);
      for (const family of TOOL_ONLY) expect(css, family).not.toMatch(new RegExp(`\\.${family}`));
      // The field controls' sheet and its global number-input rules stay with the tool.
      expect(css).not.toMatch(/input\[type=(number|"number")\]/);
    });

    it('keeps the bubble, its panel and the theme rules the storefronts need', () => {
      const rule = (selector: string) => css.match(new RegExp(`(?:^|[}\\s])${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] ?? '';
      // The bubble, drawn by the loader before the chat's code loads: fixed, lifted by fab-lift.ts, z-index 999 (AC95).
      expect(rule('.chat-fab')).toMatch(/position:fixed/);
      expect(rule('.chat-fab')).toMatch(/bottom:var\(--chat-fab-bottom/);
      expect(rule('.chat-fab')).toMatch(/z-index:999(;|$)/);
      // Hidden while a theme's phone menu is open (AC96), and on a phone page with the embedded panel (AC53).
      expect(rule('body:has(details#Details-menu-drawer-container[open]) .chat-fab')).toBe('display:none');
      expect(css).toContain('body:has(#health-chatbot-embed-root) .chat-fab');
      // The busy pulse while the code loads (AC98), still under reduced motion.
      expect(css).toMatch(/\.chat-fab\[aria-busy=true\] \.chat-fab-icon\{[^}]*animation/);
      expect(css).toMatch(/@media\(prefers-reduced-motion:reduce\)\{\.chat-fab\[aria-busy=true\] \.chat-fab-icon\{/);
      // The panel, its history list, messages and error line, the embedded panel and its column header.
      for (const selector of ['.chat-expanded', '.chat-thread-list', '.chat-thread-item', '.chat-message--user', '.chat-message--assistant', '.chat-error', '.chat-embed', '.hr-col-header', '.md-table-wrap']) {
        expect(css, selector).toContain(`${selector}{`);
      }
      // The tokens the chat reads.
      expect(css).toMatch(/:root\{[^}]*--color-brand-text:\s*#007c6a/);
    });

    it('every animation it names has its @keyframes in the same sheet', () => {
      const keyframes = new Set([...css.matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)/g)].map((m) => m[1]));
      const used = new Set<string>();
      for (const [, value] of css.matchAll(/[;{]\s*(?:-webkit-)?animation(?:-name)?\s*:\s*([^;}]+)/g)) {
        for (const part of value.replace(/\([^)]*\)/g, '').split(',')) {
          for (const word of part.trim().split(/\s+/)) if (/^-?[a-z_][\w-]*$/i.test(word) && !ANIMATION_WORDS.has(word)) used.add(word);
        }
      }
      expect(used.size).toBeGreaterThan(0);
      expect([...used].filter((name) => !keyframes.has(name))).toEqual([]);
    });

    it('every token it reads with no fallback is set in the same sheet, but for the known unset ones', () => {
      const set = new Set([...css.matchAll(/[;{]\s*(--[\w-]+)\s*:/g)].map((m) => m[1]));
      const bare = new Set([...css.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]));
      expect([...bare].filter((t) => !set.has(t)).sort()).toEqual(UNSET_TOKENS);
    });
  });
});
