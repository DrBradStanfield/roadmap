import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect } from 'vitest';

type Def = Record<string, unknown> & { type: string };
export interface Schema { _zod: { def: object }; safeParse(v: unknown, p?: object): { success: boolean; data?: unknown; error?: { issues: unknown[] } } }
export interface Target {
  seeds: () => unknown[];
  /** `asked` is an app that asks for rows older apps do not draw. Only a target with `asks` gets it. */
  run: (input: unknown, asked: boolean) => unknown | Promise<unknown>;
  asks?: true;
  schema?: Schema;
  /** Fields that need no input: the end of the path the check prints, and the reason. */
  untried?: Record<string, string>;
  /** For a schema whose keys are a function's arguments by position. */
  argNames?: readonly string[];
}

const TAG = '$golden';
// Uses defineProperty so `__proto__` is set as an own data key instead of mutating the prototype.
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

type Issue = { code?: string; path?: PropertyKey[]; message?: string };
const issueLines = (issues: unknown[]) => (issues as Issue[]).map((i) => `${i.code}@${(i.path ?? []).map(String).join('.')}: ${i.message}`);
export function parseResult(r: { success: boolean; data?: unknown; error?: { issues: unknown[] } }): string {
  if (r.success) return `ok ${kept(r.data)}`;
  const issues = r.error?.issues ?? [];
  return `refused #${hash(text(issues))} ${JSON.stringify(issueLines(issues))}`;
}
// Omits error class name because Zod classic throws ZodError while mini throws $ZodError.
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

const STRINGS = ['2026-01-15', 'abc', 'medium', 'Test name', '2026-01-15T10:00:00.000Z', 'a', '123', 'https://example.com/x', '', 'ferritin', 'mg/L'];
const NUMBERS = [1, 5, 50, 100, 0, 0.5, 2, 10, 1000, 1971, 120, 3.5, 7, 2026, -1];
const defOf = (s: Schema) => s._zod.def as Def;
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

/** The schema inside `optional` and the other wrappers. */
function bare(s: Schema): Schema {
  const d = defOf(s);
  if (['optional', 'nullable', 'default', 'prefault', 'catch', 'nonoptional', 'readonly'].includes(d.type)) return bare(d.innerType as Schema);
  // Zod preprocess pipes have a transform in `in` and validate with `out`.
  if (d.type === 'pipe') return bare((defOf(d.in as Schema).type === 'transform' ? d.out : d.in) as Schema);
  return s;
}
function schemaAt(s: Schema | undefined, value: unknown, path: Array<string | number>): Schema | undefined {
  let node = s;
  for (let i = 0; node && i <= path.length; i++) {
    for (node = bare(node); defOf(node).type === 'union'; node = bare(node)) {
      const at = valueAt(value, path.slice(0, i)), options = defOf(node).options as Schema[];
      node = options.find((o) => accepts(o, at)) ?? options[0];
    }
    if (i === path.length) return node;
    const d = node._zod.def as Def, k = path[i];
    node = d.type === 'object' ? (d.shape as Record<string, Schema>)[k] : d.type === 'array' ? (d.element as Schema) : d.type === 'record' ? (d.valueType as Schema) : undefined;
  }
  return undefined;
}
const valueAt = (v: unknown, path: Array<string | number>) => path.reduce<unknown>((o, k) => (o as Record<string | number, unknown> | undefined)?.[k], v);
function checkDefs(s: Schema): Array<Record<string, unknown>> {
  const d = s._zod.def as Def & { checks?: Schema[] };
  return [d, ...(d.checks ?? []).map((c) => c._zod.def as Def)];
}
const ODD_NUMBERS: Array<[string, unknown]> = [['-inf', -Infinity], ['-0', -0], ['1e21', 1e21]];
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

/** One place in one accepted input. */
interface Spot { root: unknown; at: string[]; v: unknown }
/** A field, a union arm or an array's item that no accepted input holds. */
interface Gap { path: string; schema: Schema; spots: Spot[]; node: Schema; part: string }
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
function armOf(s: Schema): { name: string; tags: (v: unknown) => boolean } {
  const d = defOf(s), fields = Object.entries((d.shape ?? {}) as Record<string, Schema>), tag = fields.find(([, v]) => defOf(v).type === 'literal');
  if (!tag) return { name: fields[0]?.[0] ?? String((d.values as unknown[] | undefined)?.[0] ?? d.type), tags: () => false };
  return { name: `${tag[0]}=${String((defOf(tag[1]).values as unknown[])[0])}`, tags: (v) => isPlain(v) && accepts(tag[1], v[tag[0]]) };
}
/** What `schema` knows and no spot holds. What is inside a gap is looked at once it is tried. A schema used in several places is tried in one.
 * It does not see a new member of a fixed set, or a rule inside a refinement or a transform. */
