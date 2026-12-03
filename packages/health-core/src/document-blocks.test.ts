// US-14 AC17: one splitter for a stored document's markdown. The four rules Brad ruled on hold under
// both clients' rules; every other difference follows the rule set it is given.
import { describe, expect, it } from 'vitest';
import { documentBlocks, IPHONE_BLOCK_RULES, WEB_BLOCK_RULES, type BlockRules } from './document-blocks';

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
