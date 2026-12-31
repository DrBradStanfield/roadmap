import { describe, it, expect, beforeAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MCP_TOOL_NAMES } from '../packages/health-core/src/mcp-vocab';
import { REPO_PUBLIC } from '../packages/health-core/src/plan';
import { escapeHtml } from '../tools/escape-html.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(here, 'build-guide-html.mjs');
const GUIDES = join(here, '..', 'docs', 'guides');

const RAW = 'https://raw.githubusercontent.com/DrBradStanfield/roadmap/main/docs/guides/';

const SHIPPED = readdirSync(GUIDES).filter((n) => n.endsWith('.md') && n !== 'README.md');
const built = new Map<string, string>();

function build(markdown: string): { html: string; stderr: string; ok: boolean } {
  const dir = mkdtempSync(join(tmpdir(), 'guide-'));
  try {
    const path = join(dir, 'scratch.md');
    writeFileSync(path, markdown);
    const run = spawnSync('node', [SCRIPT, path], { encoding: 'utf8' });
    return { html: run.stdout, stderr: run.stderr, ok: run.status === 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// For the whole file: two describes read `built`.
beforeAll(() => {
  expect(SHIPPED.length).toBeGreaterThan(0);
  for (const guide of SHIPPED) {
    const run = spawnSync('node', [SCRIPT, join(GUIDES, guide)], { encoding: 'utf8' });
    expect(run.status, `${guide}: ${run.stderr}`).toBe(0);
    built.set(guide, run.stdout);
  }
});

const FRONT_MATTER = '---\ntitle: "Scratch guide"\nslug: scratch\n---\n\n';

describe('build-guide-html.mjs — markdown it must render', () => {
  let html = '';
  beforeAll(() => {
    html = build(`${FRONT_MATTER}A paragraph with \`--out "plan.html"\` in it and a [link](https://example.com/a?b=1).

She said "keep it local" and meant it.

\`\`\`sh
npm run build & test "x"
\`\`\`

> Your record never leaves your machine.

Run this, no blank line first:
\`\`\`sh
npx tsx tools/get-plan.ts record.json
\`\`\`

\`\`\`bootstrap-prompt
Read my health record.
\`\`\`
`).html;
  });

  it('renders a generic fenced block as code, not a paragraph of backticks', () => {
    expect(html).toContain('<pre><code>npm run build &amp; test &quot;x&quot;</code></pre>');
    expect(html).not.toContain('```sh');
  });

  it('US-38 AC9: wraps a long line in a code box, so a phone never scrolls sideways', () => {
    expect(html).toMatch(/\.rmguide pre code\{[^}]*white-space:pre-wrap;overflow-wrap:anywhere/);
  });

  it('renders a fence that follows prose with no blank line, leaving no token behind', () => {
    expect(html).toContain('<pre><code>npx tsx tools/get-plan.ts record.json</code></pre>');
    expect(html).not.toContain('@@');
  });

  it('renders a blockquote, not a literal &gt;', () => {
    expect(html).toContain('<blockquote><p>Your record never leaves your machine.</p></blockquote>');
    expect(html).not.toContain('&gt; Your record');
  });

  it('leaves quotes inside an inline code span straight', () => {
    expect(html).toContain('<code>--out &quot;plan.html&quot;</code>');
    expect(html).not.toContain('“plan.html”');
  });

  it('still curls prose quotes and never curls an href', () => {
    expect(html).toContain('She said “keep it local” and meant it.');
    expect(html).toContain('href="https://example.com/a?b=1"');
  });
});

describe('build-guide-html.mjs — links (US-38 AC7)', () => {
  const refused = [
    'javascript:location=document.domain', 'JavaScript:location=1', 'data:text/html;base64,PHA+', 'vbscript:msgbox',
    ' javascript:location=1', 'java\tscript:location=1', 'java\nscript:location=1', '\u0001javascript:location=1',
    '&#106;avascript:location=1', '&#x6A;avascript:location=1', '//example.com/x', 'connect-chatgpt',
    '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/ /evil.example', '/\u0001/evil.example',
    '/\u007f/evil.example', '/\u0085/evil.example',
    ' https://example.com/', 'https:example.com',
  ];
  const kept = [
    ['https://example.com/a?b=1&c=2', 'https://example.com/a?b=1&amp;c=2'], ['http://example.com/', 'http://example.com/'],
    ['mailto:someone@example.com', 'mailto:someone@example.com'], ['/blogs/guides/scratch#steps', '/blogs/guides/scratch#steps'],
    ['#steps', '#steps'], ['HTTPS://example.com/', 'HTTPS://example.com/'], ['/', '/'],
  ];
  const paragraphs = (urls: string[], label = 'go') =>
    build(FRONT_MATTER + urls.map((u, i) => `Case ${i}: [${label}](${u}).`).join('\n\n')).html.match(/<p>Case[\s\S]*?<\/p>/g) ?? [];

  it('US-38 AC7: renders any other link as its plain text', () => {
    const out = paragraphs(refused);
    expect(out).toHaveLength(refused.length);
    out.forEach((p) => expect(p).not.toMatch(/<a\b|href/));
    expect(out).toEqual(refused.map((u, i) => `<p>Case ${i}: [go](${escapeHtml(u)}).</p>`));
    // A site path in the label cannot make a javascript: URL safe.
    expect(paragraphs(['javascript:x'], '/docs')).toEqual(['<p>Case 0: [/docs](javascript:x).</p>']);
  });

  it('US-38 AC7: keeps web, mail, site-path and anchor links exactly as before', () => {
    expect(paragraphs(kept.map(([u]) => u))).toEqual(kept.map(([, href], i) => `<p>Case ${i}: <a href="${href}">go</a>.</p>`));
    expect(paragraphs(['https://example.com/'], '**b** `c`')).toEqual(['<p>Case 0: <a href="https://example.com/"><strong>b</strong> <code>c</code></a>.</p>']);
  });

  it('US-38 AC7: a refused link comes out as its original markdown text, its label not formatted', () => {
    const { html } = build(`${FRONT_MATTER}Case 0: [**bold** "quoted" \`code\`](javascript:x) and **this** stays bold.

[go](javascript:x)

\`[go](javascript:x)\`

\`\`\`
a fence
\`\`\``);
    expect(html).toContain('<p>Case 0: [**bold** &quot;quoted&quot; `code`](javascript:x) and <strong>this</strong> stays bold.</p>');
    expect(html).toContain('\n<p>[go](javascript:x)</p>\n<p><code>[go](javascript:x)</code></p>\n<pre><code>a fence</code></pre>');
    expect(html).not.toMatch(/@@T/);
    // Parking the code span hides the closing bracket. Check the resulting link again.
    expect(paragraphs(['javascript:x'], 'a`]`')).toEqual(['<p>Case 0: [a<code>]</code>](javascript:x).</p>']);
  });
});

describe('build-guide-html.mjs — lists', () => {
  let html = '';
  beforeAll(() => {
    html = build(`${FRONT_MATTER}You may see more than the record.

- \`chat-history.json\` holds your chats.
- Lab reports sit in a folder for each year, such as 2026. They
  stay beside the record.
- A [pending import](/blogs/guides/upload-lab-report) can wait for you.

1. Open "the tool".
2. Press Upload.

9. Drop your files in.
10. Check what it read.

A line with - a dash and 1. a number inside it stays prose.

2.5 mg is a dose, not a step.
`).html;
  });

  it('renders dash lines as one bulleted list, one item per line', () => {
    expect(html).toContain(
      '<ul><li><code>chat-history.json</code> holds your chats.</li>' +
        '<li>Lab reports sit in a folder for each year, such as 2026. They stay beside the record.</li>' +
        '<li>A <a href="/blogs/guides/upload-lab-report">pending import</a> can wait for you.</li></ul>',
    );
    expect(html).not.toContain('<p>- ');
  });

  it('renders numbered lines as a numbered list, and a step after a break keeps its number', () => {
    expect(html).toContain('<ol><li>Open “the tool”.</li><li>Press Upload.</li></ol>');
    expect(html).toContain('<ol start="9"><li>Drop your files in.</li><li>Check what it read.</li></ol>');
    expect(html).not.toMatch(/<p>\d+\. /);
  });

  it('leaves a paragraph that only contains a dash or a number as a paragraph', () => {
    expect(html).toContain('<p>You may see more than the record.</p>');
    expect(html).toContain('<p>A line with - a dash and 1. a number inside it stays prose.</p>');
    expect(html).toContain('<p>2.5 mg is a dose, not a step.</p>');
  });
});

describe('build-guide-html.mjs — a guide that is missing something', () => {
  it('builds a guide with no bootstrap-prompt fence, dropping the prompt box and its script', () => {
    const { html } = build(`${FRONT_MATTER}Just prose, no prompt.\n`);
    expect(html).toContain('Just prose, no prompt.');
    expect(html).not.toContain('<div class="rmg-promptbox">');
    expect(html).not.toContain('<script>');
  });

  it('leaves prose that merely looks like a placeholder exactly as written', () => {
    const { html } = build(
      `${FRONT_MATTER}The old builder emitted @@FENCE0@@ and @@T0@@ into the page.\n\n\`\`\`sh\nnpm test\n\`\`\`\n`,
    );
    expect(html).toContain('The old builder emitted @@FENCE0@@ and @@T0@@ into the page.');
    expect(html).toContain('<pre><code>npm test</code></pre>');
  });

  it('holds a fence that starts a line, never one quoted mid-line', () => {
    const { html } = build(
      `${FRONT_MATTER}> Run \`\`\`npm test\`\`\` before you push.\n\n\`\`\`sh\nnpm run build\n\`\`\`\n`,
    );
    expect(html).toContain('<pre><code>npm run build</code></pre>');
    expect(html).toContain('<blockquote>');
    expect(html).not.toContain('@@');
  });

  it('renders a named diagram from docs/guides/assets, and two of them on one page', () => {
    const { html } = build(`${FRONT_MATTER}Before.\n\n[diagram:local-first]\n\nBetween.\n\n[diagram:correction]\n\nAfter.\n`);
    expect(html.match(/<figure class="rmg-fig">/g)).toHaveLength(2);
    expect(html).toContain('id="rmg-lf-t"');
    expect(html).toContain('id="rmg-cr-t"');
    expect(html).not.toContain('[diagram:');
  });

  it('leaves a diagram marker inside a fenced block as literal text', () => {
    const { html } = build(
      `${FRONT_MATTER}Write it like this:\n\n\`\`\`md\n[diagram:local-first]\n\`\`\`\n\nAnd it renders:\n\n[diagram:local-first]\n`,
    );
    expect(html).toContain('<pre><code>[diagram:local-first]</code></pre>');
    expect(html.match(/<figure class="rmg-fig">/g)).toHaveLength(1);
  });

  it('refuses an unknown diagram, naming the file it looked for', () => {
    const { ok, stderr } = build(`${FRONT_MATTER}[diagram:nope]\n`);
    expect(ok).toBe(false);
    expect(stderr).toContain('assets/nope.svg');
  });

  it('refuses a file with no front matter, by name rather than by TypeError', () => {
    const { ok, stderr } = build('No front matter here.\n');
    expect(ok).toBe(false);
    expect(stderr).toMatch(/front matter/i);
    expect(stderr).not.toContain('TypeError');
  });
});

describe('build-guide-html.mjs — the connector buttons and copy boxes', () => {
  const CONNECT = `${FRONT_MATTER}[connect:chatgpt]\n[connect:claude]

The address both assistants ask for:

\`\`\`copy-box
https://mcp.drstanfield.com/mcp
\`\`\`

## Connect Claude on the web

Steps.

## Connect ChatGPT on the web

Steps.
`;

  it('renders a live provider as a real link, not a disabled span', () => {
    const { html } = build(CONNECT);
    expect(html).toContain('<div class="rmg-btnrow">');
    expect(html).not.toContain('<span class="rmg-btn rmg-btn-soon"');
    expect(html).not.toContain('Coming soon');
    expect(html).toContain('<a class="rmg-btn" href="#connect-claude-on-the-web">');
    expect(html).toContain('<a class="rmg-btn" href="#connect-chatgpt-on-the-web">');
  });

  it('keeps an in-page button in the tab, so target=_blank is only for links off the site', () => {
    const { html } = build(CONNECT);
    expect(html).not.toContain('href="#connect-claude-on-the-web" target="_blank"');
  });

  it('renders the connector buttons in a guide with no bootstrap-prompt fence', () => {
    const { html, stderr } = build(CONNECT);
    expect(stderr).not.toMatch(/bootstrap-prompt/);
    expect(html).not.toContain('[connect:');
  });

  it('gives a copy-box fence its own copy button and its own text', () => {
    const { html } = build(`${FRONT_MATTER}One:

\`\`\`copy-box
https://mcp.drstanfield.com/mcp
\`\`\`

Two:

\`\`\`bootstrap-prompt
Read my health record.
\`\`\`
`);
    expect(html.match(/<div class="rmg-promptbox">/g)).toHaveLength(2);
    expect(html.match(/<button class="rmg-copy" type="button">Copy<\/button>/g)).toHaveLength(2);
    expect(html).toContain('<pre>https://mcp.drstanfield.com/mcp</pre>');
    expect(html).toContain('<pre>Read my health record.</pre>');
    expect(html).not.toContain('RMG_PROMPT');
  });
});

describe('build-guide-html.mjs — the link to the markdown master', () => {
  it('names the guide\'s own file, inside the wrapper and before the script', () => {
    const { html } = build(`${FRONT_MATTER}Prose.\n\n\`\`\`bootstrap-prompt\nRead my health record.\n\`\`\`\n`);
    expect(html).toContain(REPO_PUBLIC
      ? `<p class="rmg-md">This guide is also published as plain Markdown for AI agents: <a href="${RAW}scratch.md">docs/guides/scratch.md</a>. The Markdown is the master; this page is built from it.</p>`
      : '<p class="rmg-md">This page is built from docs/guides/scratch.md, which is not public while the project’s GitHub is not. The published guide is <a href="https://drstanfield.com/blogs/guides/scratch">drstanfield.com/blogs/guides/scratch</a>.</p>');
    expect(html.includes('raw.githubusercontent.com')).toBe(REPO_PUBLIC);
    expect(html.indexOf('rmg-md')).toBeLessThan(html.lastIndexOf('</div>'));
    expect(html.lastIndexOf('</div>')).toBeLessThan(html.indexOf('<script>'));
  });
});

describe('build-guide-html.mjs — the guides actually shipped', () => {
  it('builds every guide in docs/guides, prompt box and all', () => {
    expect([...built.keys()]).toEqual(SHIPPED);
    for (const [guide, html] of built) {
      expect(html, guide).toContain('<div class="rmguide">');
      expect(html, guide).not.toContain('@@');
      expect(html, guide).not.toContain('[diagram:');
      expect(html, guide).not.toMatch(/<p>(?:- |\d+\. )/);
      const source = readFileSync(join(GUIDES, guide), 'utf8');
      const carriesBox = source.includes('```bootstrap-prompt') || source.includes('```copy-box');
      expect(html.includes('<div class="rmg-promptbox">'), guide).toBe(carriesBox);
      if (REPO_PUBLIC) expect(html, guide).toContain(`<a href="${RAW}${guide}">docs/guides/${guide}</a>`);
      else expect(html, guide).toMatch(new RegExp(`This page is built from docs/guides/${guide}, .*<a href="https://drstanfield\\.com/blogs/guides/[a-z-]+">`));
      for (const [, id] of html.matchAll(/<a class="rmg-btn" href="#([^"]+)"/g)) {
        expect(html, `${guide}: no heading with id ${id}`).toContain(`<h2 id="${id}">`);
      }
    }
  });

  it('keeps the setup prompt\'s hard rules, and forbids writing when the spec cannot be read', () => {
    const source = readFileSync(join(GUIDES, 'getting-started.md'), 'utf8');
    const prompt = source.slice(source.indexOf('```bootstrap-prompt'), source.indexOf('```', source.indexOf('```bootstrap-prompt') + 3));
    for (const rule of [
      '- Never edit or delete a row.',
      '- Never leave two active rows for one metric on one day.',
      '- Set meta.updatedAt to now. Never touch meta.lamport, meta.eraseEpoch or meta.lastDeviceId.',
      '- No dates in the future.',
      '- Before every write, copy the record to a backup beside it',
      '- Validate against the schema before you save. With no schema, you save nothing.\n',
    ]) expect(prompt, rule).toContain(rule);
    // Building a new file is a write and requires the schema too.
    expect(prompt).toContain('only if you read the schema, offer to build a minimal valid one from it');
    expect(prompt).not.toMatch(/if you could read it/i);
    if (!REPO_PUBLIC) expect(prompt).toContain('do not write to my file at all');
  });

  it('places all four diagrams on the hub guide', () => {
    expect(built.get('getting-started.md')?.match(/<figure class="rmg-fig">/g) ?? []).toHaveLength(4);
  });

  // Duplicate SVG ids can send every arrowhead and accessible name to the first figure.
  it('gives every id on the page a single owner', () => {
    for (const [guide, html] of built) {
      const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id);
      expect(ids.filter((id, i) => ids.indexOf(id) !== i), `${guide}: duplicate id`).toEqual([]);
    }
  });

  it('resolves every in-page anchor to an id on the same page', () => {
    for (const [guide, html] of built) {
      const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => id));
      for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) {
        expect(ids.has(target), `${guide}: href="#${target}" points at nothing`).toBe(true);
      }
    }
  });

  // Browsers may download a Markdown link instead of opening the published guide.
  it('never links a reader at a .md file except the markdown master on raw.githubusercontent.com', () => {
    for (const [guide, html] of built) {
      for (const [, href] of html.matchAll(/href="([^"]+\.md)"/g)) {
        expect(href.startsWith('https://raw.githubusercontent.com/'), `${guide}: ${href}`).toBe(true);
      }
    }
  });
});

