/**
 * US-15 AC98: the chat bundle's entry and its lazy chunk, as the build emits them. A browser keeps a
 * module's failed fetch failed for that URL, so the entry must ask for the chunk again under
 * `?retry=<n>`, and the chunk must import the entry only by its plain relative name (the URL the page
 * already loaded), so a retried chunk shares the one entry. Builds the chat bundle in memory.
 */
import { describe, expect, it } from 'vitest';
import { build, type Rollup } from 'vite';
import siteChat from './vite.config.site-chat';

// The build cannot depend on the time zone, so CI runs it on the UTC leg only (ci.yml ZONE_FREE_TESTS, TA-W13).
describe.skipIf(process.env.ZONE_FREE_TESTS === 'skip')('the chat bundle\'s entry and chunk (US-15 AC98)', () => {
  it('the entry imports nothing statically and the chunk dynamically, by its fixed name and under ?retry=n; the chunk imports only the entry, by name', async () => {
    const result = await build({ ...siteChat, configFile: false, logLevel: 'silent', build: { ...siteChat.build, write: false, sourcemap: false } });
    const chunks = (Array.isArray(result) ? result : [result as Rollup.RollupOutput])
      .flatMap((r) => r.output)
      .filter((o): o is Rollup.OutputChunk => o.type === 'chunk');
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
  }, 120_000);
});