function gapsOf({ schema: top, argNames }: Target, accepted: Spot[]): Gap[] {
  const held = new Map<Schema, Set<string>>(), gaps: Gap[] = [];
  const mark = (node: Schema, part: string) => { const parts = held.get(node) ?? new Set(); const had = parts.has(part); held.set(node, parts.add(part)); return had; };
  const walk = (schema: Schema, spots: Spot[], path: string) => {
    const node = bare(schema), d = defOf(node);
    const look = (part: string, sub: Schema, within: Spot[], beside: Spot[]) => {
      if (within.length) { mark(node, part); walk(sub, within, path + part); } else gaps.push({ path: path + part, schema: sub, spots: beside, node, part });
    };
    const inside = (k: string) => spots.flatMap(({ root, at, v }): Spot[] => (Object.keys(Object(v)).includes(k) ? [{ root, at: [...at, k], v: (v as Record<string, unknown>)[k] }] : []));
    if (d.type === 'union') {
      const arms = (d.options as Schema[]).map(bare), named = arms.map(armOf);
      arms.forEach((arm, i) => {
        const { name, tags } = named[i], nth = named.slice(0, i).filter((n) => n.name === name).length;
        // An app's event can lack a field that the engine adds, so its tag alone names the arm.
        look(`[${name}${nth ? ` ${nth + 1}` : ''}]`, arm, spots.filter(({ v }) => accepts(arm, v) || (!accepts(node, v) && tags(v))), spots);
      });
    } else if (d.type === 'object') {
      for (const [k, sub] of Object.entries(d.shape as Record<string, Schema>)) {
        look(`${path ? '.' : ''}${argNames && !path ? argNames[Number(k)] : k}`, sub, inside(k).filter(({ v }) => accepts(bare(sub), v)), spots.filter(({ v }) => isPlain(v)).map((s) => ({ ...s, at: [...s.at, k] })));
      }
    } else if (d.type === 'array' || d.type === 'record') {
      const item = (d.element ?? d.valueType) as Schema;
      look('[]', item, [...new Set(spots.flatMap(({ v }) => Object.keys(Object(v))))].flatMap(inside).filter(({ v }) => accepts(item, v)), spots.map((s) => ({ ...s, at: [...s.at, '0'] })));
    } else if (['tuple', 'intersection', 'lazy', 'map', 'set'].includes(d.type)) throw new Error(`gapsOf in zod-golden.test-helpers.ts cannot look into ${d.type} at ${path}. Teach it that type.`);
  };
  if (top) walk(top, accepted, '');
  return gaps.filter(({ node, part }) => !mark(node, part));
}
/** Each limit and a step past it, else a value of the wrong kind or outside the set. For the field and for each field in it. */
function besides(s: Schema, right: unknown): Array<[string, unknown]> {
  if (right && typeof right === 'object') {
    return Object.entries(right).flatMap(([k, v]) => {
      const sub = schemaAt(s, right, [k]), isTag = sub && typeof v === 'string' && defOf(sub).type === 'literal';
      return sub && !isTag ? besides(sub, v).map(([name, x]): [string, unknown] => [`${k}.${name}`, mutate(right, [k], x)]) : [];
    });
  }
  const limits = edgeValues(bare(s), right).filter(([name]) => /(less_than[\d.]+(\+1(e-9)?)?|greater_than[\d.]+(-1(e-9)?)?|@\d+)$/.test(name));
  return limits.length ? limits : [['wrong', typeof right === 'boolean' ? !right : 'not-in-the-set'], ['wrong', 1]].filter(([, x]) => !accepts(s, x)).slice(0, 1) as Array<[string, unknown]>;
}

