import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { renderDocumentMarkdown, renderMarkdown } from './markdown';

describe('renderMarkdown', () => {
  it('renders headers', () => {
    expect(renderMarkdown('## Title')).toContain('<h3>Title</h3>');
    expect(renderMarkdown('### Subtitle')).toContain('<h4>Subtitle</h4>');
  });

  it('renders bold text', () => {
    expect(renderMarkdown('**bold**')).toContain('<strong>bold</strong>');
  });

  it('renders italic text', () => {
    expect(renderMarkdown('*italic*')).toContain('<em>italic</em>');
  });

  it('US-14 AC19: a lab unit keeps its star', () => {
    const html = renderMarkdown('White cells 6.1 10*3/uL, platelets 250 10*9/L, *flagged*, `10*3`');
    expect(html).toBe('<p>White cells 6.1 10&#42;3/uL, platelets 250 10&#42;9/L, <em>flagged</em>, <code>10&#42;3</code></p>');
  });

  it.each([
    ['one unit', 'WBC 5.1 10**9/L', 'WBC 5.1 10**9/L'],
    ['two units in one line', 'WBC 5.1 10**9/L, platelets 250 x10**9/L', 'WBC 5.1 10**9/L, platelets 250 x10**9/L'],
    ['one star and two stars', '5.1 10*9/L, 5.1*10**9/L', '5.1 10*9/L, 5.1*10**9/L'],
    ['code', '`10**9/L`, `10**9/L`', '<code>10**9/L</code>, <code>10**9/L</code>'],
    ['bold round a unit', '**10*9/L** **WBC 10**9/L**', '<strong>10*9/L</strong> <strong>WBC 10**9/L</strong>'],
    ['bold beside a unit', '**LDL** 10**9/L **high**', '<strong>LDL</strong> 10**9/L <strong>high</strong>'],
    ['arithmetic', '2**3', '2**3'],
    ['a bold number', 'take **5** mg, 10 **5** 3', 'take <strong>5</strong> mg, 10 <strong>5</strong> 3'],
    ['a bold number against digits', '1**2**3, 10**5**3', '1<strong>2</strong>3, 10<strong>5</strong>3'],
    ['bold that ends in a digit', '**Vitamin B12**250, **Ward 10**3', '<strong>Vitamin B12</strong>250, <strong>Ward 10</strong>3'],
  ])('US-14 AC19: two stars in a unit, %s', (_name, written, shown) => {
    const md = `${written}\n| ${written} |`;
    for (const html of [renderMarkdown(md), renderDocumentMarkdown(md, null)]) {
      expect(html.replace(/&#42;/g, '*')).toBe(`<p>${shown}</p>\n<div class="md-table-wrap"><table class="md-table">\n<tr><th>${shown}</th></tr>\n</table></div>`);
    }
  });

  it('renders unordered lists', () => {
    const result = renderMarkdown('- item 1\n- item 2');
    expect(result).toContain('<ul>');
    expect(result).toContain('<li>item 1</li>');
    expect(result).toContain('<li>item 2</li>');
  });

  it('renders tables', () => {
    const input = '| Name | Value |\n|------|-------|\n| LDL | 2.8 |';
    const result = renderMarkdown(input);
    expect(result).toContain('<table');
    expect(result).toContain('<th>Name</th>');
    expect(result).toContain('<td>2.8</td>');
  });

  it('escapes HTML entities', () => {
    const result = renderMarkdown('Value < 5 & > 3');
    expect(result).toContain('&lt;');
    expect(result).toContain('&amp;');
    expect(result).toContain('&gt;');
  });

  it('renders paragraphs for plain text', () => {
    expect(renderMarkdown('Hello world')).toContain('<p>Hello world</p>');
  });

  it('handles empty input', () => {
    expect(renderMarkdown('')).toBe('');
  });

  it('handles deeply nested lists without crashing', () => {
    const input = '- level 1\n  - level 2\n    - level 3\n      - level 4';
    const result = renderMarkdown(input);
    expect(result).toContain('<ul>');
    expect(result).toContain('level 1');
  });

  it('handles unclosed bold markers', () => {
    const result = renderMarkdown('**unclosed bold');
    expect(typeof result).toBe('string');
  });

  it('handles very long input without crashing', () => {
    const input = 'Line\n'.repeat(5000);
    const result = renderMarkdown(input);
    expect(result.length).toBeGreaterThan(0);
  });

  it('escapes script tags in input', () => {
    const result = renderMarkdown('<script>alert("xss")</script>');
    expect(result).not.toContain('<script>');
    expect(result).toContain('&lt;script&gt;');
  });

  it('renders inline code', () => {
    const result = renderMarkdown('Use `calculateHealth()` function');
    expect(result).toContain('<code>calculateHealth()</code>');
  });

  it('renders links with target blank', () => {
    const result = renderMarkdown('[AHA 2018](https://doi.org/10.1016/example)');
    expect(result).toContain('<a href="https://doi.org/10.1016/example" target="_blank" rel="noopener">AHA 2018</a>');
  });

  it('blocks javascript: URLs in links', () => {
    const result = renderMarkdown('[click](javascript:alert(1))');
    expect(result).not.toContain('javascript:');
    expect(result).toContain('click');
  });

  it('blocks data: URLs in links', () => {
    const result = renderMarkdown('[click](data:text/html,<script>alert(1)</script>)');
    expect(result).not.toContain('<a href="data:');
    expect(result).toContain('click');
  });

  it('allows https links', () => {
    const result = renderMarkdown('[AHA](https://doi.org/10.1016/example)');
    expect(result).toContain('href="https://doi.org/10.1016/example"');
  });

  it('blocks http links (only https allowed)', () => {
    const result = renderMarkdown('[site](http://example.com)');
    expect(result).not.toContain('href=');
    expect(result).toContain('site');
  });

  it('renders mixed inline formatting', () => {
    const result = renderMarkdown('**Bold** and *italic* and `code` and [link](https://example.com)');
    expect(result).toContain('<strong>Bold</strong>');
    expect(result).toContain('<em>italic</em>');
    expect(result).toContain('<code>code</code>');
    expect(result).toContain('<a href="https://example.com"');
  });

  // The iPhone replays the same rows (ChatLinkTests).
  const rows: { name: string; text: string; web: string[] }[] = JSON.parse(readFileSync(
    new URL('../../../packages/health-core/src/__fixtures__/chat-link-cases.json', import.meta.url), 'utf8'));
  it.each(rows)('US-15 AC112 $name', ({ text, web }) => {
    expect([...renderMarkdown(text).matchAll(/href="([^"]*)"/g)].map(match => match[1])).toEqual(web);
  });
});

/**
 * This renderer's output goes through `dangerouslySetInnerHTML`, so the escape
 * and the URL filter are the whole boundary. Assert on the bytes, not on the
 * absence of a word: an attribute that never opens cannot be broken out of.
 */
describe('renderMarkdown — the dangerouslySetInnerHTML boundary', () => {
  it('escapes an inline event-handler tag instead of emitting it', () => {
    const result = renderMarkdown('<img src=x onerror=alert(1)>');
    expect(result).toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p>');
    expect(result).not.toContain('<img');
  });

  it('drops the anchor entirely for a javascript: URL, leaving only the text', () => {
    // The unbalanced ")" is the URL's own last character surviving as text.
    const result = renderMarkdown('[x](javascript:alert(1))');
    expect(result).toBe('<p>x)</p>');
    expect(result).not.toContain('<a');
  });

  it('cannot be broken out of the href attribute by a quote in the URL', () => {
    const result = renderMarkdown('[x](https://a" onmouseover="alert(1))');
    expect(result).toBe('<p><a href="https://a&quot; onmouseover=&quot;alert(1" target="_blank" rel="noopener">x</a>)</p>');
    expect(result).not.toContain('onmouseover="');
  });
});

/**
 * US-14 AC17: the document viewer now draws health-core's blocks, still through
 * `dangerouslySetInnerHTML`. Every block kind's text goes through the same escape and https-only
 * link rule as renderMarkdown; the blocks' own markup (tags, the numbered marker) holds no input
 * but the marker's digits and "." or ")". Asserted on the bytes.
 */
describe('renderDocumentMarkdown — the dangerouslySetInnerHTML boundary (US-14 AC17)', () => {
  const attack = '<img src=x onerror=alert(1)>';
  const escaped = '&lt;img src=x onerror=alert(1)&gt;';

  it('escapes HTML in every block kind: heading 5 and 6, plus bullet, numbered line, table cell, paragraph', () => {
    const result = renderDocumentMarkdown(`##### ${attack}\n###### <script>x</script>\n+ ${attack}\n1) ${attack}\n| ${attack} |\n| <svg onload=alert(1)> |\n${attack}`, null);
    expect(result).toBe([
      `<h6>${escaped}</h6>`, '<h6>&lt;script&gt;x&lt;/script&gt;</h6>',
      '<ul>', `<li>${escaped}</li>`, '</ul>',
      '<ol class="md-numbered">', `<li><span class="md-marker">1)</span> ${escaped}</li>`, '</ol>',
      '<div class="md-table-wrap"><table class="md-table">', `<tr><th>${escaped}</th></tr>`, '<tr><td>&lt;svg onload=alert(1)&gt;</td></tr>', '</table></div>',
      `<p>${escaped}</p>`,
    ].join('\n'));
    expect(result).not.toMatch(/<(img|script|svg)/);
  });

  it('drops a javascript: or data: link to its text in the new block kinds', () => {
    const result = renderDocumentMarkdown('+ [x](javascript:alert(1))\n2. [y](data:text/html,<script>alert(1)</script>)\n##### [z](JAVASCRIPT:alert(1))', null);
    expect(result).not.toContain('<a');
    expect(result).not.toMatch(/javascript:/i);
    expect(result).toContain('<li>x)</li>');
  });

  it('keeps an https link, which a quote cannot break out of', () => {
    const result = renderDocumentMarkdown('1. [x](https://a" onmouseover="alert(1))', null);
    expect(result).toContain('<a href="https://a&quot; onmouseover=&quot;alert(1" target="_blank" rel="noopener">x</a>');
    expect(result).not.toContain('onmouseover="');
  });

  it('draws a numbered marker only when it is digits and "." or ")"; HTML before the dot stays an escaped paragraph', () => {
    expect(renderDocumentMarkdown('1<img src=x onerror=alert(1)>. x', null)).toBe('<p>1&lt;img src=x onerror=alert(1)&gt;. x</p>');
    expect(renderDocumentMarkdown('12) x', null)).toBe('<ol class="md-numbered">\n<li><span class="md-marker">12)</span> x</li>\n</ol>');
  });

  it('compares the title on the raw text: an HTML heading stays escaped unless it repeats the title', () => {
    expect(renderDocumentMarkdown(`# ${attack}\nText`, 'Letter')).toBe(`<h2>${escaped}</h2>\n<p>Text</p>`);
    expect(renderDocumentMarkdown(`# ${attack}\nText`, attack)).toBe('<p>Text</p>');
  });
});

describe('renderDocumentMarkdown — the iPhone rules Brad chose (US-14 AC17)', () => {
  it('draws "##### Notes" as a heading, "+ item" as a bullet and "1. item" as a numbered line', () => {
    expect(renderDocumentMarkdown('##### Notes\n+ item\n1. item', null)).toBe(
      '<h6>Notes</h6>\n<ul>\n<li>item</li>\n</ul>\n<ol class="md-numbered">\n<li><span class="md-marker">1.</span> item</li>\n</ol>',
    );
  });

  it('leaves out a first heading that repeats the title', () => {
    expect(renderDocumentMarkdown('# Clinic Letter\nSeen.', 'clinic letter')).toBe('<p>Seen.</p>');
  });

  it('leaves the chat renderer as it was', () => {
    expect(renderMarkdown('##### Notes\n+ item\n1. item')).toBe('<p>##### Notes</p>\n<p>+ item</p>\n<p>1. item</p>');
  });
});
