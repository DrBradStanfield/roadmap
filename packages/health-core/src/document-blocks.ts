/** Inline markdown and HTML are unescaped. Callers must format and escape them. */

export type DocumentBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullets'; items: string[] }
  /** `marker` is kept as written (e.g. "1.", "2)"). */
  | { kind: 'numbered'; items: { marker: string; text: string }[] }
  /** First row is the header. */
  | { kind: 'table'; rows: string[][] };

export interface BlockRules {
  /** With 'any', "\r\n" leaves a blank line. With 'lf', a trailing "\r" stops a heading. */
  lineBreaks: 'any' | 'lf';
  /** Trimming spaces and tabs lets indented bullets count and leaves bare markers as text. */
  trimLines: boolean;
  /** Join consecutive plain lines with "\n". */
  joinParagraphs: boolean;
  /** On iPhone a lone "|" is text and "||" is a separator. Both are one-cell rows on the web.
   *  Separators allow any whitespace on the web, only ordinary spaces on iPhone. */
  tableEdges: 'iphone' | 'web';
}

export const IPHONE_BLOCK_RULES: BlockRules = { lineBreaks: 'any', trimLines: true, joinParagraphs: true, tableEdges: 'iphone' };
export const WEB_BLOCK_RULES: BlockRules = { lineBreaks: 'lf', trimLines: false, joinParagraphs: false, tableEdges: 'web' };

// Matches Swift CharacterSet.newlines.
const ANY_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/;
// Matches Swift CharacterSet.whitespaces.
const isSpace = (char: string) => char === '\t' || /\p{Zs}/u.test(char);
function trimSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isSpace(text[start])) start++;
  while (end > start && isSpace(text[end - 1])) end--;
  return text.slice(start, end);
}

const LINE_END = /[\n\r\u2028\u2029]/;
function textAfter(line: string, length: number): string | null {
  let end = length;
  while (end < line.length && /\s/.test(line[end])) end++;
  if (end === line.length) end -= 1;
  if (end <= length) return null;
  const text = line.slice(end);
  return LINE_END.test(text) ? null : text;
}

function headingOf(line: string): { level: number; text: string } | null {
  const level = /^#*/.exec(line)![0].length;
  const text = level >= 1 && level <= 6 ? textAfter(line, level) : null;
  return text === null ? null : { level, text };
}

function numberedOf(line: string): { marker: string; text: string } | null {
  const marker = /^\d+[.)]/.exec(line)?.[0];
  const text = marker ? textAfter(line, marker.length) : null;
  return marker && text !== null ? { marker, text } : null;
}

function tableRow(raw: string, edges: BlockRules['tableEdges']): string[] | 'separator' | null {
  const trim = edges === 'web' ? (text: string) => text.trim() : trimSpaces;
  const line = trim(raw);
  if (!line.startsWith('|') || !line.endsWith('|') || (edges === 'iphone' && line.length < 2)) return null;
  if (edges === 'web' ? /^\|[\s\-:|]+\|$/.test(line) : /^[|\-: ]+$/.test(line)) return 'separator';
  return line.slice(1, -1).split('|').map(trim);
}

export function documentBlocks(markdown: string, title: string | null, rules: BlockRules): DocumentBlock[] {
  const blocks: DocumentBlock[] = [];
  let paragraph: string[] = [];
  let open: DocumentBlock | null = null;
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ kind: 'paragraph', text: paragraph.join('\n') });
    paragraph = [];
  };
  const start = (block: DocumentBlock) => {
    flush();
    blocks.push(block);
    return block;
  };
  for (const raw of markdown.split(rules.lineBreaks === 'any' ? ANY_BREAK : '\n')) {
    const cells = tableRow(raw, rules.tableEdges);
    if (cells === 'separator') {
      flush();
      continue;
    }
    if (cells) {
      if (open?.kind === 'table') open.rows.push(cells);
      else open = start({ kind: 'table', rows: [cells] });
      continue;
    }
    const line = rules.trimLines ? trimSpaces(raw) : raw;
    if ((rules.trimLines ? line : line.trim()) === '') {
      flush();
      open = null;
      continue;
    }
    const heading = headingOf(line);
    const bullet = '-*+'.includes(line[0]) ? (rules.trimLines ? textAfter(line, 1) : /^.\s+([\s\S]*)$/.exec(line)?.[1] ?? null) : null;
    const numbered = numberedOf(line);
    if (heading) {
      open = start({ kind: 'heading', ...heading });
    } else if (bullet !== null) {
      if (open?.kind === 'bullets') open.items.push(bullet);
      else open = start({ kind: 'bullets', items: [bullet] });
    } else if (numbered) {
      if (open?.kind === 'numbered') open.items.push(numbered);
      else open = start({ kind: 'numbered', items: [numbered] });
    } else {
      open = null;
      if (rules.joinParagraphs) paragraph.push(line);
      else blocks.push({ kind: 'paragraph', text: line });
    }
  }
  flush();
  const first = blocks[0];
  const same = (a: string, b: string) => trimSpaces(a).toLowerCase() === trimSpaces(b).toLowerCase();
  return title !== null && first?.kind === 'heading' && same(first.text, title) ? blocks.slice(1) : blocks;
}
