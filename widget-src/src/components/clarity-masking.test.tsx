// @vitest-environment jsdom
/**
 * Microsoft Clarity records page text by default, and the widget renders blood
 * results as page text. `data-clarity-mask="true"` masks the node and every
 * descendant and overrides the project-level masking mode
 * (learn.microsoft.com/clarity/setup-and-installation/clarity-masking).
 *
 * The widget root covers everything React renders in place. The surfaces that
 * portal to <body> escape that subtree, so each carries its own attribute.
 * Clicks and scrolls still record, so Clarity stays useful for UX.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, it, expect, vi } from 'vitest';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { render, fireEvent } from '@testing-library/react';

vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ getChatGate: () => null }));
vi.mock('./ChatKeyGate', () => ({ ChatKeyGate: () => null }));
vi.mock('./ChatMessageBubble', () => ({ ChatMessageBubble: () => null }));
vi.mock('./ChatThreadList', () => ({ ChatThreadList: () => null }));
vi.mock('./ChatHeaderTitle', () => ({ ChatHeaderTitle: () => null }));
vi.mock('../hooks/useChatState', () => ({
  MAX_CHARS: 2000,
  useChatState: () => ({
    state: {
      conversations: [], activeConversationId: null, messages: [], inputText: '',
      isLoading: false, replying: false, load: 'none', isLocalSender: false, error: null, isOffline: false,
      pending: { thinking: '', text: '', status: '', sources: [] }, approachById: {},
    },
    actions: {
      handleInputChange: vi.fn(), selectConversation: vi.fn(), startNewChat: vi.fn(),
      handleSend: vi.fn(), handleDelete: vi.fn(), loadConversationsIfNeeded: vi.fn(),
    },
    refs: { inputRef: { current: null }, messagesContainerRef: { current: null } },
  }),
}));

import { ChatSection } from './ChatSection';

const src = (relative: string) =>
  readCode(fileURLToPath(new URL(relative, import.meta.url)));

describe('Clarity masking — health values never reach a session recording', () => {
  it('masks the chat, which portals to <body> when floating', () => {
    const { container, getByText } = render(<ChatSection isLoggedIn />);
    const mask = () => container.querySelector('.chat-section')?.getAttribute('data-clarity-mask');
    expect(mask()).toBe('true');
    fireEvent.click(getByText('History'));
    expect(getByText('Back')).toBeTruthy();
    expect(mask()).toBe('true');
  });

  it('masks the widget root that the storefront theme mounts', () => {
    const liquid = src('../../../extensions/health-tool-widget/blocks/app-block.liquid');
    const rootTag = /<div\b[^>]*id="health-tool-root"[^>]*>/s.exec(liquid);
    expect(rootTag).not.toBeNull();
    expect(rootTag![0]).toContain('data-clarity-mask="true"');
  });

  it('US-74 AC5: masks the waist-to-height block\'s root, which the widget renders into', () => {
    const liquid = src('../../../extensions/health-tool-widget/blocks/waist-to-height.liquid');
    const rootTag = /<div\b[^>]*data-widget="waist-to-height"[^>]*>/s.exec(liquid);
    expect(rootTag).not.toBeNull();
    expect(rootTag![0]).toContain('data-clarity-mask="true"');
    expect(rootTag![0]).toContain('class="hr-widget"');
    // AC1: no hero, no doctor photo or name.
    expect(liquid).not.toMatch(/hr-hero|<img|Dr Brad|Stanfield/);
    // Review C9: the schema loads the bundle once per page; no script tag per block.
    const schema = JSON.parse(liquid.split('{% schema %}')[1].split('{% endschema %}')[0]);
    expect([schema.javascript, schema.stylesheet]).toEqual(['health-widgets.js', 'health-widgets.css']);
    expect(liquid).not.toMatch(/<script\s+src|asset_url|stylesheet_tag/);
    // B3 (Brad 2026-11-18): one inline script, read-only, sending nothing, which sets two constant classes.
    const inline = [...liquid.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(inline).toHaveLength(1);
    expect(inline[0]).not.toMatch(/fetch|XMLHttpRequest|sendBeacon|setItem|removeItem|innerHTML|cookie|\.src\b|import\(/);
    expect([...inline[0].matchAll(/classList\.add\('([^']+)'\)/g)].map((m) => m[1])).toEqual(['hr-widget--saved', 'hr-widget--weight']);
    // Brad 2026-11-18: an optional heading (escaped) and text beside the calculator (Shopify's richtext), outside the masked root.
    expect(schema.settings.map((s: { id: string; type: string }) => `${s.id}:${s.type}`)).toEqual(['heading:text', 'aside:richtext', 'next_url:url', 'next_label:text']);
    expect(liquid).toContain('{{ block.settings.heading | escape }}');
    expect(liquid.indexOf('hr-widget-aside')).toBeGreaterThan(liquid.indexOf('data-widget="waist-to-height"'));
  });

  it('US-74 B3, AC5: the block\'s inline script marks the card only when this device holds a saved height and an active waist or weight', () => {
    const liquid = src('../../../extensions/health-tool-widget/blocks/waist-to-height.liquid');
    const code = /<script>([\s\S]*?)<\/script>/.exec(liquid)![1];
    // Run in a bare VM context: the page's localStorage (one key) and the card before the script, nothing else.
    const run = (file: unknown) => {
      const added: string[] = [];
      const raw = file === undefined ? null : typeof file === 'string' ? file : JSON.stringify(file);
      runInNewContext(code, {
        JSON,
        localStorage: { getItem: (key: string) => (key === 'health_roadmap_file_v2' ? raw : null) },
        document: { currentScript: { previousElementSibling: { classList: { add: (c: string) => added.push(c) } } } },
      });
      return added;
    };
    const m = (metricType: string, status = 'active') => ({ metricType, status, value: 1 });
    expect(run({ profile: { heightCm: 178 }, measurements: [m('waist')] })).toEqual(['hr-widget--saved']);
    // The second class says only that a weight is saved, whatever its value.
    const both = ['hr-widget--saved', 'hr-widget--weight'];
    expect(run({ profile: { heightCm: 178 }, measurements: [m('weight')] })).toEqual(both);
    expect(run({ profile: { heightCm: 178 }, measurements: [m('waist'), m('weight')] })).toEqual(both);
    expect(run({ profile: { heightCm: 178 }, measurements: [{ ...m('weight'), value: 300 }, m('waist')] })).toEqual(both);
    expect(run({ profile: { heightCm: 178 }, measurements: [m('waist'), m('weight', 'entered-in-error')] })).toEqual(['hr-widget--saved']);
    expect(run({ profile: {}, measurements: [m('waist'), m('weight')] })).toEqual([]);
    expect(run({ profile: { heightCm: 178 } })).toEqual([]);
    expect(run({ profile: { heightCm: 178 }, measurements: [m('waist', 'entered-in-error'), m('ldl')] })).toEqual([]);
    expect(run({ profile: {}, measurements: [m('waist')] })).toEqual([]);
    expect(run(undefined)).toEqual([]);
    expect(run('{not json')).toEqual([]);
  });

  it('US-75 AC1, AC6, AC7: masks the blood pressure block\'s root; its one inline script reads the device record and adds a class only', () => {
    const liquid = src('../../../extensions/health-tool-widget/blocks/blood-pressure.liquid');
    const rootTag = /<div\b[^>]*data-widget="blood-pressure"[^>]*>/s.exec(liquid);
    expect(rootTag).not.toBeNull();
    expect(rootTag![0]).toContain('data-clarity-mask="true"');
    expect(rootTag![0]).toContain('class="hr-widget"');
    expect(liquid).not.toMatch(/hr-hero|<img|Dr Brad|Stanfield/);
    const schema = JSON.parse(liquid.split('{% schema %}')[1].split('{% endschema %}')[0]);
    expect([schema.name, schema.javascript, schema.stylesheet]).toEqual(['Blood pressure', 'health-widgets.js', 'health-widgets.css']);
    expect(schema.settings.map((s: { id: string; type: string }) => `${s.id}:${s.type}`)).toEqual(['heading:text', 'aside:richtext', 'next_url:url', 'next_label:text']);
    expect(liquid).toContain('{{ block.settings.heading | escape }}');
    // The inline script: one, after the card; it reads localStorage and adds one fixed class, nothing else.
    const scripts = liquid.match(/<script>[\s\S]*?<\/script>/g) ?? [];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).not.toMatch(/fetch|XMLHttpRequest|setItem|removeItem|innerHTML|cookie/);
    expect(scripts[0]).toContain("card.classList.add('hr-widget--saved')");
    expect(liquid.indexOf('<script>')).toBeGreaterThan(liquid.indexOf('data-widget="blood-pressure"'));
    // Run in a bare VM context, as the waist block's: a saved active systolic marks the card; nothing else does.
    const run = (file: unknown) => {
      const added: string[] = [];
      runInNewContext(/<script>([\s\S]*?)<\/script>/.exec(liquid)![1], {
        JSON,
        localStorage: { getItem: (key: string) => (key === 'health_roadmap_file_v2' ? (typeof file === 'string' ? file : file === undefined ? null : JSON.stringify(file)) : null) },
        document: { currentScript: { previousElementSibling: { classList: { add: (c: string) => added.push(c) } } } },
      });
      return added;
    };
    expect(run({ measurements: [{ metricType: 'systolic_bp', status: 'active' }] })).toEqual(['hr-widget--saved']);
    expect(run({ measurements: [{ metricType: 'systolic_bp', status: 'entered-in-error' }, { metricType: 'waist', status: 'active' }] })).toEqual([]);
    expect(run(undefined)).toEqual([]);
    expect(run('{not json')).toEqual([]);
  });

  it('masks the React widget root', () => {
    expect(src('./HealthTool.tsx')).toContain(
      '<div className="health-tool" ref={rootRef} data-clarity-mask="true">',
    );
  });

  it('masks the standalone chat embed, both its React root and its theme block', () => {
    // The embedded chatbot renders the same answers the widget chat does, and
    // it mounts outside the widget root, so it carries its own attribute.
    expect(src('./ChatEmbed.tsx')).toContain(
      '<div className="chat-embed-root no-print" data-clarity-mask="true"',
    );
    const liquid = src('../../../extensions/health-tool-widget/blocks/chatbot-embed.liquid');
    const rootTag = /<div\b[^>]*id="health-chatbot-embed-root"[^>]*>/s.exec(liquid);
    expect(rootTag).not.toBeNull();
    expect(rootTag![0]).toContain('data-clarity-mask="true"');
  });

  it('masks the upload review portal', () => {
    expect(/<div\s+className="upload-modal-backdrop"\s+data-clarity-mask="true"/
      .test(src('./UploadModal.tsx'))).toBe(true);
  });

  it('masks the chat banners: the profile proposal names a sex and height (US-16 AC2)', () => {
    // The rendered check is in HealthTool.chat-profile.test.tsx.
    expect(src('./ChatEdits.tsx')).toContain('<div className="chat-banners no-print" data-clarity-mask="true">');
  });
});

// Draw a panel with createPortal, or insert it with document.body.append: the test below reads those calls.
// Places that need no attribute of their own: how many, and the reason.
const LISTED: Record<string, [places: number, reason: string]> = {
  'src/components/MyHealth.tsx draws <SettingsSheet>': [1, "goes into the Account tab's own element, inside the masked root (HealthTool.tab-bar.test.tsx)"],
  'src/components/FloatingChat.tsx draws <button>': [1, 'one fixed label, no personal text, so a recording still shows which button was pressed'],
};

describe('US-09 AC8: every panel drawn into the page body', () => {
  const ROOT = `${join(__dirname, '../..')}/`;
  const files = ['src', 'standalone'].flatMap((dir) => readdirSync(ROOT + dir, { recursive: true }).map((file) => `${dir}/${file}`))
    .filter((file) => /\.tsx?$/.test(file) && !/\.test|\.d\.ts|\/testing\//.test(file))
    .map((file) => ({ file, tree: ts.createSourceFile(file, readFileSync(ROOT + file, 'utf8'), ts.ScriptTarget.Latest, true) }));
  const all = (node: ts.Node): ts.Node[] => [node, ...node.getChildren().flatMap(all)];
  const bare = (node: ts.Node): ts.Node => (ts.isParenthesizedExpression(node) ? bare(node.expression) : node);
  const tagOf = (node: ts.Node) => (ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined);

  // The element has the mask, or it is a component and each thing it returns has it. A component can drop an attribute put on its own tag.
  function masked(node: ts.Node): boolean {
    const tag = tagOf(bare(node));
    if (!tag) return false;
    if (/^[a-z]/.test(tag.tagName.getText())) return tag.attributes.properties.some((attribute) => attribute.getText() === 'data-clarity-mask="true"');
    const component = files.flatMap(({ tree }) => tree.statements).filter(ts.isFunctionDeclaration).find(({ name }) => name?.text === tag.tagName.getText());
    const inside = (at: ts.Node): ts.Node[] => (ts.isFunctionLike(at) ? [] : [at, ...at.getChildren().flatMap(inside)]);
    const drawn = (component?.body ? inside(component.body) : []).filter(ts.isReturnStatement).map(({ expression }) => expression)
      .filter((value) => value && value.kind !== ts.SyntaxKind.NullKeyword);
    return drawn.length > 0 && drawn.every((value) => masked(value!));
  }

  // The nearest declaration of this name, so a shadowed name is another element.
  const scope = (at: ts.Node) => ts.findAncestor(at.parent, (up) => ts.isBlock(up) || ts.isCaseBlock(up) || ts.isIterationStatement(up, false) || ts.isFunctionLike(up) || ts.isSourceFile(up))!;
  const declared = (name: ts.Identifier) => all(name.getSourceFile())
    .filter((at) => (ts.isVariableDeclaration(at) || ts.isBindingElement(at) || ts.isParameter(at)) && at.name.getText() === name.text && scope(at).pos <= name.pos && name.end <= scope(at).end)
    .sort((a, b) => scope(b).pos - scope(a).pos)[0];
  // The function that declares the element calls setAttribute on it.
  const marked = (name: ts.Identifier) => all(name.getSourceFile()).some((at) => ts.isCallExpression(at) && at.getText() === `${name.text}.setAttribute('data-clarity-mask', 'true')`
    && declared(name) === declared((at.expression as ts.PropertyAccessExpression).expression as ts.Identifier)
    && ts.findAncestor(at, ts.isFunctionLike) === ts.findAncestor(declared(name), ts.isFunctionLike));

  const PAGE = /^(\w+\.)?document\.(body|documentElement)!?$/;
  const INTO = /^(append|appendChild|prepend|insertBefore|replaceChildren)$/;
  const BESIDE = /^(before|after|insertAdjacent\w+)$/;

  /** What this node draws outside the root with no mask, if anything. */
  function unmasked(node: ts.Node): string | undefined {
    if (ts.isIdentifier(node) && node.text === 'createPortal') {
      const callee = ts.isPropertyAccessExpression(node.parent) ? node.parent : node;
      if (ts.isImportSpecifier(node.parent) && !node.parent.propertyName) return undefined;
      const call = callee.parent;
      if (!ts.isCallExpression(call) || call.expression !== callee) return 'createPortal under another name';
      const panel = bare(call.arguments[0]!);
      const tag = tagOf(panel);
      return masked(panel) ? undefined : tag ? `<${tag.tagName.getText()}>` : panel.getText();
    }
    if (ts.isVariableDeclaration(node) && node.initializer && PAGE.test(node.initializer.getText())) return `into ${node.name.getText()}`;
    if (ts.isCallExpression(node) && !/(createPortal|getComputedStyle|\.observe)$/.test(node.expression.getText()) && node.arguments.some((value) => PAGE.test(value.getText()))) return `into ${node.expression.getText()}`;
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
    const { expression: target, name: { text: method } } = node.expression;
    if (!BESIDE.test(method) && !(INTO.test(method) && PAGE.test(target.getText()))) return undefined;
    const drawn = method.startsWith('insertAdjacent') ? node.arguments.slice(1) : method === 'insertBefore' ? node.arguments.slice(0, 1) : node.arguments;
    return drawn.find((part) => !ts.isIdentifier(part) || !marked(part))?.getText();
  }

  it('carries the mask', () => {
    const found = files.flatMap(({ file, tree }) => all(tree).flatMap((node) => {
      const what = unmasked(node);
      const repair = ts.isIdentifier(node) ? 'Write data-clarity-mask="true" on the outermost element drawn. If the call draws a component, declare it with function and write it on each element that it returns.'
        : what?.startsWith('into ') ? 'Insert the element with document.body.append itself, so this test can follow it.'
          : "Give the element a name, and on that name call setAttribute('data-clarity-mask', 'true') in the function that creates it.";
      return what === undefined ? [] : [{ repair, key: `${file} draws ${what}`, line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1 }];
    }));
    const places = (key: string) => found.filter((place) => place.key === key).length;
    const listed = (key: string) => LISTED[key]?.[0] ?? 0;
    expect(found.filter(({ key }) => places(key) > listed(key)).map(({ key, line, repair }) => `widget-src/${key} outside the root, line ${line}. LISTED counts ${listed(key)} of ${places(key)} here.
  ${repair}
  If it draws inside the masked root, or draws no text, count it in LISTED with that reason.`)).toEqual([]);
    expect(Object.keys(LISTED).filter((key) => places(key) < listed(key)), 'LISTED counts more places than there are. Lower the number, or take the line out.').toEqual([]);
  });
});
