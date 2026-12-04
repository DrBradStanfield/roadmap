// A golden of what each schema at a parse boundary accepts, refuses and returns, so a change of
// the schema library's build (classic to mini) can be shown to change none of it. Each target's
// seeds are written once (ZOD_GOLDEN_WRITE=1) and then frozen in the golden file; the cases are
// derived from the seeds alone (every path, a fixed set of mutations), so later runs replay
// exactly the same inputs. A refusal keeps its issues' code, path and message text, plus a hash
// of every issue field; an accepted value keeps its output, hashed when long. Edge cases (each
// bound from the schema's own checks and its neighbours, odd numbers, `__proto__` and
// `constructor` keys) are added beside them, their inputs frozen in the golden too.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect } from 'vitest';

type Def = Record<string, unknown> & { type: string };
/** Any schema of either build: both read their definition from `_zod.def` (zod's shared core). */
export interface Schema { _zod: { def: object }; safeParse(v: unknown, p?: object): { success: boolean; data?: unknown; error?: { issues: unknown[] } } }
/** `schema`: the schema the run parses with, when the target has one, for its edge cases. */
export interface Target { seeds: () => unknown[]; run: (input: unknown) => unknown | Promise<unknown>; schema?: Schema }

// --- encoding: JSON plus the values JSON cannot hold ------------------------------------------
const TAG = '$golden';
/** An own key set as data: `__proto__` assigned plainly would set the prototype instead. */
const own = (o: Record<string, unknown>, k: string, v: unknown) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
export function encode(v: unknown): unknown {
  if (v === undefined) return { [TAG]: 'undefined' };
  if (Object.is(v, -0)) return { [TAG]: '-0' };
  if (typeof v === 'number' && !Number.isFinite(v)) return { [TAG]: String(v) };
  if (typeof v === 'function') return { [TAG]: 'function' };
  if (typeof v === 'bigint') return { [TAG]: 'bigint', v: String(v) };
  if (v instanceof Date) return { [TAG]: 'date', v: Number.isNaN(v.getTime()) ? 'invalid' : v.toISOString() };
  if (Object.prototype.toString.call(v) === '[object ArrayBuffer]') return { [TAG]: 'bytes', v: (v as ArrayBuffer).byteLength };
  if (Array.isArray(v)) return Array.from(v, encode);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) own(out, k, encode((v as Record<string, unknown>)[k]));
    return out;
  }
  return v;
}
export function decode(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o[TAG] === 'string') {
      switch (o[TAG]) {
        case 'undefined': return undefined;
        case 'NaN': return NaN;
        case 'Infinity': return Infinity;
        case '-Infinity': return -Infinity;
        case '-0': return -0;
        case 'function': return () => 'called';
        case 'bigint': return BigInt(o.v as string);
        case 'date': return new Date(o.v === 'invalid' ? NaN : (o.v as string));
        case 'bytes': return new ArrayBuffer(o.v as number);
      }
    }
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o)) own(out, k, decode(o[k]));
    return out;
  }
  return v;
}
const text = (v: unknown) => JSON.stringify(encode(v));
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const kept = (v: unknown) => { const s = text(v); return s.length <= 240 ? s : `#${hash(s)}`; };

// --- results ----------------------------------------------------------------------------------
type Issue = { code?: string; path?: PropertyKey[]; message?: string };
const issueLines = (issues: unknown[]) => (issues as Issue[]).map((i) => `${i.code}@${(i.path ?? []).map(String).join('.')}: ${i.message}`);
/** What a caller sees from one schema parse. */
export function parseResult(r: { success: boolean; data?: unknown; error?: { issues: unknown[] } }): string {
  if (r.success) return `ok ${kept(r.data)}`;
  const issues = r.error?.issues ?? [];
  return `refused #${hash(text(issues))} ${JSON.stringify(issueLines(issues))}`;
}
/** What a caller sees from a function: its return, or what it threw (the error's name is left out:
 *  classic names a thrown parse failure ZodError, mini $ZodError, and nothing branches on it). */
