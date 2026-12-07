/**
 * US-14 AC17: the markdown inputs both clients' document renderers are characterised and pinned
 * against. Built from what stored documents hold: the lab-import prompt asks for "##"/"###"
 * headings, **bold**, pipe tables and bullet lists (lab-extraction-contract.ts FULL_DOCUMENT_RULES),
 * and a model answering it also writes numbered lines, nested lists, rules and code. The rest are
 * edge cases. Every value is made up.
 */
export interface MarkdownInput {
  name: string;
  md: string;
  /** The document's title, as its page shows it; null for none. */
  title: string | null;
}

export const MARKDOWN_INPUTS: MarkdownInput[] = [
  { name: 'empty', md: '', title: null },
  {
    name: 'labReport',
    title: 'Blood Test Results — Sample Clinic, Jan 2026',
    md: [
      '## Blood Test Results', '', '**Patient:** Sample Person', '**Date:** 2026-01-15', '',
      '### Lipid Panel', '', '| Test | Result | Range |', '|------|--------|-------|',
      '| LDL Cholesterol | 2.4 mmol/L | <3.0 |', '| HDL Cholesterol | 1.3 mmol/L | >1.0 |', '',
      '### Notes', '', '- Fasting sample', '- Repeat in **12 months**',
    ].join('\n'),
  },
  {
    name: 'clinicLetter',
    title: 'Clinic Letter — Dr Example, Feb 2026',
    md: [
      '# Clinic Letter', '', 'Dear Doctor,', 'Thank you for seeing this person.', '',
      '## Plan', '', '1. Continue the current dose', '2. Recheck in 3 months', '',
      '##### Notes', '', '+ Seen with a family member', '+ No change today',
    ].join('\n'),
  },
  { name: 'titleRepeatedFirst', md: '# Cardiology Follow-up\n\nSeen today.', title: 'cardiology follow-up ' },
  { name: 'titleRepeatedLevel2', md: '## Colonoscopy Report\nNo findings.', title: 'Colonoscopy Report' },
  { name: 'titleRepeatedNotFirst', md: 'Intro line\n# Cardiology Follow-up', title: 'Cardiology Follow-up' },
  { name: 'titleDiffers', md: '# Summary\nSeen.', title: 'Cardiology Follow-up' },
  { name: 'titleNone', md: '# Summary\nSeen.', title: null },
  { name: 'headingLevels', md: '# One\n## Two\n### Three\n#### Four\n##### Five\n###### Six\n####### Seven', title: null },
  { name: 'headingOddForms', md: '#NoSpace\n## Closing hashes ##\n##\ttab', title: null },
  { name: 'headingBlankText', md: '#   ', title: null },
  { name: 'headingIndented', md: '  ## Indented heading', title: null },
  { name: 'bulletMarkers', md: '- dash\n* star\n+ plus', title: null },
  { name: 'bulletEdgeForms', md: '-nospace\n- \n**bold start**\n*italic start*', title: null },
  { name: 'numbered', md: '1. one\n2) two\n10. ten\n1.nospace', title: null },
  { name: 'numberedYearLed', md: '2026. A year-led line', title: null },
  { name: 'nestedList', md: '- level 1\n  - level 2\n    1. sub one\n  + level 2 plus\n\t- tabbed', title: null },
  { name: 'listInterrupted', md: '- a\n## Heading\n- b\n\n- c', title: null },
  { name: 'paragraphLines', md: 'Line one\nLine two\n\nLine three', title: null },
  { name: 'blankLines', md: '\n\n\nText\n\n\n', title: null },
  { name: 'tableAligned', md: '| Left | Right |\n|:--|--:|\n| a | b |', title: null },
  { name: 'tableNoSeparator', md: '| a | b |\n| 1 | 2 |', title: null },
  { name: 'tableUneven', md: '| a | b | c |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 |', title: null },
  { name: 'tableThenText', md: '| a | b |\n|---|---|\n| 1 | 2 |\nAfter the table\n- after bullet', title: null },
  { name: 'tablesTwo', md: '| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |', title: null },
  { name: 'tableIndented', md: '  | a | b |\n  | 1 | 2 |', title: null },
  { name: 'tableEdgeRows', md: '|\n||\n|\t|', title: null },
  { name: 'textThenTable', md: 'Before\n| a | b |\n| 1 | 2 |', title: null },
  { name: 'codeFence', md: '```\ncode line\n```\nUse `inline()` here', title: null },
  { name: 'rulesAndQuotes', md: '---\n* * *\n> quoted line', title: null },
  { name: 'htmlInText', md: '<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n<b>bold</b> & more', title: null },
  { name: 'htmlInBlocks', md: '## <img src=x onerror=alert(1)>\n- <a href="javascript:alert(1)">x</a>\n| <script>x</script> |', title: null },
  { name: 'links', md: '[AHA](https://example.com/a) and [bad](javascript:alert(1)) and [plain](http://example.com)', title: null },
  { name: 'emphasis', md: '**bold** *italic* _under_ __strong__ ~~strike~~ \\*escaped\\*', title: null },
  { name: 'longLine', md: 'word '.repeat(400).trim(), title: null },
  { name: 'crlf', md: '## Title\r\n- item\r\nText one\r\nText two', title: null },
  { name: 'loneCarriageReturn', md: 'One\rTwo', title: null },
];