// Replay fixed mutations of saved seeds and reuse saved edge inputs. Do not regenerate either on read.
// ZOD_GOLDEN_WRITE=add puts cases for what no saved input tries before the saved `edges`, and stops if a saved answer changed.
// ZOD_GOLDEN_WRITE=1 keeps every saved input too, and saves today's answers.
const ASKED = 'asked ';
type Golden = Record<string, { edges: string[]; edgeResults: string[]; seeds: string[]; results: string[] }>;
export async function checkGolden(file: string, targets: Record<string, Target>): Promise<void> {
  const mode = process.env.ZOD_GOLDEN_WRITE;
  if (mode && process.env.CI) throw new Error('ZOD_GOLDEN_WRITE rewrites the golden: never under CI, where it would pass whatever the schemas do.');
  const golden: Golden = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  if (mode !== '1') expect(Object.keys(golden).filter((name) => !(name in targets)), 'entries that the test no longer has').toEqual([]);
  const next: Golden = {}, changed: string[] = [], untried: string[] = [], unneeded: string[] = [];
  for (const [name, target] of Object.entries(targets)) {
    const old = golden[name];
    if (!old && !mode) { untried.push(`${name}: every field`); continue; }
    const seeds = old?.seeds ?? target.seeds().map(text);
    const read = (s: string) => decode(JSON.parse(s));
    const edges = old?.edges ?? edgeCases(seeds.map(read), target.schema).map(([label, input]) => JSON.stringify([label, encode(input)]));
    const accepted: Spot[] = [];
    const answer = async (label: string, input: unknown) => {
      const result = String(await target.run(input, label.startsWith(ASKED)));
      if (/^(ok|returned) /.test(result)) accepted.push({ root: input, at: [], v: input });
      return `${label} ${result}`;
    };
    const results: string[] = [], edgeResults: string[] = [];
    for (const [label, input] of cases(seeds.map(read))) results.push(await answer(label, input));
    for (const [label, input] of edges.map((e) => JSON.parse(e) as [string, unknown])) edgeResults.push(await answer(label, decode(input)));
    if (old && mode !== '1') {
      const was = [...old.results, ...old.edgeResults], now = [...results, ...edgeResults];
      if (now.length !== was.length) changed.push(`${name}: ${was.length} saved answers, ${now.length} now`);
      changed.push(...now.flatMap((r, i) => (r === was[i] ? [] : [`${name}: ${r}\n      it was: ${was[i]}`])).slice(0, 5));
    }
    const listed = Object.keys(target.untried ?? {}), seen = new Set<string>();
    const open = () => gapsOf(target, accepted).filter(({ path }) => !listed.some((end) => path.endsWith(end)));
    for (let gap: Gap | undefined; mode && (gap = open().find(({ path }) => !seen.has(path)));) {
      const { path, schema, spots } = gap, put = ({ root, at }: Spot, x: unknown) => (at.length ? mutate(root, at, x) : x);
      seen.add(path);
      // Some functions answer a refused input too, so an input that the schema accepts goes first, then the shortest.
      const rank = (x: unknown) => (accepts(target.schema as Schema, x) ? 0 : 1e9) + text(x).length;
      const tries = [sample(schema), sample(schema, 0, false)].filter((right) => accepts(schema, right))
        .flatMap((right) => spots.map((spot) => ({ spot, right, rank: rank(put(spot, right)) })).sort((a, b) => a.rank - b.rank).slice(0, 20));
      search: for (const asked of target.asks ? ['', ASKED] : ['']) for (const { spot, right } of tries) {
        const before = accepted.length;
        await answer(asked, put(spot, right));
        if (accepted.length === before) continue;
        const added = [['right', right], ...besides(schema, right)].map(([label, x]) => [`${asked}${path}:${label}`, put(spot, x)] as const);
        edges.unshift(...added.map(([label, input]) => JSON.stringify([label, encode(input)])));
        edgeResults.unshift(...await Promise.all(added.map(([label, input]) => answer(label, input))));
        break search;
      }
    }
    untried.push(...open().map(({ path }) => `${name}: ${path}`));
    unneeded.push(...listed.filter((end) => !gapsOf(target, accepted).some(({ path }) => path.endsWith(end))).map((end) => `${name}: ${end}`));
    next[name] = { edges, edgeResults, seeds, results };
  }
  if (mode && !changed.length) writeFileSync(file, `${JSON.stringify(next, null, 1)}\n`);
  const test = relative(process.cwd(), String(expect.getState().testPath));
  const list = (xs: string[]) => xs.map((x) => `    ${x}`).join('\n');
  const faults = [
    changed.length && `Saved inputs get another answer now:\n${list(changed)}\n  Repair the schema. If the change is meant, the top of packages/health-core/src/zod-golden.test.ts says how to save it.`,
    untried.length && `No saved input tries these fields:\n${list(untried)}\n${changed.length ? '  Settle the changed answers first. Saving them adds an input for each of these too.'
      : `  ${mode ? 'None could be built. Add a value that the field takes to STRINGS or NUMBERS in packages/health-core/src/zod-golden.test-helpers.ts, then' : 'To add an input for each,'} run this and commit the golden:
  ZOD_GOLDEN_WRITE=add npx vitest run ${test}
  If a field needs no input, add the end of its path and the reason to \`untried\` of that target in ${test}.`}`,
  ].filter(Boolean);
  if (faults.length) throw new Error(faults.join('\n'));
  expect(unneeded, `take these out of \`untried\` in ${test}: each is tried or gone`).toEqual([]);
}
