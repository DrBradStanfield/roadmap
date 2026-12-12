/**
 * US-64 AC46, AC46a and AC46b: only the two markdown renderers write raw HTML, script tags and document writes stay in
 * the files that have them today, and no production source builds code from a string. Both renderers
 * rely on the escaping `widget-src/src/lib/markdown.test.ts` pins ("the dangerouslySetInnerHTML
 * boundary"); a new user of any item below is a change to its list.
 * A comment or string naming a banned item counts: reword the comment, never weaken the pattern.
 * A source scan guards against accident, not intent: string building can get past it.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionFiles, ROOT } from './file-size-baseline.mjs';

// AC46a: its own list, not the file-size ratchet's. Every tracked source file under the shipped roots
// and the Shopify theme blocks, in any folder, test-helpers included. Only test files and snapshots are left out.
const SHIPPED = /^(app|widget-src\/src|widget-src\/standalone|packages\/health-core\/src|extensions\/health-tool-widget\/blocks)\//;
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 1 << 26 }).toString().split('\0');
const files = tracked.filter((f) => SHIPPED.test(f) && /\.(?:[cm]?[jt]sx?|html|liquid)$/.test(f) && !/\.(test|spec)\.|(^|\/)__snapshots__\//.test(f));
const prod = files.map((f) => ({ f, text: readFileSync(join(ROOT, f), 'utf8') }));
const using = (pattern: RegExp) => prod.filter(({ text }) => pattern.test(text)).map(({ f }) => f).sort();

const ALLOWED: Array<[string, RegExp, string[]]> = [
  ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/, ['widget-src/src/components/ChatMessageBubble.tsx', 'widget-src/src/components/DocumentLightbox.tsx']],
  ["createElement('script')", /createElement\(\s*['"`]script['"`]/i, ['widget-src/src/storage/drive-gis.ts']],
  ["createElementNS(ns, 'script')", /createElementNS\s*\([^,;]*,\s*['"`]script['"`]/i, []],
  ['document.write', /document\.write/, ['widget-src/src/components/PlanPdf.tsx']],
  ['.innerHTML = / .outerHTML =', /\.(?:inner|outer)HTML\s*(?:\+|\|\||\?\?|&&)?=(?!=)/, []],
  ['insertAdjacentHTML', /insertAdjacentHTML/, []],
  // Any case; the about:srcdoc URL names a document and sets no markup.
  ['srcdoc', /(?<!about:)\bsrcdoc\b/i, []],
  ['createContextualFragment', /createContextualFragment/, []],
  ['setHTMLUnsafe', /setHTMLUnsafe/, []],
  ['parseHTMLUnsafe', /parseHTMLUnsafe/, []],
  ['parseFromString(', /parseFromString\s*\(/, []],
  ['eval( or new Function(', /(?<![.\w])eval\s*\(|\bnew\s+Function\s*\(/, []],
];

describe('US-64 AC46, AC46a and AC46b: raw HTML, script tags and string-built code', () => {
  it('scans every file the file-size ratchet counts under the shipped roots', () => {
    const scanned = new Set(files);
    // A literal list, not SHIPPED, so dropping a root from SHIPPED fails here.
    const roots = ['app/', 'widget-src/src/', 'widget-src/standalone/', 'packages/health-core/src/'];
    expect(productionFiles().map(([f]) => String(f)).filter((f) => roots.some((r) => f.startsWith(r)) && !scanned.has(f))).toEqual([]);
  });

  it('scans every Shopify theme block', () => {
    const blocks = tracked.filter((f) => f.startsWith('extensions/health-tool-widget/blocks/') && f.endsWith('.liquid'));
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.filter((f) => !files.includes(f))).toEqual([]);
  });

  it('scans the standalone page', () => {
    expect(files).toContain('widget-src/standalone/index.html');
  });

  // Inline samples, so narrowing one of these rows fails here, not only once a real file uses the form.
  it.each([
    ['srcdoc', '<iframe SRCDOC="<p>x</p>"></iframe>'],
    ['srcdoc', "frame.setAttribute('SrcDoc', html);"],
    ['parseHTMLUnsafe', 'Document.parseHTMLUnsafe(html);'],
    ["createElementNS(ns, 'script')", "document.createElementNS('http://www.w3.org/2000/svg', 'script');"],
    ["createElementNS(ns, 'script')", 'document.createElementNS(\n  NS,\n  `SCRIPT`\n);'],
  ])('the %s row catches %s', (name, sample) => {
    const row = ALLOWED.find(([n]) => n === name);
    expect(row?.[1].test(sample)).toBe(true);
  });

  it('the srcdoc row does not count the about:srcdoc URL on its own', () => {
    const row = ALLOWED.find(([n]) => n === 'srcdoc');
    expect(row?.[1].test("if (location.href === 'about:srcdoc') return;")).toBe(false);
  });

  it.each(ALLOWED)('%s appears only in its listed files', (_name, pattern, list) => {
    expect(using(pattern)).toEqual(list);
  });
});
