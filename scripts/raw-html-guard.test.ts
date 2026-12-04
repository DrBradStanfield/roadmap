/**
 * US-64 AC46: only the two markdown renderers write raw HTML, script tags and document writes stay in
 * the files that have them today, and no production source builds code from a string. Both renderers
 * rely on the escaping `widget-src/src/lib/markdown.test.ts` pins ("the dangerouslySetInnerHTML
 * boundary"); a new user of any item below is a change to its list.
 * A comment or string naming a banned item counts: reword the comment, never weaken the pattern.
 * A source scan guards against accident, not intent: string building can get past it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionFiles, ROOT } from './file-size-baseline.mjs';

// test-helpers files load only under vitest and never ship, so they are not scanned.
const prod = productionFiles()
  .map(([f]: [string, number]) => f)
  .filter((f: string) => /^(app|widget-src\/src|widget-src\/standalone|packages\/health-core\/src)\//.test(f) && !f.includes('.test-helpers.'))
  .map((f: string) => ({ f, text: readFileSync(join(ROOT, f), 'utf8') }));
const using = (pattern: RegExp) => prod.filter(({ text }) => pattern.test(text)).map(({ f }) => f).sort();

const ALLOWED: Array<[string, RegExp, string[]]> = [
  ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/, ['widget-src/src/components/ChatMessageBubble.tsx', 'widget-src/src/components/DocumentLightbox.tsx']],
  ["createElement('script')", /createElement\(\s*['"`]script['"`]/i, ['widget-src/src/lib/upload-bundle.ts', 'widget-src/src/storage/drive-gis.ts']],
  ['document.write', /document\.write/, ['widget-src/src/components/PlanPdf.tsx']],
  ['.innerHTML = / .outerHTML =', /\.(?:inner|outer)HTML\s*\+?=(?!=)/, []],
  ['insertAdjacentHTML', /insertAdjacentHTML/, []],
  ['eval( or new Function(', /(?<![.\w])eval\s*\(|\bnew\s+Function\s*\(/, []],
];

describe('US-64 AC46: raw HTML, script tags and string-built code', () => {
  it.each(ALLOWED)('%s appears only in its listed files', (_name, pattern, files) => {
    expect(using(pattern)).toEqual(files);
  });
});
