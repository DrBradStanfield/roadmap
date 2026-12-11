/**
 * Three promises README.md makes about the builds, each held by a test here (US-15 chat, README privacy section):
 * - "chat runs on the user's own key" (Pages): the build swaps chat-api.ts for byok-chat.ts; byok-chat sends
 *   nothing without the user's key, and with it sends only to Anthropic, under that key.
 * - "index.html carries one module script and loads no third-party script at load time" (Pages).
 * - "Neither bundle sets `VITE_LOCAL_FIRST`" (the chat bubble and the chatbot embed, one bundle since US-15 AC97).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveConfig, type Plugin } from 'vite';
import standaloneFactory from './vite.config.standalone';
import { sendMessage } from './src/lib/byok-chat';

afterEach(() => { vi.unstubAllGlobals(); });

/** This device's storage, holding `saved`, and a fetch that answers every call with `reply`. */
function stubDevice(saved: Map<string, string>, reply: object) {
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(reply));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('Pages: chat runs on the user\'s own key', () => {
  it('the Pages build resolves an import of chat-api.ts to byok-chat.ts', async () => {
    const config = standaloneFactory({ command: 'build', mode: 'production' });
    const swap = (config.plugins as Plugin[]).find((p) => p?.name === 'redirect-ai-to-byok')!;
    const chatApi = resolve(__dirname, 'src/lib/chat-api.ts');
    const ctx = { resolve: async () => ({ id: chatApi }) };
    const hook = swap.resolveId as (this: unknown, source: string, importer: string, options: object) => Promise<string | null>;
    expect(await hook.call(ctx, '../lib/chat-api', resolve(__dirname, 'src/hooks/useChatState.ts'), {})).toBe(resolve(__dirname, 'src/lib/byok-chat.ts'));
  });

  it('with no key saved, a message is refused and nothing is fetched', async () => {
    const fetch = stubDevice(new Map(), {}); // empty: no key pasted
    const sent = await sendMessage('What does my LDL mean?');
    expect(sent).toEqual({ result: null, error: { error: 'Connect your Anthropic API key to use chat.' } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('with a key saved, every request goes to Anthropic under that key', async () => {
    const key = 'synthetic-user-key'; // read back as saved; only the key form checks its shape
    const fetch = stubDevice(new Map([['hr_anthropic_key', key]]), { content: [{ type: 'text', text: 'Hi.' }], stop_reason: 'end_turn' });
    await sendMessage('What does my LDL mean?');
    expect(fetch).toHaveBeenCalled();
    for (const [url, init] of fetch.mock.calls) {
      expect(url).toBe('https://api.anthropic.com/v1/messages');
      expect((init?.headers as Record<string, string>)['x-api-key']).toBe(key);
    }
  });
});

/** A tag's attributes as { name: value }, in any order; a bare attribute (`async`) has the value ''. */
const attrs = (tag: string) => Object.fromEntries([...tag.matchAll(/\s([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)].map((m) => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '']));
/** Script code with its // and /* comments blanked; string literals are kept whole, so a '//host' inside one stays. */
const stripComments = (js: string) => js.replace(/(['"`])(?:\\[\s\S]|(?!\1)[^\\])*\1|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '/' ? ' ' : m));

describe('Pages: index.html loads no third-party script', () => {
  const html = readFileSync(resolve(__dirname, 'standalone/index.html'), 'utf8');
  const tags = (html.match(/<script\b[^>]*>/gi) ?? []).map(attrs);

  it('the only script with a src is the one module script, from the page\'s own folder', () => {
    expect(tags.filter((a) => 'src' in a)).toEqual([{ type: 'module', src: './app.tsx' }]);
  });

  it('nothing is preloaded, and no src in the page names another origin', () => {
    expect(html).not.toMatch(/<link\b[^>]*rel\s*=\s*["']?(?:modulepreload|preload|prefetch)\b/i);
    const markup = html.replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1'); // script code is checked in the next test
    const srcs = (markup.match(/<[a-z][^>]*>/gi) ?? []).map(attrs).filter((a) => 'src' in a).map((a) => a.src);
    expect(srcs.length).toBeGreaterThan(0); // app.tsx and the hero image
    for (const src of srcs) expect(src).not.toMatch(/^\s*(?:https?:)?\/\//i);
  });

  it('no inline script imports, adds a script, or names another host', () => {
    const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !('src' in attrs(m[1]))).map((m) => stripComments(m[2]));
    expect(inline.length).toBeGreaterThan(0); // the US-65 AC8 load-failure panel
    for (const body of inline) expect(body).not.toMatch(/\bimport\s*\(|createElement\s*\(\s*['"`]script|\/\/\s*[a-z0-9]/i);
  });
});

describe('the chat bubble and chatbot embed bundle never sets VITE_LOCAL_FIRST', () => {
  it('vite.config.site-chat.ts, as Vite resolves it for a build, has no VITE_LOCAL_FIRST in define or env', async () => {
    const c = await resolveConfig({ configFile: resolve(__dirname, 'vite.config.site-chat.ts'), root: __dirname, logLevel: 'silent' }, 'build', 'production');
    expect(c.define ?? {}).not.toHaveProperty(['import.meta.env.VITE_LOCAL_FIRST']);
    expect(c.env).not.toHaveProperty(['VITE_LOCAL_FIRST']);
  });
});
