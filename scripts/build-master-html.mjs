#!/usr/bin/env node
// No raw HTML from the .md may reach the page.
// References are renumbered: an old
// #ref-n bookmark can now point at a different source.
import { existsSync, readFileSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml as esc } from '../tools/escape-html.mjs';
import { headingKey, pushPath, textOf, extractCarried, placeCarried, pathText } from './build-master-carry.mjs';
export { headingKey, tokenizeTags, extractCarried, placeCarried } from './build-master-carry.mjs';

// Keys are drstanfield.com handles. Values are the microvitamin.com products a card may link.
const COMMERCE_PRODUCTS = { microvitamin: 'microvitamin', 'microvitamin-powder': 'microvitamin-plus', 'microvitamin-plus': 'microvitamin-plus', sleep: 'sleep', 'potassium-fiber-drink': 'potassium-fiber-drink' };

const CALLOUT_EYEBROW = 'From the MicroVitamin range';
// Potassium Fiber Drink is sold on microvitamin.com but is outside the MicroVitamin range.
const OTHER_EYEBROW = { 'potassium-fiber-drink': 'Also on microvitamin.com' };
const CALLOUT_TEXT = /from\s*the\s*microvitamin\s*range|also\s*on\s*microvitamin\.com/gi;

export function splitMaster(md) {
  const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
  if (!fm) throw new Error('no frontmatter: a topic master starts with a --- block');
  const meta = {};
  for (const line of fm[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"|"$/g, '');
  }
  const body = md.slice(fm[0].length).replace(/^\s*\*Read the full article at [^\n]*\*[ \t]*\n/, '');
  return { meta, body };
}

// Keep the live anchor shape so old #links still land.
const anchorId = (s) => s.replace(/^\s*\d+\.\s+/, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');

// The URL standard reads /\host as //host and drops tabs and newlines.
// /<tab>/host is also protocol-relative.
export const safeHref = (url) => /^(https?:\/\/|mailto:|\/(?![\/\\\s\x00-\x1f\x7f-\x9f])|#)/i.test(url);

const CITE = /\[(\d+(?:\s*[-\u2013]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-\u2013]\s*\d+)?)*)\]/g;
const CITE_RUN = new RegExp(`(?:${CITE.source})+`, 'g');
const linkCitations = (s) =>
  s.replace(CITE_RUN, (run) => {
    const parts = [...run.matchAll(CITE)].flatMap((m) => m[1].split(/\s*,\s*/));
    return `<sup class="master-cite">[${parts.map((part) => `<a href="#ref-${part.match(/\d+/)[0]}">${part}</a>`).join(', ')}]</sup>`;
  });

