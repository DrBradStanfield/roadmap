import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml as esc } from '../tools/escape-html.mjs';
import { readStories } from '../tools/stories.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Prefix for relative links. HTML-escape once where set.
let linkBase = '';

function inline(s: string): string {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text: string, href: string) => {
      // Pages shares an origin with the app, its stored record and keys. Allow only safe schemes.
      // Browsers strip leading control characters before parsing a scheme, so reject any.
      if (/[\x00-\x1f\x7f]/.test(href)) return text;
      const scheme = href.match(/^([a-z][a-z0-9+.-]*):/i)?.[1].toLowerCase();
      if (scheme && !['http', 'https', 'mailto'].includes(scheme)) return text;
      const url = linkBase && !scheme && !/^[#/]/.test(href) ? linkBase + href : href;
      return `<a href="${url}">${text}</a>`; // href and linkBase are both escaped, quotes included
    });
}

function render(md: string): { body: string; toc: string } {
  const lines = md.split('\n');
  const out: string[] = [];
  const toc: string[] = [];
  let inList = false;
  const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };

  for (const line of lines) {
    const h = line.match(/^(#{1,3}) (.+)$/);
    if (h) {
      closeList();
      const level = h[1].length;
      const text = h[2];
      const id = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      out.push(`<h${level} id="${id}">${inline(text)}</h${level}>`);
      if (level === 2) toc.push(`<a href="#${id}">${inline(text.replace(/^Epic [A-Z] — /, ''))}</a>`);
      if (level === 3) toc.push(`<a class="toc-sub" href="#${id}">${inline(text.split('·')[0].trim())}</a>`);
      continue;
    }
    if (/^---\s*$/.test(line)) { closeList(); out.push('<hr>'); continue; }
    const li = line.match(/^- (.+)$/);
    if (li) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    if (line.trim() === '') { closeList(); continue; }
    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  return { body: out.join('\n'), toc: toc.join('\n  ') };
}

const definedIds = (md: string) => new Set([...md.matchAll(/^### US-(\d+)\b/gm)].map((m) => Number(m[1])));
const referencedIds = (md: string) => new Set([...md.matchAll(/\bUS-(\d+)\b/g)].map((m) => Number(m[1])));
export function integrityProblems(md: string, baselineMd: string | null, allowRemoval: boolean): string[] {
  const defined = definedIds(md);
  const problems: string[] = [];
  const dangling = [...referencedIds(md)].filter((id) => !defined.has(id)).sort((a, b) => a - b);
  if (dangling.length) {
    problems.push(`references stories it never defines: ${dangling.map((id) => `US-${id}`).join(', ')}`);
  }
  if (baselineMd !== null && !allowRemoval) {
    const dropped = [...definedIds(baselineMd)].filter((id) => !defined.has(id)).sort((a, b) => a - b);
    if (dropped.length) {
      problems.push(
        `drops stories the base still defines: ${dropped.map((id) => `US-${id}`).join(', ')} ` +
          '(a truncated read written back whole looks exactly like this; retire a story by keeping its heading and marking it retired)',
      );
    }
  }
  return problems;
}

function sourceAt(ref: string, src: string): string | null {
  execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: dirname(src), stdio: 'ignore' });
  try {
    return readStories(src, { ref });
  } catch (e) {
    // Only a missing path at that commit means a first build. All other errors must fail the check.
    if (/does not exist in|exists on disk, but not in/.test(String((e as { stderr?: unknown }).stderr ?? ''))) return null;
    throw e;
  }
}

function main(): void {
  const args = process.argv.slice(2);
  const option = (name: string) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : (args.splice(i, 2)[1] ?? ''); // a flag with no value is an empty one, never absent
  };
  const against = option('--check-against');
  linkBase = esc(option('--link-base') ?? '');
  const SRC = args[0] ?? join(root, 'docs', 'user-stories.md');
  const OUT = args[1] ?? join(root, 'docs', 'user-stories.html');
  const md = readStories(SRC);
  let baseline: string | null = null;
  if (against !== undefined) {
    try {
      baseline = sourceAt(against, SRC);
    } catch (e) {
      // Log only the message, never the stack.
      const why = String(e instanceof Error ? e.message : e).trim();
      console.error(`user-stories.md: cannot read git ref ${against || '(empty)'}: ${why}; nothing checked.`);
      process.exit(1);
    }
  }
  const problems = integrityProblems(md, baseline, process.env.ALLOW_STORY_REMOVAL === '1');
  if (problems.length) {
    for (const p of problems) console.error(`user-stories.md ${p}`);
    console.error(against === undefined ? `Nothing written to ${OUT}.` : 'Check failed.');
    process.exit(1);
  }
  if (against !== undefined) {
    console.log(`user-stories.md: ${definedIds(md).size} stories, none dropped since ${against}.`);
    return;
  }
  const { body, toc } = render(md);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'">
<title>Health by Dr Brad — User Stories</title>
<style>
  :root {
    --bg: #f8f9fa; --card: #ffffff; --ink: #1a1a2e; --muted: #6b7280;
    --primary: #2563eb; --border: #e5e7eb; --ok: #16a34a; --warn: #d97706;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--ink); line-height: 1.55;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
  }
  .layout { display: flex; max-width: 1200px; margin: 0 auto; gap: 32px; padding: 32px 20px; }
  nav.toc {
    flex: 0 0 230px; position: sticky; top: 24px; align-self: flex-start;
    max-height: calc(100vh - 48px); overflow-y: auto; font-size: 13.5px;
  }
  nav.toc a { display: block; color: var(--muted); text-decoration: none; padding: 3px 0; }
  nav.toc a:hover { color: var(--primary); }
  nav.toc a.toc-sub { padding-left: 14px; font-size: 12.5px; }
  main { flex: 1; min-width: 0; background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 36px 42px; }
  h1 { font-size: 26px; margin-top: 0; }
  h2 { font-size: 20px; margin-top: 36px; border-bottom: 1px solid var(--border); padding-bottom: 6px; }
  h3 { font-size: 16px; margin-top: 26px; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.88em;
    background: var(--bg); border: 1px solid var(--border); border-radius: 4px; padding: 1px 5px;
  }
  a { color: var(--primary); }
  hr { border: none; border-top: 1px solid var(--border); margin: 28px 0; }
  ul { padding-left: 22px; }
  li { margin: 4px 0; }
  .generated {
    font-size: 12.5px; color: var(--muted); background: var(--bg);
    border: 1px solid var(--border); border-radius: 8px; padding: 10px 14px; margin-bottom: 22px;
  }
  @media (max-width: 900px) { .layout { flex-direction: column; } nav.toc { position: static; max-height: none; } }
</style>
</head>
<body>
<div class="layout">
<nav class="toc">
  <a href="${linkBase}architecture-v2.md">← Architecture (v2)</a>
  ${toc}
</nav>
<main>
<div class="generated">Generated from <code>docs/user-stories.md</code> (the source of truth; a story it links to is edited in its own file under <code>docs/stories/</code>) — edit that, then run <code>npx tsx scripts/build-user-stories-html.ts</code>). Do not edit this file by hand.</div>
${body}
</main>
</div>
</body>
</html>
`;

  writeFileSync(OUT, html);
  console.log(`Wrote ${OUT} (${(html.length / 1024).toFixed(1)} KB)`);
}

// Node realpaths import.meta.url, so realpath argv[1] too for symlinked invocations.
const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) main();
