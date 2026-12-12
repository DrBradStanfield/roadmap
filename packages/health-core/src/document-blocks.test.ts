// US-14 AC17: one splitter for a stored document's markdown. The four rules Brad ruled on hold under
// both clients' rules; every other difference follows the rule set it is given.
import { describe, expect, it } from 'vitest';
import { documentBlocks, IPHONE_BLOCK_RULES, WEB_BLOCK_RULES, type BlockRules, type DocumentBlock } from './document-blocks';
import { expectLinearGrowth } from './linear-growth.test-helpers';

const BOTH: [string, BlockRules][] = [['iphone', IPHONE_BLOCK_RULES], ['web', WEB_BLOCK_RULES]];

describe.each(BOTH)('US-14 AC17: the iPhone rules Brad chose, under the %s rules', (_, rules) => {
  it('reads headings to level 6, and a seventh # as text', () => {
    expect(documentBlocks('##### Notes\n###### Six\n####### Seven', null, rules)).toEqual([
      { kind: 'heading', level: 5, text: 'Notes' },
      { kind: 'heading', level: 6, text: 'Six' },
      { kind: 'paragraph', text: '####### Seven' },
    ]);
  });

  it('reads "+", "-" and "*" as bullets of one list', () => {
    expect(documentBlocks('- a\n* b\n+ c', null, rules)).toEqual([{ kind: 'bullets', items: ['a', 'b', 'c'] }]);
  });

  it('reads "1." and "1)" as numbered lines, keeping the marker as written', () => {
    expect(documentBlocks('1. one\n2) two\n1.nospace', null, rules)).toEqual([
      { kind: 'numbered', items: [{ marker: '1.', text: 'one' }, { marker: '2)', text: 'two' }] },
      { kind: 'paragraph', text: '1.nospace' },
    ]);
  });

  it('leaves out a first heading that repeats the title, ignoring case and outer spaces', () => {
    expect(documentBlocks('## Cardiology Follow-up\nSeen.', ' cardiology follow-up ', rules)).toEqual([{ kind: 'paragraph', text: 'Seen.' }]);
  });

  it('keeps a first heading that differs, a repeat that is not first, and any heading with no title', () => {
    expect(documentBlocks('# Summary', 'Letter', rules)).toEqual([{ kind: 'heading', level: 1, text: 'Summary' }]);
    expect(documentBlocks('Intro\n# Letter', 'Letter', rules)).toEqual([{ kind: 'paragraph', text: 'Intro' }, { kind: 'heading', level: 1, text: 'Letter' }]);
    expect(documentBlocks('# Letter', null, rules)).toEqual([{ kind: 'heading', level: 1, text: 'Letter' }]);
  });

  it('ends a list at a blank line or another kind of line, and starts a table at its first row', () => {
    expect(documentBlocks('- a\n\n- b\n1. c\n| h |\n|---|\n| v |', null, rules)).toEqual([
      { kind: 'bullets', items: ['a'] },
      { kind: 'bullets', items: ['b'] },
      { kind: 'numbered', items: [{ marker: '1.', text: 'c' }] },
      { kind: 'table', rows: [['h'], ['v']] },
    ]);
  });

  it('leaves the text inside a block as written, HTML included: the client escapes it', () => {
    expect(documentBlocks('## <img src=x onerror=alert(1)>\n- [x](javascript:alert(1))', null, rules)).toEqual([
      { kind: 'heading', level: 2, text: '<img src=x onerror=alert(1)>' },
      { kind: 'bullets', items: ['[x](javascript:alert(1))'] },
    ]);
  });
});

describe('US-14 AC17: the differences not yet ruled on stay per client', () => {
  const split = (md: string) => ({ iphone: documentBlocks(md, null, IPHONE_BLOCK_RULES), web: documentBlocks(md, null, WEB_BLOCK_RULES) });

  it('trimLines: the iPhone reads an indented marker; the web keeps the line as text', () => {
    expect(split('  - nested\n  ## Indented')).toEqual({
      iphone: [{ kind: 'bullets', items: ['nested'] }, { kind: 'heading', level: 2, text: 'Indented' }],
      web: [{ kind: 'paragraph', text: '  - nested' }, { kind: 'paragraph', text: '  ## Indented' }],
    });
    expect(split('- ')).toEqual({ iphone: [{ kind: 'paragraph', text: '-' }], web: [{ kind: 'bullets', items: [''] }] });
  });

  it('joinParagraphs: the iPhone joins consecutive lines; the web gives each its own', () => {
    expect(split('one\ntwo')).toEqual({
      iphone: [{ kind: 'paragraph', text: 'one\ntwo' }],
      web: [{ kind: 'paragraph', text: 'one' }, { kind: 'paragraph', text: 'two' }],
    });
  });

  it('lineBreaks: the iPhone breaks at "\\r" too; on the web a "\\r" stops a heading', () => {
    expect(split('## Title\r\nText')).toEqual({
      iphone: [{ kind: 'heading', level: 2, text: 'Title' }, { kind: 'paragraph', text: 'Text' }],
      web: [{ kind: 'paragraph', text: '## Title\r' }, { kind: 'paragraph', text: 'Text' }],
    });
  });

  it('tableEdges: a lone bar, an empty row and a tab row', () => {
    expect(split('|\n||\n|\t|')).toEqual({
      iphone: [{ kind: 'paragraph', text: '|' }, { kind: 'table', rows: [['']] }],
      web: [{ kind: 'table', rows: [[''], ['']] }],
    });
  });
});

