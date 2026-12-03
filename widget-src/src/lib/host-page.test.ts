// @vitest-environment jsdom
// US-15 AC93: the host-page contract is named once, in host-page.ts. Liquid
// cannot import it, so this test reads the blocks and checks that each root
// carries the attributes its bundle reads, with the same defaults.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HOST_ATTR, HOST_ROOT, DEFAULT_ASSISTANT_NAME, DEFAULT_FAB_LABEL, WIDGET_BLOCK_SELECTOR,
  resolveAssistantName, resolveChatSurface, resolveFabLabel, resolveLoggedIn, resolveUploadUrl,
  resolveNextLabel, resolveNextUrl, resolveWidgetTopic,
} from './host-page';
import { widgetFor } from '../widgets/router';

const blocks = resolve(__dirname, '../../../extensions/health-tool-widget/blocks');

/** The opening tag of the root element, found by its id or class attribute (`marker`), in a block's Liquid. */
function rootTag(file: string, marker: string): string {
  const liquid = readFileSync(resolve(blocks, file), 'utf8');
  const tag = new RegExp(`<div\\b[^>]*${marker}[\\s\\S]*?\\n?>`).exec(liquid)?.[0];
  if (!tag) throw new Error(`${file} has no ${marker}`);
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

const byId = (id: string) => `id="${id}"`;
/** The single-topic blocks' root, by the class WIDGET_BLOCK_SELECTOR names. */
const WIDGET_MARKER = 'class="hr-widget"';
const WIDGET_READS = [HOST_ATTR.widget, HOST_ATTR.nextUrl, HOST_ATTR.nextLabel];
const WIDGET_BLOCKS = [
  { file: 'waist-to-height.liquid', topic: 'waist-to-height' },
  { file: 'blood-pressure.liquid', topic: 'blood-pressure' },
];

const ID_ROOTS = [
  { file: 'app-block.liquid', id: HOST_ROOT.tool, reads: [HOST_ATTR.loggedIn, HOST_ATTR.uploadUrl, HOST_ATTR.assistantName, HOST_ATTR.skipEmailGate, HOST_ATTR.country] },
  { file: 'chat-embed.liquid', id: HOST_ROOT.siteChat, reads: [HOST_ATTR.loggedIn, HOST_ATTR.assistantName, HOST_ATTR.surface, HOST_ATTR.fabLabel, HOST_ATTR.productTitle] },
  { file: 'chatbot-embed.liquid', id: HOST_ROOT.chatbotEmbed, reads: [HOST_ATTR.loggedIn, HOST_ATTR.assistantName] },
];
const ROOTS = [
  ...ID_ROOTS.map(({ file, id, reads }) => ({ file, marker: byId(id), reads })),
  ...WIDGET_BLOCKS.map(({ file }) => ({ file, marker: WIDGET_MARKER, reads: WIDGET_READS })),
];

describe('US-15 AC93: the Liquid blocks match the host-page contract', () => {
  it.each(ROOTS)('$file writes exactly the attributes its bundle reads', ({ file, marker, reads }) => {
    const written = attrsOf(rootTag(file, marker)).filter((a) => !NOT_READ.includes(a));
    expect(written).toEqual([...reads].sort());
  });

  it.each(ID_ROOTS)("$file falls back to the contract's assistant name, byte for byte", ({ file, id }) => {
    expect(liquidDefault(rootTag(file, byId(id)), HOST_ATTR.assistantName)).toBe(DEFAULT_ASSISTANT_NAME);
  });

  it.each(WIDGET_BLOCKS)("$file's root is found by the bundle's selector and routes to its widget", ({ file, topic }) => {
    const host = document.createElement('div');
    host.innerHTML = `${rootTag(file, WIDGET_MARKER)}</div>`;
    const el = host.querySelector<HTMLElement>(WIDGET_BLOCK_SELECTOR);
    expect(el).not.toBeNull();
    expect(resolveWidgetTopic(el)).toBe(topic);
    expect(widgetFor(resolveWidgetTopic(el))).not.toBeNull();
  });

  it("the site chat block's defaults match the reader's", () => {
    const tag = rootTag('chat-embed.liquid', byId(HOST_ROOT.siteChat));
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

  it("a single-topic block's topic and next link as written, or none", () => {
    const block = el({ [HOST_ATTR.widget]: 'blood-pressure', [HOST_ATTR.nextUrl]: '/pages/next', [HOST_ATTR.nextLabel]: '' });
    expect([resolveWidgetTopic(block), resolveNextUrl(block), resolveNextLabel(block)]).toEqual(['blood-pressure', '/pages/next', '']);
    expect([resolveWidgetTopic(el({})), resolveNextUrl(el({})), resolveNextLabel(null)]).toEqual([undefined, undefined, undefined]);
  });

  it('each dataset key reads the attribute it names', () => {
    for (const [key, attr] of Object.entries(HOST_ATTR)) {
      expect(el({ [attr]: 'x' }).dataset[key], attr).toBe('x');
    }
    expect(resolveAssistantName(el({ [HOST_ATTR.assistantName]: ' MicroVitamin ' }))).toBe('MicroVitamin');
  });
});
