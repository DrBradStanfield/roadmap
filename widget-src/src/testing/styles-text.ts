/**
 * styles.css as one text for the tests that read it: its ./styles/ parts inlined in the order it
 * imports them, so the text is the stylesheet's whole source in cascade order. The fields.css
 * @import is left as written (tests that want it inlined use css-cascade.ts withImports).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const STYLES_TEXT = readFileSync(resolve(__dirname, '../styles.css'), 'utf8')
  .replace(/@import '\.\/styles\/([^']+)';\n/g, (_, part: string) => readFileSync(resolve(__dirname, '../styles', part), 'utf8'));