export async function callResult(fn: () => unknown): Promise<string> {
  try {
    return `returned ${kept(await fn())}`;
  } catch (e) {
    const issues = (e as { issues?: unknown }).issues;
    if (Array.isArray(issues)) return `threw-parse #${hash(String((e as Error).message))} ${JSON.stringify(issueLines(issues))}`;
    return `threw ${String((e as Error)?.message ?? e)}`;
  }
}
export const schemaTarget = (schema: Schema, params?: object): Target => ({
  schema,
  seeds: () => sampleSeeds(schema),
  run: (input) => parseResult(schema.safeParse(input, params)),
});

// --- seeds: a value per schema (one per top-level union option), built from the schema ----------
const STRINGS = ['2026-01-15', 'abc', 'medium', 'Test name', '2026-01-15T10:00:00.000Z', 'a', '123', 'https://example.com/x', ''];
const NUMBERS = [1, 5, 50, 100, 0, 0.5, 2, 10, 1000, 1971, 120, 3.5, 7, 2026, -1];
const accepts = (s: Schema, v: unknown) => { try { return s.safeParse(v).success; } catch { return false; } };
const first = (s: Schema, xs: unknown[]) => xs.find((x) => accepts(s, x)) ?? xs[0];

function sample(s: Schema, depth = 0, full = true): unknown {
  const def = s._zod.def as Def;
  const inner = (k: string) => def[k] as Schema;
  if (depth > 12) return undefined;
  switch (def.type) {
    case 'string': case 'template_literal': return first(s, STRINGS);
    case 'number': return first(s, NUMBERS);
    case 'boolean': return true;
    case 'bigint': return 1n;
    case 'null': return null;
    case 'undefined': case 'void': return undefined;
    case 'nan': return NaN;
    case 'date': return new Date('2026-01-15T00:00:00.000Z');
    case 'literal': return (def.values as unknown[])[0];
    case 'enum': return Object.values(def.entries as Record<string, unknown>)[0];
    case 'array': return [sample(inner('element'), depth + 1, full)];
    case 'tuple': return (def.items as Schema[]).map((i) => sample(i, depth + 1, full));
    case 'record': {
      const key = sample(inner('keyType'), depth + 1, full);
      return { [typeof key === 'string' && key ? key : 'k']: sample(inner('valueType'), depth + 1, full) };
    }
    case 'object': {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(def.shape as Record<string, Schema>)) {
        const optional = ['optional', 'default', 'prefault'].includes((v._zod.def as Def).type);
        if (optional && !full) continue;
        const value = sample(v, depth + 1, full);
        if (value !== undefined) out[k] = value;
      }
      return out;
    }
    case 'union': return first(s, (def.options as Schema[]).map((o) => sample(o, depth + 1, full)));
    case 'intersection': {
      const l = sample(inner('left'), depth + 1, full), r = sample(inner('right'), depth + 1, full);
      return l && r && typeof l === 'object' && typeof r === 'object' ? { ...l, ...r } : l;
    }
    case 'optional': case 'nullable': case 'default': case 'prefault': case 'catch': case 'nonoptional': case 'readonly': case 'success':
      return sample(inner('innerType'), depth + 1, full);
    case 'pipe': return sample(inner('in'), depth + 1, full);
    case 'lazy': return sample((def.getter as () => Schema)(), depth + 1, full);
    case 'custom': return first(s, [() => 'called', new ArrayBuffer(2), 'abc', 1, {}]);
    case 'transform': case 'unknown': case 'any': return 'abc';
    default: return undefined;
  }
}
/** A full seed (every optional key set) and a bare one; a union, a full seed per option (the delete mutations leave each optional key out). */
export function sampleSeeds(s: Schema): unknown[] {
  const def = s._zod.def as Def;
  const roots = def.type === 'union' ? (def.options as Schema[]) : [s];
  const out: unknown[] = [];
  for (const r of roots) for (const full of roots.length > 1 ? [true] : [true, false]) {
    const v = sample(r, 0, full);
    if (!out.some((o) => text(o) === text(v))) out.push(v);
  }
  return out;
}

// --- cases: every path of a seed, a fixed set of mutations ------------------------------------
const DELETE = Symbol('delete');
const EXTRA = Symbol('extra');
const NEAR: Array<[string, unknown]> = [['delete', DELETE], ['null', null], ['undefined', undefined], ['empty', ''], ['word', 'abc'],
  ['digits', '5'], ['zero', 0], ['minus', -1], ['half', 1.5], ['huge', 1e9], ['nan', NaN], ['inf', Infinity], ['true', true],
  ['array', []], ['object', {}], ['long', 'x'.repeat(300)], ['padded', '  abc  '], ['extra', EXTRA]];
