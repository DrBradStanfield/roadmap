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
/** Swift's CharacterSet.whitespaces (space separators and tab), trimmed from both ends. */
const SPACES = /^[\t\p{Zs}]+|[\t\p{Zs}]+$/gu;
const trimSpaces = (text: string) => text.replace(SPACES, '');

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
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    const bullet = (rules.trimLines ? /^[-*+]\s+(.+)$/ : /^[-*+]\s+([\s\S]*)$/).exec(line);
    const numbered = /^(\d+[.)])\s+(.+)$/.exec(line);
    if (heading) {
      open = start({ kind: 'heading', level: heading[1].length, text: heading[2] });
    } else if (bullet) {
      if (open?.kind === 'bullets') open.items.push(bullet[1]);
      else open = start({ kind: 'bullets', items: [bullet[1]] });
    } else if (numbered) {
      const item = { marker: numbered[1], text: numbered[2] };
      if (open?.kind === 'numbered') open.items.push(item);
      else open = start({ kind: 'numbered', items: [item] });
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
