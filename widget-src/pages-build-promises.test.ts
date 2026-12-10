/**
 * Three promises README.md makes about the builds, each held by a test here (US-15 chat, README privacy section):
 * - "chat runs on the user's own key" (Pages): the build swaps chat-api.ts for byok-chat.ts, and byok-chat
 *   sends nothing anywhere without the user's key, so there is no server key to fall back on.
 * - "index.html carries one module script and loads no third-party script at load time" (Pages).
 * - "Neither bundle sets `VITE_LOCAL_FIRST`" (the chat bubble and the chatbot embed, one bundle since US-15 AC97).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Plugin } from 'vite';
import standaloneFactory from './vite.config.standalone';
import siteChat from './vite.config.site-chat';
import { sendMessage } from './src/lib/byok-chat';

afterEach(() => { vi.unstubAllGlobals(); });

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
    const saved = new Map<string, string>(); // this device's storage, empty: no key pasted
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v), removeItem: (k: string) => saved.delete(k) });
    const fetch = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', fetch);
    const sent = await sendMessage('What does my LDL mean?');
    expect(sent).toEqual({ result: null, error: { error: 'Connect your Anthropic API key to use chat.' } });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Pages: index.html loads no third-party script', () => {
  const html = readFileSync(resolve(__dirname, 'standalone/index.html'), 'utf8');
  const tags = html.match(/<script\b[^>]*>/gi) ?? [];

  it('the only script with a src is the one module script, from the page\'s own folder', () => {
    expect(tags.filter((t) => /\bsrc\s*=/i.test(t))).toEqual(['<script type="module" src="./app.tsx">']);
  });

  it('nothing is preloaded, and no src in the page names another origin', () => {
    expect(html).not.toMatch(/<link\b[^>]*rel\s*=\s*["']?(?:modulepreload|preload|prefetch)\b/i);
    expect(html).not.toMatch(/\bsrc\s*=\s*["']?(?:https?:)?\/\//i);
  });
});

describe('the chat bubble and chatbot embed bundle never sets VITE_LOCAL_FIRST', () => {
  it('vite.config.site-chat.ts defines no import.meta.env.VITE_LOCAL_FIRST', () => {
    expect(siteChat.define).not.toHaveProperty(['import.meta.env.VITE_LOCAL_FIRST']);
  });
});
