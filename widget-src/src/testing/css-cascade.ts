// Only top-level rules and top-level @media. No inheritance, var() resolution or computed values.
// Only physical padding and margin sides expand. Other conflicts outside `unmodelled` go unchecked.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export interface Rule { selectors: string[]; media: string | null; body: string; order: number }

export function parseRules(source: string): Rule[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Rule[] = [];
  const block = (from: number): number => {
    let depth = 0;
    let quote: string | null = null;
    for (let i = from; i < css.length; i++) {
      const ch = css[i];
      if (quote) { if (ch === quote && css[i - 1] !== '\\') quote = null; continue; }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) return i + 1;
    }
    throw new Error('unbalanced braces in styles.css');
  };
  const walk = (start: number, end: number, media: string | null) => {
    let i = start;
    while (i < end) {
      const open = css.indexOf('{', i);
      if (open === -1 || open >= end) break;
      const prelude = css.slice(i, open).trim();
      const close = block(open);
      if (prelude.startsWith('@media')) {
        if (media) throw new Error(`nested @media: ${prelude}`);
        walk(open + 1, close - 1, prelude.slice('@media'.length).trim());
      } else if (!prelude.startsWith('@')) {
        rules.push({ selectors: splitTop(prelude, /,/), media, body: css.slice(open + 1, close - 1), order: rules.length });
      }
      i = close;
    }
  };
  walk(0, css.length, null);
  return rules;
}

/** Defaults to a touch screen (hover: none, pointer: coarse). `states` supplies pseudo-classes jsdom cannot hold. */
export interface Screen { width: number; hover?: boolean; print?: boolean; states?: Array<[Element, string[]]> }

export function focusOn(el: Element): Array<[Element, string[]]> {
  const states: Array<[Element, string[]]> = [[el, [':focus', ':focus-visible', ':focus-within']]];
  for (let up = el.parentElement; up; up = up.parentElement) states.push([up, [':focus-within']]);
  return states;
}

export function mediaApplies(query: string, width: number, hover = false, print = false): boolean {
  return query.split(',').some(alternative => alternative.trim().split(/\s+and\s+/).every(part => {
    const feature = /^\(\s*([\w-]+)\s*:\s*([^)]+?)\s*\)$/.exec(part.trim());
    if (!feature) {
      if (part.trim() === 'print') return print;
      if (part.trim() === 'screen') return !print;
      throw new Error(`media part not understood: ${part}`);
    }
    const [, name, value] = feature;
    if (name === 'max-width') return width <= parseFloat(value);
    if (name === 'min-width') return width >= parseFloat(value);
    if (name === 'hover') return value === (hover ? 'hover' : 'none');
    if (name === 'pointer') return value === (hover ? 'fine' : 'coarse');
    if (name === 'prefers-reduced-motion') return value === 'no-preference';
    throw new Error(`media feature not understood: ${part}`);
  }));
}

