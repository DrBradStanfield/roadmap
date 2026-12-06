/**
 * A stored document's markdown as typed blocks: the one splitter the web's document viewer and the
 * iPhone's document page draw from (US-14 AC17). Brad ruled on 2026-12-04 that where the two clients
 * split a document differently, both take the iPhone's richer rules: headings to level 6, "+" bullets,
 * numbered lines ("1." and "1)", the marker kept as written), and a first heading that only repeats
 * the document's title is left out. The differences not yet ruled on stay per client, in BlockRules.
 * Text inside a block (bold, links, HTML) is left as written: each client formats and escapes it.
 */

export type DocumentBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  /** Consecutive bullet lines; a blank or any other line ends the list. */
  | { kind: 'bullets'; items: string[] }
  /** Consecutive numbered lines, each with its marker as written ("1.", "2)"). */
  | { kind: 'numbered'; items: { marker: string; text: string }[] }
  /** The first row is the header. */
  | { kind: 'table'; rows: string[][] };

/** How each client still splits where Brad has not ruled (listed for him, US-14 AC17). */
export interface BlockRules {
  /** 'any': every newline character ends a line, so "\r\n" also leaves a blank line between (iPhone).
   *  'lf': only "\n" does, and a "\r" stays in the line, where it stops a heading (web). */
  lineBreaks: 'any' | 'lf';
  /** true: a line is read with its spaces and tabs trimmed, so an indented "- x" is a bullet and a
   *  marker with nothing after it is text (iPhone). false: read as written (web). */
  trimLines: boolean;
  /** true: consecutive plain lines make one paragraph, joined by "\n" (iPhone). false: one each (web). */
  joinParagraphs: boolean;
  /** 'iphone': a lone "|" is text, and a row of only bars, dashes, colons and spaces is a separator.
   *  'web': a lone "|" is a one-cell row, and a separator needs a character between its outer bars,
   *  any whitespace counting as a space. */
  tableEdges: 'iphone' | 'web';
}

export const IPHONE_BLOCK_RULES: BlockRules = { lineBreaks: 'any', trimLines: true, joinParagraphs: true, tableEdges: 'iphone' };
export const WEB_BLOCK_RULES: BlockRules = { lineBreaks: 'lf', trimLines: false, joinParagraphs: false, tableEdges: 'web' };

/** Swift's CharacterSet.newlines, each character a break of its own. */
const ANY_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/;
/** Swift's CharacterSet.whitespaces (space separators and tab), trimmed from both ends. A loop, not
 *  a pattern: a pattern for the trailing run backtracks over every run inside a line (review, PR 2509). */
const isSpace = (char: string) => char === '\t' || /\p{Zs}/u.test(char);
function trimSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isSpace(text[start])) start++;
  while (end > start && isSpace(text[end - 1])) end--;
  return text.slice(start, end);
}

/** The characters a pattern's `.` does not match. */
const LINE_END = /[\n\r\u2028\u2029]/;
/** What `^<marker>\s+(.+)$` captures from `line` after a marker of `length` characters, or null
 *  when it does not match; found in one pass, where the pattern backtracks over a long run of spaces. */
function textAfter(line: string, length: number): string | null {
  let end = length;
  while (end < line.length && /\s/.test(line[end])) end++;
  // All whitespace: `\s+` gives back its last character for `.+`, so it needs two.
  if (end === line.length) end -= 1;
  if (end <= length) return null;
  const text = line.slice(end);
  return LINE_END.test(text) ? null : text;
}

/** `^(#{1,6})\s+(.+)$`: the level and text, or null. */
function headingOf(line: string): { level: number; text: string } | null {
  const level = /^#*/.exec(line)![0].length;
  const text = level >= 1 && level <= 6 ? textAfter(line, level) : null;
  return text === null ? null : { level, text };
}

/** `^(\d+[.)])\s+(.+)$`: the marker as written and the text, or null. */
function numberedOf(line: string): { marker: string; text: string } | null {
  const marker = /^\d+[.)]/.exec(line)?.[0];
  const text = marker ? textAfter(line, marker.length) : null;
  return marker && text !== null ? { marker, text } : null;
}

/** A table row's cells, 'separator' for an alignment row, or null for a line that is no table row. */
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
  // The list or table the previous line added to, which the next such line extends.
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
    // iPhone `^[-*+]\s+(.+)$`; web `^[-*+]\s+([\s\S]*)$`, which never backtracks.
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