// Review of PR 2509: the one-pass readers give what the patterns they replaced gave. The splitter as
// it was before them (commit 0e96a633c), patterns and all, is the oracle, over 20,000 seeded lines.
function oldBlocks(markdown: string, title: string | null, rules: BlockRules): DocumentBlock[] {
  const trimSpaces = (text: string) => text.replace(/^[\t\p{Zs}]+|[\t\p{Zs}]+$/gu, '');
  const tableRow = (raw: string): string[] | 'separator' | null => {
    const trim = rules.tableEdges === 'web' ? (text: string) => text.trim() : trimSpaces;
    const line = trim(raw);
    if (!line.startsWith('|') || !line.endsWith('|') || (rules.tableEdges === 'iphone' && line.length < 2)) return null;
    if (rules.tableEdges === 'web' ? /^\|[\s\-:|]+\|$/.test(line) : /^[|\-: ]+$/.test(line)) return 'separator';
    return line.slice(1, -1).split('|').map(trim);
  };
  const blocks: DocumentBlock[] = [];
  let paragraph: string[] = [];
  let open: DocumentBlock | null = null;
  const flush = () => { if (paragraph.length > 0) blocks.push({ kind: 'paragraph', text: paragraph.join('\n') }); paragraph = []; };
  const start = (block: DocumentBlock) => { flush(); blocks.push(block); return block; };
  for (const raw of markdown.split(rules.lineBreaks === 'any' ? /[\n\v\f\r\u0085\u2028\u2029]/ : '\n')) {
    const cells = tableRow(raw);
    if (cells === 'separator') { flush(); continue; }
    if (cells) { if (open?.kind === 'table') open.rows.push(cells); else open = start({ kind: 'table', rows: [cells] }); continue; }
    const line = rules.trimLines ? trimSpaces(raw) : raw;
    if ((rules.trimLines ? line : line.trim()) === '') { flush(); open = null; continue; }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    const bullet = (rules.trimLines ? /^[-*+]\s+(.+)$/ : /^[-*+]\s+([\s\S]*)$/).exec(line);
    const numbered = /^(\d+[.)])\s+(.+)$/.exec(line);
    if (heading) open = start({ kind: 'heading', level: heading[1].length, text: heading[2] });
    else if (bullet) { if (open?.kind === 'bullets') open.items.push(bullet[1]); else open = start({ kind: 'bullets', items: [bullet[1]] }); }
    else if (numbered) {
      const item = { marker: numbered[1], text: numbered[2] };
      if (open?.kind === 'numbered') open.items.push(item); else open = start({ kind: 'numbered', items: [item] });
    } else { open = null; if (rules.joinParagraphs) paragraph.push(line); else blocks.push({ kind: 'paragraph', text: line }); }
  }
  flush();
  const first = blocks[0];
  const same = (a: string, b: string) => trimSpaces(a).toLowerCase() === trimSpaces(b).toLowerCase();
  return title !== null && first?.kind === 'heading' && same(first.text, title) ? blocks.slice(1) : blocks;
}

describe.each(BOTH)('US-14 AC17: the one-pass readers match the old patterns, under the %s rules', (_, rules) => {
  it('on 20,000 seeded documents of markers, spaces, tabs, returns, bars and text', () => {
    const alphabet = ['#', '#', '-', '+', '*', '1', '2', '.', ')', ' ', ' ', ' ', '\t', '\u00a0', '\u3000', '\r', '\n', '\u2028', 'x', 'y', '|', ':'];
    let seed = 7;
    // The high bits: an LCG's low bits repeat on a short cycle.
    const next = () => Math.floor((seed = (seed * 1103515245 + 12345) % 2147483648) / 65536);
    for (let i = 0; i < 20_000; i++) {
      const md = Array.from({ length: 1 + (next() % 16) }, () => alphabet[next() % alphabet.length]).join('');
      const title = next() % 3 === 0 ? 'x' : null;
      expect(documentBlocks(md, title, rules), JSON.stringify(md)).toEqual(oldBlocks(md, title, rules));
    }
  });
});

// Review of PR 2509: the engine splits every document on every screen read, so a long run of spaces
// must not make a pattern backtrack over it. Each shape under each rule set, timed as growth from
// 6,250 to 100,000 spaces (linear-growth.test-helpers.ts), not against a clock.
describe.each(BOTH)('US-14 AC17: a 100,000-space line splits in linear time, under the %s rules', (_, rules) => {
  const gap = (n: number) => ' '.repeat(n);
  it.each([
    ['a heading', (n: number) => `#${gap(n)}x`], ['a heading of spaces only', (n: number) => `#${gap(n)}`],
    ['a heading with a stray return', (n: number) => `#${gap(n)}x\r`], ['a bullet', (n: number) => `-${gap(n)}x`],
    ['a bullet of spaces only', (n: number) => `-${gap(n)}`], ['a numbered line', (n: number) => `1.${gap(n)}x`],
    ['a numbered line of spaces only', (n: number) => `1.${gap(n)}`], ['text between runs', (n: number) => `${gap(n)}x${gap(n)}y${gap(n)}`],
    ['a table row', (n: number) => `|${gap(n)}a${gap(n)}|${gap(n)}b|`],
  ])('%s', async (name, line) => {
    await expectLinearGrowth(name, 6_250, line, (text) => documentBlocks(text, null, rules));
  });
});