// [ids, classes + attributes + pseudo-classes, types]
export function specificity(selector: string): [number, number, number] {
  let s = selector.replace(/\[[^\]]*\]/g, '[]');
  const total: [number, number, number] = [0, 0, 0];
  const fn = /:(is|not|has|where)\(([^()]*)\)/;
  for (let m = fn.exec(s); m; m = fn.exec(s)) {
    if (m[1] !== 'where') {
      const inner = m[2].split(',').map(specificity).sort(compare).at(-1)!;
      inner.forEach((n, k) => { total[k] += n; });
    }
    s = s.replace(m[0], '');
  }
  total[0] += (s.match(/#[\w-]+/g) ?? []).length;
  total[1] += (s.match(/\.[\w-]+|\[\]|:[\w-]+/g) ?? []).length;
  total[2] += (s.replace(/[.#:][\w-]+|\[\]/g, ' ').match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
  return total;
}

export function compare(a: [number, number, number], b: [number, number, number]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function splitTop(text: string, sep: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === quote && text[i - 1] !== '\\') quote = null; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0 && sep.test(ch)) { parts.push(text.slice(from, i)); from = i + 1; }
  }
  parts.push(text.slice(from));
  return parts.map(p => p.trim()).filter(Boolean);
}

const BOX = /^(padding|margin)-(top|right|bottom|left)$/;
type Side = 'top' | 'right' | 'bottom' | 'left';
function sideOf(shorthand: string, side: Side): string {
  const v = splitTop(shorthand, /\s/);
  const [top, right = top, bottom = top, left = right] = v;
  return { top, right, bottom, left }[side];
}

interface Decl { name: string; value: string; important: boolean }

function parseBody(body: string): Decl[] {
  const out: Decl[] = [];
  for (const decl of splitTop(body, /;/)) {
    const colon = decl.indexOf(':');
    if (colon === -1) continue;
    let value = decl.slice(colon + 1).trim().replace(/\s+/g, ' ');
    const important = /!\s*important$/.test(value);
    if (important) value = value.replace(/\s*!\s*important$/, '');
    out.push({ name: decl.slice(0, colon).trim().toLowerCase(), value, important });
  }
  return out;
}

function unmodelled(property: string): string[] {
  const box = BOX.exec(property);
  if (box) {
    const [, kind, side] = box;
    const axis = side === 'top' || side === 'bottom' ? 'block' : 'inline';
    return [`${kind}-${axis}`, `${kind}-${axis}-start`, `${kind}-${axis}-end`];
  }
  if (property === 'padding' || property === 'margin') {
    return ['top', 'right', 'bottom', 'left', 'block', 'inline', 'block-start', 'block-end', 'inline-start', 'inline-end'].map(p => `${property}-${p}`);
  }
  if (['top', 'right', 'bottom', 'left'].includes(property)) {
    return ['inset', ['top', 'bottom'].includes(property) ? 'inset-block' : 'inset-inline'];
  }
  if (property === 'inset') return ['top', 'right', 'bottom', 'left', 'inset-block', 'inset-inline'];
  if (property === 'background') return ['background-color', 'background-image'];
  if (property === 'background-color' || property === 'background-image') return ['background'];
  if (property === 'text-decoration') return ['text-decoration-line', 'text-decoration-style', 'text-decoration-color'];
  if (['text-decoration-line', 'text-decoration-style', 'text-decoration-color'].includes(property)) return ['text-decoration'];
  if (property === 'font-size') return ['font'];
  if (property === 'font') return ['font-size'];
  if (property === 'grid-template-columns') return ['grid-template', 'grid'];
  const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(c => `border-${c}-radius`);
  if (property === 'border-radius') return corners;
  if (corners.includes(property)) return ['border-radius'];
  return [];
}

function replacePseudo(selector: string, pseudo: string, replacement: string): string {
  const escaped = pseudo.replace(/[^\w-]/g, ch => `\\${ch}`);
  return selector.replace(new RegExp(`${escaped}(?![\\w-])`, 'g'), replacement);
}

export function withImports(path: string): string {
  return readFileSync(path, 'utf8').replace(/@import\s+['"]([^'"]+)['"]\s*;/g, (_, file: string) => withImports(resolve(dirname(path), file)));
}

export const STYLES = parseRules(withImports(resolve(__dirname, '../styles.css')));

// Source order is the position in `rules`, regardless of Rule.order.
export function cascaded(el: Element, property: string, screen: number | Screen, rules: Rule[] = STYLES): string | undefined {
  const { width, hover = false, print = false, states = [] } = typeof screen === 'number' ? { width: screen } : screen;
  const marker = (pseudo: string) => `data-css-state-${pseudo.slice(1)}`;
  const pseudos = [...new Set(states.flatMap(([, list]) => list))];
  const asMatched = (sel: string) => pseudos.reduce((s, pseudo) => replacePseudo(s, pseudo, `[${marker(pseudo)}]`), sel);
  const box = BOX.exec(property);
  const siblings = unmodelled(property);
  let best: { important: boolean; spec: [number, number, number]; order: number; value: string } | null = null;
  for (const [holder, list] of states) for (const pseudo of list) holder.setAttribute(marker(pseudo), '');
  try {
    for (const [order, rule] of rules.entries()) {
      if (rule.media && !mediaApplies(rule.media, width, hover, print)) continue;
      const body = parseBody(rule.body);
      const decls = body.flatMap(d => d.name === property ? [d]
        : box && d.name === box[1] ? [{ ...d, value: sideOf(d.value, box[2] as Side) }] : []);
      const sibling = body.find(d => siblings.includes(d.name));
      if (decls.length === 0 && !sibling) continue;
      const matching = rule.selectors.filter(sel => !sel.includes('::') && el.matches(asMatched(sel)));
      if (matching.length === 0) continue;
      if (sibling) throw new Error(`css-cascade does not model ${sibling.name} beside ${property}: rule ${rule.selectors.join(', ')}`);
      const decl = decls.filter(d => d.important).at(-1) ?? decls.at(-1)!;
      const candidate = { important: decl.important, spec: matching.map(specificity).sort(compare).at(-1)!, order, value: decl.value };
      const wins = !best
        || (candidate.important !== best.important ? candidate.important
          : compare(candidate.spec, best.spec) !== 0 ? compare(candidate.spec, best.spec) > 0
          : candidate.order > best.order);
      if (wins) best = candidate;
    }
  } finally {
    for (const [holder, list] of states) for (const pseudo of list) holder.removeAttribute(marker(pseudo));
  }
  return best?.value;
}

// Use "a b" for a div or "tag|a b" for another tag. The last element is innermost.
export function nest(...classLists: string[]): HTMLElement {
  let parent: HTMLElement = document.body;
  classLists.forEach(cls => {
    const [tag, classes] = cls.includes('|') ? cls.split('|') : ['div', cls];
    const child = document.createElement(tag);
    child.className = classes;
    parent = parent.appendChild(child);
  });
  return parent;
}