describe('docs/guides/assets/*.svg — the contract the builder\'s stylesheet implies', () => {
  const SVGS = readdirSync(join(GUIDES, 'assets')).filter((n) => n.endsWith('.svg'));
  let stylesheet = '';
  beforeAll(() => {
    expect(SVGS.length).toBeGreaterThan(0);
    stylesheet = build(`${FRONT_MATTER}Prose.\n`).html.match(/<style>[\s\S]*?<\/style>/)?.[0] ?? '';
    expect(stylesheet).not.toBe('');
  });

  it('uses only rmg- classes the builder stylesheet defines', () => {
    for (const name of SVGS) {
      const svg = readFileSync(join(GUIDES, 'assets', name), 'utf8');
      const classes = new Set(
        [...svg.matchAll(/class="([^"]+)"/g)].flatMap(([, v]) => v.split(/\s+/)).filter((c) => c.startsWith('rmg-')),
      );
      for (const c of classes) {
        expect(stylesheet.includes(`.${c}`), `${name}: class ${c} has no rule in the builder stylesheet`).toBe(true);
      }
    }
  });

  // The stylesheet caps SVG width at 400px. A wider viewBox shrinks every label.
  it('draws on a 400-wide canvas', () => {
    for (const name of SVGS) {
      const svg = readFileSync(join(GUIDES, 'assets', name), 'utf8');
      const root = svg.match(/<svg\b[^>]*>/)?.[0] ?? '';
      expect(root, `${name}: no <svg> element`).not.toBe('');
      expect(root.match(/viewBox="([^"]*)"/)?.[1] ?? '', `${name}: viewBox must be 0 0 400 <height>`).toMatch(
        /^0 0 400 \d+(\.\d+)?$/,
      );
    }
  });

  it('carries a title, a desc, an aria-labelledby naming both, and a caption', () => {
    for (const name of SVGS) {
      const svg = readFileSync(join(GUIDES, 'assets', name), 'utf8');
      const titleId = svg.match(/<title id="([^"]+)"/)?.[1];
      const descId = svg.match(/<desc id="([^"]+)"/)?.[1];
      expect(titleId, `${name}: no <title id>`).toBeTruthy();
      expect(descId, `${name}: no <desc id>`).toBeTruthy();
      const labelled = (svg.match(/aria-labelledby="([^"]+)"/)?.[1] ?? '').split(/\s+/);
      expect(labelled, `${name}: aria-labelledby must name the title and the desc`).toEqual([titleId, descId]);
      expect(svg, `${name}: no <figcaption>`).toContain('<figcaption>');
    }
  });

  it('carries no <style> block, so the builder owns every rule', () => {
    for (const name of SVGS) {
      expect(readFileSync(join(GUIDES, 'assets', name), 'utf8'), `${name}: inline <style>`).not.toContain('<style');
    }
  });
});