const DEEP = NEAR.filter(([n]) => ['delete', 'null', 'word', 'zero', 'true', 'object', 'extra'].includes(n));
const WHOLE: Array<[string, unknown]> = [['undefined', undefined], ['null', null], ['string', 'abc'], ['number', 42], ['array', []], ['object', {}]];

function paths(v: unknown, at: Array<string | number> = [], out: Array<Array<string | number>> = []) {
  out.push(at);
  if (at.length >= 8) return out;
  if (Array.isArray(v)) v.slice(0, 5).forEach((item, i) => paths(item, [...at, i], out));
  else if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) for (const k of Object.keys(v)) paths((v as Record<string, unknown>)[k], [...at, k], out);
  return out;
}
const clone = (v: unknown): unknown => decode(encode(v));
function mutate(seed: unknown, path: Array<string | number>, m: unknown): unknown {
  const root = clone(seed);
  if (!path.length) return m === EXTRA && root && typeof root === 'object' && !Array.isArray(root) ? { ...root, __extra: 1 } : root;
  let parent = root as Record<string | number, unknown>;
  for (const k of path.slice(0, -1)) parent = parent[k] as Record<string | number, unknown>;
  const key = path[path.length - 1];
  if (m === DELETE) { if (Array.isArray(parent)) parent.splice(key as number, 1); else delete parent[key]; }
  else if (m === EXTRA) { const t = parent[key]; if (!t || typeof t !== 'object' || Array.isArray(t)) return undefined; parent[key] = { ...t, __extra: 1 }; }
  else parent[key] = clone(m);
  return root;
}
/** Every case of a target's seeds: label and input. */
export function cases(seeds: unknown[]): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  seeds.forEach((seed, i) => {
    out.push([`${i}/`, clone(seed)]);
    for (const p of paths(seed)) {
      if (!p.length) { out.push([`${i}/:extra`, mutate(seed, p, EXTRA)]); continue; }
      for (const [name, m] of p.length > 1 ? DEEP : NEAR) {
        const input = mutate(seed, p, m);
        if (m === EXTRA && input === undefined) continue;
        out.push([`${i}/${p.join('.')}:${name}`, input]);
      }
    }
  });
  for (const [name, v] of WHOLE) out.push([`whole:${name}`, v]);
  return out;
}

