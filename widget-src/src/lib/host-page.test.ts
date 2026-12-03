// @vitest-environment jsdom
// US-15 AC93: the host-page contract is named once, in host-page.ts. Liquid
// cannot import it, so this test reads the three blocks and checks that each
// root carries the attributes its bundle reads, with the same defaults.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HOST_ATTR, HOST_ROOT, DEFAULT_ASSISTANT_NAME, DEFAULT_FAB_LABEL,
  resolveAssistantName, resolveChatSurface, resolveFabLabel, resolveLoggedIn, resolveUploadUrl,
} from './host-page';

const blocks = resolve(__dirname, '../../../extensions/health-tool-widget/blocks');

/** The opening tag of the element with this id, in a block's Liquid. */
function rootTag(file: string, id: string): string {
  const liquid = readFileSync(resolve(blocks, file), 'utf8');
  const tag = new RegExp(`<div\\b[^>]*id="${id}"[\\s\\S]*?\\n?>`).exec(liquid)?.[0];
  if (!tag) throw new Error(`${file} has no #${id}`);
  // Liquid comments may hold ">" and attribute-like words; drop them.
  return tag.replace(/\{%-?\s*comment\s*-?%\}[\s\S]*?\{%-?\s*endcomment\s*-?%\}/g, '');
}

/** The data-* attribute names a tag writes. */
const attrsOf = (tag: string) => [...tag.matchAll(/\b(data-[a-z-]+)=/g)].map((m) => m[1]).sort();

/** The `default: '...'` a tag gives one attribute. */
function liquidDefault(tag: string, attr: string): string | undefined {
  return new RegExp(`${attr}="[^"]*\\|\\s*default:\\s*'([^']*)'`).exec(tag)?.[1];
}

// Attributes the Liquid writes that no bundle reads through this contract.
const NOT_READ = ['data-clarity-mask', 'data-login-url'];

const ROOTS = [
  { file: 'app-block.liquid', id: HOST_ROOT.tool, reads: [HOST_ATTR.loggedIn, HOST_ATTR.uploadUrl, HOST_ATTR.assistantName, HOST_ATTR.skipEmailGate, HOST_ATTR.country] },
  { file: 'chat-embed.liquid', id: HOST_ROOT.siteChat, reads: [HOST_ATTR.loggedIn, HOST_ATTR.assistantName, HOST_ATTR.surface, HOST_ATTR.fabLabel, HOST_ATTR.productTitle] },
  { file: 'chatbot-embed.liquid', id: HOST_ROOT.chatbotEmbed, reads: [HOST_ATTR.loggedIn, HOST_ATTR.assistantName] },
];

describe('US-15 AC93: the Liquid blocks match the host-page contract', () => {
  it.each(ROOTS)('$file writes exactly the attributes its bundle reads', ({ file, id, reads }) => {
    const written = attrsOf(rootTag(file, id)).filter((a) => !NOT_READ.includes(a));
    expect(written).toEqual([...reads].sort());
  });

  it.each(ROOTS)("$file falls back to the contract's assistant name, byte for byte", ({ file, id }) => {
    expect(liquidDefault(rootTag(file, id), HOST_ATTR.assistantName)).toBe(DEFAULT_ASSISTANT_NAME);
  });

  it("the site chat block's defaults match the reader's", () => {
    const tag = rootTag('chat-embed.liquid', HOST_ROOT.siteChat);
    expect(liquidDefault(tag, HOST_ATTR.fabLabel)).toBe(DEFAULT_FAB_LABEL);
    expect(liquidDefault(tag, HOST_ATTR.surface)).toBe(resolveChatSurface(null));
  });

  it('each block points at host-page.ts as the one source', () => {
    for (const { file } of ROOTS) {
      expect(readFileSync(resolve(blocks, file), 'utf8')).toContain('widget-src/src/lib/host-page.ts');
    }
  });

  it('the assistant name is still Brad AI', () => {
    expect(DEFAULT_ASSISTANT_NAME).toBe('Brad AI');
  });
});

describe('US-15 AC93: the reader parses each attribute as before', () => {
  const el = (attrs: Record<string, string>) => {
    const div = document.createElement('div');
    for (const [k, v] of Object.entries(attrs)) div.setAttribute(k, v);
    return div;
  };

  it('logged in only for the literal "true"', () => {
    expect(resolveLoggedIn(el({ [HOST_ATTR.loggedIn]: 'true' }))).toBe(true);
    for (const v of ['false', 'TRUE', '']) expect(resolveLoggedIn(el({ [HOST_ATTR.loggedIn]: v }))).toBe(false);
    expect(resolveLoggedIn(el({}))).toBe(false);
  });

  it('the upload URL as written, or none', () => {
    expect(resolveUploadUrl(el({ [HOST_ATTR.uploadUrl]: '/cdn/health-upload.js' }))).toBe('/cdn/health-upload.js');
    expect(resolveUploadUrl(el({}))).toBeUndefined();
    expect(resolveUploadUrl(null)).toBeUndefined();
  });

  it('the bubble label: product question, then block setting, then default', () => {
    expect(resolveFabLabel(el({ [HOST_ATTR.productTitle]: 'MicroVitamin', [HOST_ATTR.fabLabel]: 'Ask' }))).toBe('Questions about MicroVitamin?');
    expect(resolveFabLabel(el({ [HOST_ATTR.fabLabel]: 'Ask' }))).toBe('Ask');
    expect(resolveFabLabel(el({ [HOST_ATTR.fabLabel]: '' }))).toBe(DEFAULT_FAB_LABEL);
    expect(resolveFabLabel(el({}))).toBe('Need help? Ask here');
  });

  it('each dataset key reads the attribute it names', () => {
    for (const [key, attr] of Object.entries(HOST_ATTR)) {
      expect(el({ [attr]: 'x' }).dataset[key], attr).toBe('x');
    }
    expect(resolveAssistantName(el({ [HOST_ATTR.assistantName]: ' MicroVitamin ' }))).toBe('MicroVitamin');
  });
});
