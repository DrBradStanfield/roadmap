// @vitest-environment jsdom
/**
 * US-15 AC97: one storefront chat bundle serves both chat blocks. The store-wide bubble
 * (chat-embed.liquid) and the embedded panel (chatbot-embed.liquid) load the same file, so a
 * page with both runs it twice; each run mounts only the roots no run has mounted yet. Since
 * AC98 the blocks load it as a module, which a page runs once; the per-root claim stays.
 */
import { readCode } from '../../tests/source-code.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { waitFor } from '@testing-library/react';
import { HOST_ROOT } from './lib/host-page';

vi.mock('./lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('./lib/chat-sync', () => ({ postSync: vi.fn(), postInputSync: vi.fn(), subscribeSync: () => () => {}, generateInstanceId: () => 'test' }));
// Each live panel is a chat of its own (its history fetch, its sync channel), so count mounts, not nodes.
const live = vi.hoisted(() => ({ embeds: 0 }));
vi.mock('./components/ChatEmbed', async () => {
  const { useEffect } = await import('react');
  return { ChatEmbed: () => { useEffect(() => { live.embeds++; return () => { live.embeds--; }; }, []); return <div className="test-embed" />; } };
});
vi.mock('./components/ChatSection', () => ({ ChatSection: () => <div className="test-section" /> }));

const ROOTS = { bubble: `<div id="${HOST_ROOT.siteChat}" style="display:none"></div>`, embed: `<div id="${HOST_ROOT.chatbotEmbed}"></div>` };

/** One run of the bundle's entry: fresh module instances each time. A panel root loads the chat's chunk at once. */
async function runBundle() {
  vi.resetModules();
  await act(async () => { await import('./chat-loader'); });
  if (document.getElementById(HOST_ROOT.chatbotEmbed)) await waitFor(() => expect(count('.test-embed')).toBe(1), { timeout: 20_000 });
}

const count = (selector: string) => document.querySelectorAll(selector).length;

beforeEach(() => { live.embeds = 0; (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(() => { document.body.replaceChildren(); });

describe('US-15 AC97: one chat bundle for both chat blocks', () => {
  it('mounts the bubble on a page with only the bubble root', async () => {
    document.body.innerHTML = ROOTS.bubble;
    await runBundle();
    expect(count('button.chat-fab')).toBe(1);
    expect(count('.test-embed')).toBe(0);
  });

  it('mounts the embedded panel on a page with only the panel root', async () => {
    document.body.innerHTML = ROOTS.embed;
    await runBundle();
    expect(count('.test-embed')).toBe(1);
    expect(count('button.chat-fab')).toBe(0);
  });

  it('a page with both blocks runs the bundle twice and still has one bubble and one live panel', async () => {
    document.body.innerHTML = ROOTS.embed + ROOTS.bubble;
    await runBundle();
    await runBundle();
    expect(count('button.chat-fab')).toBe(1);
    expect(count('.test-embed')).toBe(1);
    expect(live.embeds).toBe(1);
  });

  it('both blocks load the one file the chat build emits', () => {
    // Read as text: importing a vite config here would load esbuild into jsdom.
    const config = readCode(resolve(__dirname, '../vite.config.site-chat.ts'));
    expect(config).toContain("input: resolve(__dirname, 'src/chat-loader.ts')");
    expect(config).toContain("entryFileNames: 'health-site-chat.js'");
    // AC98: the loader's retry asks for the chunk by name; the name is chat-bundle.ts's under chunkFileNames.
    expect(config).toContain("chunkFileNames: 'health-site-chat-[name].js'");
    expect(readCode(resolve(__dirname, 'chat-import.ts'))).toContain("const CHAT_CHUNK = 'health-site-chat-chat-bundle.js';");
    expect(config).toContain("base: './'");
    const blocks = resolve(__dirname, '../../extensions/health-tool-widget/blocks');
    for (const block of ['chat-embed.liquid', 'chatbot-embed.liquid']) {
      const liquid = readFileSync(resolve(blocks, block), 'utf8');
      const assets = [...liquid.matchAll(/'([\w.-]+\.(?:js|css))' \| asset_url/g)].map((m) => m[1]).sort();
      expect(assets, block).toEqual(['health-site-chat.css', 'health-site-chat.js']);
      expect(liquid, block).toContain(`<script type="module" src="{{ 'health-site-chat.js' | asset_url }}"></script>`); // AC98
    }
  });
});