describe('tools.svg — the nine tools, and only the nine', () => {
  it('names every MCP tool and invents none', () => {
    const svg = readFileSync(join(GUIDES, 'assets', 'tools.svg'), 'utf8');
    const named = [...svg.matchAll(/<text class="rmg-f"[^>]*>([^<]+)<\/text>/g)].map(([, t]) => t);
    expect([...new Set(named)].sort()).toEqual([...MCP_TOOL_NAMES].sort());
  });
});

describe('build-guide-html.mjs — JSON-LD structured data', () => {
  const ld = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];

  it('emits one TechArticle block built from front matter, with "<" escaped', () => {
    const { html } = build('---\ntitle: "A </script> guide"\ndescription: "Does <b>x</b>"\nslug: scratch\nupdated: "2026-10-20"\n---\n\nBody.\n');
    const blocks = ld(html);
    expect(blocks).toHaveLength(1);
    expect(blocks[0][1]).not.toContain('<');
    const j = JSON.parse(blocks[0][1]);
    expect(j['@type']).toBe('TechArticle');
    expect(j.headline).toBe('A </script> guide');
    expect(j.description).toBe('Does <b>x</b>');
    expect(j.dateModified).toBe('2026-10-20');
    expect(j.author.name).toBe('Dr Brad, Inc');
    expect(j.mainEntityOfPage).toBe('https://drstanfield.com/blogs/guides/scratch');
    expect(j.about.url).toBe('https://drstanfield.com/pages/roadmap');
  });

  it('omits description and dateModified when front matter lacks them', () => {
    const j = JSON.parse(ld(build(`${FRONT_MATTER}Body.\n`).html)[0][1]);
    expect(j).not.toHaveProperty('description');
    expect(j).not.toHaveProperty('dateModified');
  });

  it('every shipped guide carries exactly one parseable block', () => {
    for (const n of SHIPPED) expect(ld(built.get(n)!)).toHaveLength(1);
  });
});
