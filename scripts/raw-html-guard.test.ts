/**
 * US-64 AC46: only the two markdown renderers write raw HTML, and no production source builds code
 * from a string. Both renderers rely on the escaping `widget-src/src/lib/markdown.test.ts` pins
 * ("the dangerouslySetInnerHTML boundary"); a third user of raw HTML is a change to this list.
 * A source scan guards against accident, not intent: string building can get past it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionFiles, ROOT } from './file-size-baseline.mjs';

const RAW_HTML_RENDERERS = ['widget-src/src/components/ChatMessageBubble.tsx', 'widget-src/src/components/DocumentLightbox.tsx'];
const prod = productionFiles()
  .map(([f]: [string, number]) => f)
  .filter((f: string) => /^(app|widget-src\/src|widget-src\/standalone|packages\/health-core\/src)\//.test(f))
  .map((f: string) => ({ f, text: readFileSync(join(ROOT, f), 'utf8') }));
const using = (pattern: RegExp) => prod.filter(({ text }) => pattern.test(text)).map(({ f }) => f).sort();

describe('US-64 AC46: raw HTML and string-built code', () => {
  it('dangerouslySetInnerHTML appears only in the two markdown renderers', () => {
    expect(using(/dangerouslySetInnerHTML/)).toEqual(RAW_HTML_RENDERERS);
  });

  it('no production file calls eval( or new Function(', () => {
    expect(using(/(?<![.\w])eval\s*\(|\bnew\s+Function\s*\(/)).toEqual([]);
  });
});
