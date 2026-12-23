// The fields.css @import is left as written.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const inlined = (sheet: string) => readFileSync(resolve(__dirname, '..', sheet), 'utf8')
  .replace(/@import '\.\/styles\/([^']+)';\n/g, (_, part: string) => readFileSync(resolve(__dirname, '../styles', part), 'utf8'));

export const STYLES_TEXT = inlined('styles.css');
export const CHAT_STYLES_TEXT = inlined('chat-styles.css');