function makeInline({ store }) {
  const nonce = randomBytes(4).toString('hex');
  return (src) => {
    const held = [];
    const hold = (html) => `@@M${nonce}${held.push(html) - 1}@@`;
    let s = src.replace(/`([^`]+)`/g, (_, code) => hold(`<code>${esc(code)}</code>`));
    // DOIs can contain parentheses.
    s = s.replace(/\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g, (m, text, url) => {
      if (!safeHref(url)) return m;
      let href = url;
      const prod = store === 'commerce' && url.match(/^https?:\/\/(?:www\.)?drstanfield\.com\/products\/([a-z0-9-]+)\/?$/i);
      if (prod && COMMERCE_PRODUCTS[prod[1]]) href = `/products/${COMMERCE_PRODUCTS[prod[1]]}`;
      return hold(`<a href="${esc(href)}">${renderEmphasis(esc(text))}</a>`);
    });
    s = s.replace(/https?:\/\/[^\s<>()\]]+[^\s<>()\].,;:]/g, (url) => hold(`<a href="${esc(url)}">${esc(url)}</a>`));
    s = linkCitations(renderEmphasis(esc(s)));
    // Held HTML can hold placeholders itself, as with code inside link text.
    while (s.includes(`@@M${nonce}`)) s = s.replace(new RegExp(`@@M${nonce}(\\d+)@@`, 'g'), (_, i) => held[i]);
    return s;
  };
}

const renderEmphasis = (s) =>
  s.replace(/\*\*((?:[^*]|\*[^*]+\*)+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, '$1<em>$2</em>');

const splitRow = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));

export function renderBlocks(body, opts) {
  const inline = makeInline(opts);
  const lines = body.split('\n');
  const blocks = [];
  const stack = [];
  let inRefs = false;
  // References are renumbered. An old #ref-n bookmark can point at a different source.
  const refId = (n) => (inRefs ? ` id="ref-${n}"` : '');
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const level = Math.max(2, h[1].length);
      const text = h[2].trim();
      inRefs = headingKey(text) === 'references';
      const id = level === 2 ? ` id="${anchorId(text)}"` : '';
      const path = pushPath(stack, { key: headingKey(text), level, text });
      blocks.push({ html: `<h${level}${id}>${inline(text)}</h${level}>`, level, key: headingKey(text), text, path });
      i++;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { blocks.push({ html: '<hr>' }); i++; continue; }
    if (line.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const sep = rows.length > 1 && /^\|?[\s:|-]+\|?$/.test(rows[1]) && rows[1].includes('-');
      const head = sep ? `<thead><tr>${splitRow(rows[0]).map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>\n` : '';
      const bodyRows = (sep ? rows.slice(2) : rows).map((r) => `<tr>${splitRow(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`);
      blocks.push({ html: `<div class="rte-table-wrapper master-table"><table>\n${head}<tbody>\n${bodyRows.join('\n')}\n</tbody>\n</table></div>` });
      continue;
    }
    const item = (l) => l.match(/^(\s*)([-*]|(\d+)\.)\s+(.*)$/);
    if (item(line)) {
      const base = item(line)[1].length;
      const ordered = !!item(line)[3];
      const levels = [{ indent: base, items: [] }];
      while (i < lines.length) {
        const m = item(lines[i]);
        if (m && m[1].length >= base && (m[1].length > base || !!m[3] === ordered)) {
          const indent = m[1].length;
          while (levels.length > 1 && indent < levels[levels.length - 1].indent) levels.pop();
          const top = levels[levels.length - 1];
          if (indent > top.indent && top.items.length) levels.push({ indent, items: (top.items[top.items.length - 1].children ??= []) });
          levels[levels.length - 1].items.push({ n: m[3], text: m[4] });
          i++;
          continue;
        }
        const last = levels[levels.length - 1].items;
        if (!m && /^\s+\S/.test(lines[i])) { last[last.length - 1].text += ` ${lines[i].trim()}`; i++; continue; }
        break;
      }
      const list = (items, top) => {
        const tag = items[0].n ? 'ol' : 'ul';
        const lis = items.map((it) => {
          const kids = it.children?.length ? `\n${list(it.children, false)}\n` : '';
          return it.n ? `<li value="${it.n}"${top ? refId(it.n) : ''}>${inline(it.text)}${kids}</li>` : `<li>${inline(it.text)}${kids}</li>`;
        });
        return `<${tag}>\n${lis.join('\n')}\n</${tag}>`;
      };
      blocks.push({ html: list(levels[0].items, true) });
      continue;
    }
    if (line.startsWith('>')) {
      const q = [];
      while (i < lines.length && lines[i].startsWith('>')) q.push(lines[i++].replace(/^>\s?/, ''));
      blocks.push({ html: `<blockquote><p>${q.map(inline).join('<br>')}</p></blockquote>` });
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\||>|[-*]\s|\d+\.\s)/.test(lines[i])) para.push(lines[i++].trim());
    const ref = inRefs && para[0].match(/^\[(\d+)\]\s*/);
    if (ref) para[0] = para[0].slice(ref[0].length);
    const label = ref ? `<a href="#ref-${ref[1]}">[${ref[1]}]</a>${para[0] ? ' ' : ''}` : '';
    blocks.push({ html: `<p${ref ? refId(ref[1]) : ''}>${label}${para.map(inline).join('<br>')}</p>` });
  }
  return blocks;
}

export function renderCallout({ text, linkText, product }) {
  if (!Object.values(COMMERCE_PRODUCTS).includes(product)) throw new Error(`approved callout names an unknown product "${product}"`);
  if (typeof text !== 'string' || !text.trim() || typeof linkText !== 'string' || !linkText.trim()) throw new Error('an approved callout needs text and linkText');
  return `<div style="border:1px solid #dde7e3;border-left:4px solid #0a6b57;background:#f0f7f4;border-radius:8px;padding:16px 18px;margin:22px 0;">
<p style="margin:0 0 6px;font-weight:700;">${OTHER_EYEBROW[product] ?? CALLOUT_EYEBROW}</p>
<p style="margin:0;">${esc(text)} <a href="/products/${product}" target="_blank" rel="noopener">${esc(linkText)}</a></p>
</div>`;
}

// The theme forces td padding to 0 !important and breaks words anywhere in narrow cells.
// The commerce theme may lack the .rte-table-wrapper rule.
const MASTER_CSS = `<style>
.master-table{overflow-x:auto;margin:1.5em 0;-webkit-overflow-scrolling:touch}
.master-table table{min-width:560px;margin:0}
.master-table th,.master-table td{word-break:normal;overflow-wrap:normal;hyphens:manual;vertical-align:top;line-height:1.5;padding-top:.5em!important;padding-bottom:.5em!important}
.master-table th:first-child,.master-table td:first-child{min-width:9em}
.master-callout{background:#f1f9f7;border:1px solid #d5ebe5;border-left:4px solid #00a38b;border-radius:10px;padding:1.2em 1.4em .5em;margin:2em 0}
.master-callout h2{margin:0 0 .4em;font-size:1.75em}
.master-refs li,.master-refs p{font-size:15px;line-height:1.55;margin:0 0 .6em}
.master-refs a[href^="http"]{overflow-wrap:anywhere}
.master-cite{font-size:.68em;line-height:0;vertical-align:super;font-weight:400;white-space:nowrap;opacity:.85}
.master-cite a{text-decoration:none}
</style>
`;

const SECTION_CLASS = { 'key safety points': 'master-callout', references: 'master-refs' };
function wrapSections(blocks) {
  blocks.forEach((b, at) => {
    const cls = b.level === 2 && SECTION_CLASS[b.key];
    if (!cls) return;
    let end = at;
    while (end + 1 < blocks.length && !(blocks[end + 1].level <= 2)) end++;
    b.html = `<div class="${cls}">\n${b.html}`;
    blocks[end].html += '\n</div>';
  });
}

const toc = (blocks) => {
  const h2 = blocks.filter((b) => b.level === 2);
  if (h2.length < 3) return '';
  const items = h2.map((b) => `<li><a href="#${anchorId(b.text)}">${esc(b.text.replace(/^\s*\d+\.\s+/, '').replace(/\*/g, ''))}</a></li>`);
  return `<h2>Table of Contents</h2>\n<ul>\n${items.join('\n')}\n</ul>\n`;
};

const handlesOf = (meta) => [meta.url, meta.commerceUrl].filter(Boolean).map((u) => u.replace(/\/+$/, '').split('/').pop());

const COMMERCE_DROP_HEADING = /^(?:current view\b|current evidence position\b|brad['\u2019]s videos on this topic$|product (?:mention|note|context)\b)|\bmicrovitamin\b|\bsleep by dr brad\b|\bdr brad stanfield['\u2019]s products?\b/i;
const PRODUCT_LINK = /\[[^\]]*\]\(https?:\/\/(?:www\.)?(?:drstanfield|microvitamin)\.com\/products\/[a-z0-9-]+\/?\)/i;
const SENTENCE_END = /[.!?](?:\*\*?|\))?\s+/g;
// "Third-party tested" for MicroVitamin or Sleep by Dr Brad is a US-only claim, even in disclosures.
const VIEW = String.raw`Brad['\u2019]s (?:own )?view`;
const POINTER_PAREN = new RegExp(String.raw`\s*\((?:see\s+)?(?:the\s+)?(?:Current view|${VIEW})(?:\s+(?:above|below))?\)`, 'g');
const IN = String.raw`(?:[^.!?]|[.!?](?!\s|$))*`;
const POINTER_CLAUSE = new RegExp(String.raw`;\s*(?:[^;.!?]|[.!?](?!\s|$))*\bCurrent view\b(?:[^;.!?]|[.!?](?!\s|$))*([.!?])(?=\s|$)`, 'g');
const DROP_SENTENCE = new RegExp(String.raw`(?:^|(?<=[.!?])\s+(?!\s))(?!Disclosure:)${IN}(?:\b(?:Current view|MicroVitamin)\b|${VIEW} (?:above|below)\b)${IN}[.!?](?=\s|$)`, 'g');
const US_ONLY = new RegExp(String.raw`(?:^|(?<=[.!?])\s+(?!\s))${IN}\bthird(?:-|\s+)party\s+tested\b${IN}[.!?](?=\s|$)`, 'gi');
const dropPointers = (text) =>
  text.replace(POINTER_PAREN, '').replace(POINTER_CLAUSE, '$1').replace(DROP_SENTENCE, '')
    .replace(US_ONLY, (m) => (/\bMicroVitamin\b|\bSleep\s+by\s+Dr\s+Brad\b/.test(m) ? '' : m));

const PRODUCT_WORD = /\bMicroVitamin|\bSleep by Dr Brad|\bBrad\b|drstanfield\.com\/products|\bcapsules?\b|\bpowder\b|\bscoops?\b|\bformula(?:tion)?s?\b|\bv\d|\bversion \d/i;
const LIMITS = /\b(?:not|never) (?:been |yet )?(?:tested|shown|proven|studied|established|confirmed)\b|\bnot an? (?:[\w-]+ )*?(?:trial|study)\b|\bno (?:clear |good |human |direct |randomi[sz]ed )*(?:trials?|evidence|studies|benefit|data)\b|\b(?:unclear|uncertain|unknown|untested|limited evidence|though|although|however)\b/i;
const LEANS_BACK = /^(?:\*\*)?(?:It|Its|They|Their|Them|This|That|These|Those|Either|Both|Neither|Each|Such|Here|Until|Instead|Also|So|In (?:them|it|this|that))\b/;
const caveatsOf = (dropped) =>
  dropped.split(/(?<=[.!?](?:\*\*?|\))?)\s+/).slice(1).map((x) => x.trim()).filter((x) => LIMITS.test(x) && !PRODUCT_WORD.test(x) && !LEANS_BACK.test(x));

const ITEM = /^\s*(?:[-*]|\d+\.)\s+/;
const MARK = /^\s*(?:[-*]|\d+\.)\s*/;

export function stripForCommerce(body) {
  const kept = [];
  const stripped = [];
  const stack = [];
  const lines = body.split('\n');
  let skip = 0;
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      i++;
      const level = Math.max(2, h[1].length);
      const text = h[2].trim();
      if (skip && level > skip) { stripped[stripped.length - 1].text.push(line); continue; }
      skip = 0;
      const path = pushPath(stack, { level, text });
      if (COMMERCE_DROP_HEADING.test(text.replace(/^\s*\d+(?:\.\d+)*\.?\s+/, ''))) {
        skip = level;
        stripped.push({ kind: 'section', heading: path.map((x) => x.text), text: [] });
        continue;
      }
      kept.push(line);
      continue;
    }
    if (skip) { if (line.trim()) stripped[stripped.length - 1].text.push(line); i++; continue; }
    if (!line.trim() || line.startsWith('|') || /^\s*(-{3,}|\*{3,})\s*$/.test(line)) { kept.push(line); i++; continue; }
    const block = [lines[i++]];
    if (ITEM.test(line)) while (i < lines.length && !ITEM.test(lines[i]) && /^\s+\S/.test(lines[i])) block.push(lines[i++]);
    else if (line.startsWith('>')) while (i < lines.length && lines[i].startsWith('>')) block.push(lines[i++]);
    else while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\||>|[-*]\s|\d+\.\s)/.test(lines[i])) block.push(lines[i++]);
    const text = block.join('\n');
    const heading = stack.map((x) => x.text);
    const link = text.match(PRODUCT_LINK);
    if (!link) {
      const cleaned = dropPointers(text);
      if (cleaned === text) { kept.push(text); continue; }
      stripped.push({ kind: 'phrase', heading, text: [text], kept: cleaned });
      if (/\S/.test(cleaned.replace(MARK, ''))) kept.push(cleaned);
      continue;
    }
    let cut = 0;
    for (const m of text.slice(0, link.index).matchAll(SENTENCE_END)) cut = m.index + m[0].length;
    const whole = !/\S/.test(text.slice(0, cut).replace(MARK, ''));
    const dropped = text.slice(whole ? 0 : cut);
    const caveats = caveatsOf(dropped);
    stripped.push({ kind: whole ? 'paragraph' : 'sentences', heading, text: [dropped], caveats });
    const rest = [whole ? (text.match(MARK)?.[0] ?? '').trimEnd() : text.slice(0, cut).trimEnd(), ...caveats].filter(Boolean).join(' ');
    const cleaned = dropPointers(rest);
    if (/\S/.test(cleaned.replace(MARK, ''))) kept.push(cleaned);
  }
  return { body: kept.join('\n'), stripped: stripped.map((x) => ({ ...x, text: x.text.join('\n') })) };
}

export function buildMasterHtml(md, { store, liveHtml, callouts }) {
  if (store !== 'edu' && store !== 'commerce') throw new Error('--store edu|commerce is required');
  // Use the current body on the same store. The master lacks the live theme markers.
  if (typeof liveHtml !== 'string') throw new Error('--live <current body> is required: every theme marker in it must be carried');
  const { meta, body: master } = splitMaster(md);
  const { body, stripped } = store === 'commerce' ? stripForCommerce(master) : { body: master, stripped: [] };
  const blocks = renderBlocks(body, { store });
  wrapSections(blocks);
  // `roadmap-embed` renders nothing on the drstanfield.com theme. It only marks a position.
  const { carried, dropped } = extractCarried(liveHtml, store);
  if (store === 'commerce') {
    // Count visible text so markup or an entity cannot hide a card.
    const live = (textOf(liveHtml).match(CALLOUT_TEXT) ?? []).length;
    // Never carry live commerce callouts. Their text holds old product claims.
    const handles = handlesOf(meta);
    if (live && !callouts) throw new Error(`the live body has ${live} product callout(s), whose old text is not carried: pass --callouts <json> with the card text Brad approved`);
    const approved = (callouts ?? []).filter((c) => handles.includes(c.handle));
    if (approved.length < live) throw new Error(`the live body has ${live} product callout(s) but --callouts approves ${approved.length} for ${handles.join(' / ')}`);
    for (const c of approved) {
      if (!Array.isArray(c.heading) || !c.heading.length || !c.heading.every((t) => typeof t === 'string')) throw new Error(`approved callout for ${c.handle} needs a heading path: [parent heading..., heading]`);
      carried.push({ kind: 'callout', path: c.heading.map((t) => ({ key: headingKey(t), text: t })), html: renderCallout(c) });
    }
  } else if (callouts) {
    throw new Error('--callouts is for commerce builds only');
  }
  const { html, unplaced, fallbacks } = placeCarried(blocks, carried);
  return { meta, html: `${MASTER_CSS}${toc(blocks)}${html}\n`, carried, dropped, unplaced, fallbacks, stripped };
}

function main(argv) {
  const arg = (k) => { const i = argv.indexOf(k); return i === -1 ? undefined : argv[i + 1]; };
  const mdPath = argv.find((a) => a.endsWith('.md'));
  const store = arg('--store');
  const out = arg('--out');
  const live = arg('--live');
  if (!mdPath || !store || !live) {
    console.error('Usage: build-master-html.mjs <master.md> --store edu|commerce --live current.html [--callouts approved.json] [--out file]');
    process.exit(1);
  }
  const calloutsPath = arg('--callouts');
  let result;
  try {
    result = buildMasterHtml(readFileSync(mdPath, 'utf8'), {
      store,
      liveHtml: readFileSync(live, 'utf8'),
      callouts: calloutsPath ? JSON.parse(readFileSync(calloutsPath, 'utf8')) : undefined,
    });
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    process.exit(1);
  }
  const { meta, html, carried, dropped, unplaced, fallbacks, stripped } = result;
  for (const x of stripped) console.error(`stripped ${x.kind} under "${x.heading.join(' > ')}": ${x.text.slice(0, 80).replace(/\n/g, ' ')}`);
  for (const c of carried) console.error(`carried ${c.kind} after "${pathText(c.path)}"`);
  const handle = basename(mdPath, '.md');
  for (const c of fallbacks) console.error(`FALLBACK ${handle} ${c.kind}: live "${pathText(c.path)}" -> ${c.placed}`);
  for (const c of dropped) console.error(`dropped ${c.kind}: the ${store} theme renders it as nothing`);
  if (unplaced.length) {
    for (const c of unplaced) console.error(`UNPLACED ${c.kind}: ${c.reason}`);
    process.exit(1);
  }
  if (out) {
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, html);
    console.error(`wrote ${out} (${html.length} bytes) for ${store}: ${meta.title}`);
  } else {
    process.stdout.write(html);
  }
}

// Node gives import.meta.url as the real path and argv[1] as typed.
const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
