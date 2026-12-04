/**
 * styles.css as one text for the tests that read it: its ./styles/ parts inlined in the order it
 * imports them, so the text is the stylesheet's whole source in cascade order. The fields.css
 * @import is left as written (tests that want it inlined use css-cascade.ts withImports).
 * CHAT_STYLES_TEXT is the chat bundle's own sheet, chat-styles.css, read the same way (US-15 AC99).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const inlined = (sheet: string) => readFileSync(resolve(__dirname, '..', sheet), 'utf8')
  .replace(/@import '\.\/styles\/([^']+)';\n/g, (_, part: string) => readFileSync(resolve(__dirname, '../styles', part), 'utf8'));

export const STYLES_TEXT = inlined('styles.css');
export const CHAT_STYLES_TEXT = inlined('chat-styles.css');