// --- edges: each bound from the schema's own checks, and its neighbours -----------------------
/** The schema that reads the value at `path` of `value`: wrappers peeled, a union's first option that takes it. */
function schemaAt(s: Schema | undefined, value: unknown, path: Array<string | number>): Schema | undefined {
  let node = s;
  for (let i = 0; node && i <= path.length; i++) {
    for (;;) {
      const d = node._zod.def as Def;
      if (['optional', 'nullable', 'default', 'prefault', 'catch', 'nonoptional', 'readonly'].includes(d.type)) node = d.innerType as Schema;
      // A preprocess (a transform first) hands the value to `out`; any other pipe reads it with `in`.
      else if (d.type === 'pipe') node = ((d.in as Schema)._zod.def as Def).type === 'transform' ? (d.out as Schema) : (d.in as Schema);
      else if (d.type === 'union') { const at = valueAt(value, path.slice(0, i)); node = (d.options as Schema[]).find((o) => accepts(o, at)) ?? (d.options as Schema[])[0]; }
      else break;
    }
    if (i === path.length) return node;
    const d = node._zod.def as Def, k = path[i];
    node = d.type === 'object' ? (d.shape as Record<string, Schema>)[k] : d.type === 'array' ? (d.element as Schema) : d.type === 'record' ? (d.valueType as Schema) : undefined;
  }
  return undefined;
}
const valueAt = (v: unknown, path: Array<string | number>) => path.reduce<unknown>((o, k) => (o as Record<string | number, unknown> | undefined)?.[k], v);
/** The check defs that bound the value, a format schema's own included. */
function checkDefs(s: Schema): Array<Record<string, unknown>> {
  const d = s._zod.def as Def & { checks?: Schema[] };
  return [d, ...(d.checks ?? []).map((c) => c._zod.def as Def)];
}
const ODD_NUMBERS: Array<[string, unknown]> = [['-inf', -Infinity], ['-0', -0], ['1e21', 1e21]];
/** The values to try at one path: each numeric bound v as v, v±1, v±1e-9; each length L as L-1, L, L+1. */
function edgeValues(s: Schema | undefined, value: unknown): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  const numeric = typeof value === 'number' || (s && (s._zod.def as Def).type === 'number');
  if (numeric) out.push(...ODD_NUMBERS);
  for (const c of s ? checkDefs(s) : []) {
    if ((c.check === 'greater_than' || c.check === 'less_than') && typeof c.value === 'number') {
      const v = c.value;
      for (const [n, x] of [['', v], ['-1', v - 1], ['+1', v + 1], ['-1e-9', v - 1e-9], ['+1e-9', v + 1e-9]] as Array<[string, number]>) out.push([`${c.check}${v}${n}`, x]);
    }
    const length = c.check === 'min_length' ? c.minimum : c.check === 'max_length' ? c.maximum : c.check === 'length_equals' ? c.length : undefined;
    if (typeof length === 'number' && length <= 100_000) {
      for (const L of [length - 1, length, length + 1].filter((n) => n >= 0)) {
        out.push([`${c.check}${length}@${L}`, Array.isArray(value) ? Array.from({ length: L }, () => clone(value[0] ?? null)) : 'x'.repeat(L)]);
      }
    }
  }
  return out;
}
/** Every edge case of a target's seeds: label and input. */
export function edgeCases(seeds: unknown[], schema?: Schema): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [];
  seeds.forEach((seed, i) => {
    for (const p of paths(seed)) {
      const v = valueAt(seed, p);
      for (const [name, x] of edgeValues(schemaAt(schema, seed, p), v)) out.push([`${i}/${p.join('.')}:${name}`, p.length ? mutate(seed, p, x) : clone(x)]);
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const key of ['__proto__', 'constructor']) {
          const root = clone(seed);
          own((p.length ? valueAt(root, p) : root) as Record<string, unknown>, key, 'abc');
          out.push([`${i}/${p.join('.')}:own-${key}`, root]);
        }
      }
    }
  });
  return out;
}

// --- the golden file --------------------------------------------------------------------------
// Seeds and edge inputs are kept as one line of JSON each, so the file reads as one result per line.
// The edges come first in each target, so adding them left the earlier lines as they were.
type Golden = Record<string, { edges: string[]; edgeResults: string[]; seeds: string[]; results: string[] }>;
/** Writes the golden (ZOD_GOLDEN_WRITE=1, never under CI) or checks every target against it. */
export async function checkGolden(file: string, targets: Record<string, Target>): Promise<void> {
  const writing = process.env.ZOD_GOLDEN_WRITE === '1';
  if (writing && process.env.CI) throw new Error('ZOD_GOLDEN_WRITE rewrites the golden: never under CI, where it would pass whatever the schemas do.');
  const golden: Golden = !writing && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  if (!writing) expect(Object.keys(golden).sort()).toEqual(Object.keys(targets).sort());
  const next: Golden = {};
  for (const [name, target] of Object.entries(targets)) {
    const seeds = writing ? target.seeds().map((s) => JSON.stringify(encode(s))) : golden[name].seeds;
    const read = (s: string) => decode(JSON.parse(s));
    const edges = writing ? edgeCases(seeds.map(read), target.schema).map(([label, input]) => JSON.stringify([label, encode(input)])) : golden[name].edges;
    const results: string[] = [];
    for (const [label, input] of cases(seeds.map(read))) results.push(`${label} ${await target.run(input)}`);
    const edgeResults: string[] = [];
    for (const [label, input] of edges.map((e) => JSON.parse(e) as [string, unknown])) edgeResults.push(`${label} ${await target.run(decode(input))}`);
    next[name] = { edges, edgeResults, seeds, results };
    if (!writing) {
      for (const [kind, now, was] of [['results', results, golden[name].results], ['edgeResults', edgeResults, golden[name].edgeResults]] as const) {
        const changed = now.filter((r, i) => r !== was[i]).slice(0, 5);
        expect({ target: name, kind, count: now.length, changed }).toEqual({ target: name, kind, count: was.length, changed: [] });
      }
    }
  }
  if (writing) writeFileSync(file, `${JSON.stringify(next, null, 1)}\n`);
}
