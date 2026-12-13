// Generates the bridge's JSON pair from contract.ts (I-2), and the neutral wire types both it and
// contract.schema.json read (contract-swift.ts). bridge-contract.json keeps its hand-set layout,
// since its bytes are the bridge id; bridge-optional.json is plain 2-space JSON.
import * as z from '../../packages/health-core/src/zod';
import { CONTRACT_ABOUT, DOORS, EVENTS, FAILURE, NATIVES, OPTIONAL_ABOUT, VALUES, type Arg, type Door } from './contract';
import { readerAnswers } from './contract-reader-answers';

const answers: Partial<Record<string, z.ZodMiniType>> = readerAnswers;
export const doors: [string, Door][] = Object.entries(DOORS).map(([name, door]) => {
  const result = answers[name];
  if (!result) return [name, door];
  if ('result' in door) throw new Error(`${name}: answer already declared`);
  return [name, { ...door, result, unhashedResult: true }];
});
const names = (args: readonly Arg[]) => args.map(([name]) => name);
const q = (value: unknown) => JSON.stringify(value);
const list = (items: readonly string[]) => `[${items.map(q).join(', ')}]`;
const entries = (rows: string[]) => rows.join(',\n');

/** A door's wire, neutral: its kind, whether it answers the failure envelope, its typed arguments
 *  and answer. `optional`: with bridge-optional.json's additions, which the hashed file leaves out. */
export function doorWire(door: Door, named: Map<string, Named>, optional: boolean) {
  const result = door.result && (optional || !door.unhashedResult) ? wireType(door.result, named) : undefined;
  return {
    kind: door.kind, ...(door.envelope && { envelope: true }), ...(optional && door.optionalDoor && { optionalDoor: true }),
    ...(optional && door.bytes && { bytes: true }),
    args: argFields(door.args, named), ...(optional && door.optionalArgs && { optionalArgs: argFields(door.optionalArgs, named) }),
    // A settle handle has no immediate result. Its answer comes from settledJson.
    ...(result && door.kind === 'settle' && { settled: { ...result, ...(metaOf(door.result!)?.wire === 'whole' && { whole: true as const }) } }),
    ...(optional && door.refusal && { refusal: wireType(door.refusal, named) }),
    ...(result && door.kind !== 'settle' && { result }),
  };
}

/** The types the contract doors' answers and the failure name (I-10), each in full: a type reached
 *  only through an optional field is among them, so a new named type moves the bridge id. */
function answerTypes(): Map<string, Named> {
  const named = new Map<string, Named>();
  wireType(FAILURE, named);
  for (const [, door] of doors) if (!door.optionalDoor && !door.unhashedResult && door.result) wireType(door.result, named);
  return new Map([...named].sort(([a], [b]) => a.localeCompare(b)));
}

/** A type as the hashed file holds it: its required fields only, and an open list without its
 *  values. A build reads a missing optional field as none and ignores one it does not know, and
 *  reads a value it does not know as unknown, so adding either keeps the bridge id. */
export function hashedShape(shape: Named): object {
  const required = (fields: WireField[]) => fields.filter((field) => !field.optional);
  if (shape.type === 'enum') return shape.open ? { type: 'enum', open: true } : shape;
  if (shape.type === 'object') return { ...shape, fields: required(shape.fields) };
  return { ...shape, cases: shape.cases.map((c) => ({ ...c, fields: required(c.fields) })) };
}

/** The hashed file's `types` lines: each named type as `hashedShape` keeps it. */
export const hashedTypes = (named: Map<string, Named>) => [...named].map(([name, shape]) => `    ${q(name)}: ${JSON.stringify(hashedShape(shape))}`);

/** Each answer type's optional fields, a union's with its case, for bridge-optional.json:
 *  append-only (bridge.test.ts). */
function optionalFields(): Record<string, Array<WireField & { case?: string }>> {
  const fieldsOf = (shape: Named) => (shape.type === 'object' ? shape.fields
    : shape.type === 'union' ? shape.cases.flatMap((c) => c.fields.map((field) => ({ case: c.tag, ...field }))) : []);
  return Object.fromEntries([...answerTypes()].map(([name, shape]) => [name, fieldsOf(shape).filter((field) => field.optional)])
    .filter(([, fields]) => fields.length));
}

/** bridge-contract.json, byte for byte: the hashed file. Each contract door's wire is in it, and
 *  each type its answers and the failure name, as `hashedShape` keeps it (I-10). */
export function bridgeContractJson(): string {
  const prose = (record: Record<string, string>) => entries(Object.entries(record).map(([k, v]) => `    ${q(k)}: ${q(v)}`));
  const contractDoors = doors.filter(([, door]) => !door.optionalDoor)
    .map(([name, door]) => `    ${q(name)}: { "args": ${list(names(door.args))}, "returns": ${q(door.returns)}, "wire": ${JSON.stringify(doorWire(door, new Map(), false))} }`);
  const types = hashedTypes(answerTypes());
  return `{
  "about": ${q(CONTRACT_ABOUT)},
  "natives": {
${prose(NATIVES)}
  },
  "events": ${list(EVENTS)},
  "values": {
${prose(VALUES)}
  },
  "doors": {
${entries(contractDoors)}
  },
  "types": {
${entries(types)}
  }
}
`;
}

/** bridge-optional.json, byte for byte: the both-way additions, outside the hash. */
export function bridgeOptionalJson(): string {
  const additions = doors.filter(([, door]) => door.optionalAt !== undefined)
    .sort(([, a], [, b]) => a.optionalAt! - b.optionalAt!)
    .map(([name, door]) => [name, {
      ...(door.optionalArgs && { optionalArgs: names(door.optionalArgs) }),
      ...(door.optionalReturns && { optionalReturns: door.optionalReturns }),
    }]);
  const optionalDoors = doors.filter(([, door]) => door.optionalDoor)
    .map(([name, door]) => [name, { args: names(door.args), returns: door.returns }]);
  const file = { about: OPTIONAL_ABOUT, doors: Object.fromEntries(additions), optionalDoors: Object.fromEntries(optionalDoors), optionalFields: optionalFields() };
  return JSON.stringify(file, null, 2) + '\n';
}

/** One door or named shape per line, as in the hashed contract. */
export function groupedJson(file: Record<string, unknown>): string {
  const group = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return q(value);
    const lines = Object.entries(value).map(([name, entry]) => `    ${q(name)}: ${q(entry)}`);
    return `{\n${entries(lines)}\n  }`;
  };
  return `{\n${entries(Object.entries(file).map(([name, value]) => `  ${q(name)}: ${group(value)}`))}\n}\n`;
}

/** A wire type, neutral: what any platform's generator reads. */
/** `word`: a door's whole answer is the enum's bare value, not JSON (US-25 AC70). */
export interface WireType { type: 'string' | 'number' | 'int' | 'bool' | 'unknown' | 'bytes' | 'callback' | 'array' | 'map' | 'ref'; items?: WireType; ref?: string; enum?: string[]; nullable?: true; word?: true; whole?: true }
/** `const`: a literal field's one value (a failure's `ok: false`), written and checked, never a case's parameter. */
export type WireField = WireType & { name: string; optional?: true; const?: string | boolean };
/** An `open` enum or union reads a value or case it does not list as unknown, so an engine may add one later.
 *  An enum's `names`: the case name both generators use for a value that cannot be one (US-25 AC70). */
export type Named = { type: 'object'; fields: WireField[] } | { type: 'enum'; values: string[]; open?: true; names?: Record<string, string> }
  | { type: 'union'; discriminator: string; cases: Array<{ tag: string; fields: WireField[] }>; open?: true };

const defOf = (schema: z.core.$ZodType) => (schema as unknown as { _zod: { def: Record<string, unknown> & { type: string } } })._zod.def;
export const metaOf = (schema: z.ZodMiniType) => z.globalRegistry.get(schema) as { id?: string; wire?: string; open?: boolean; names?: Record<string, string> } | undefined;

/** Optional, nullable and default peeled off a schema, and what they said. */
function peel(schema: z.ZodMiniType): { inner: z.ZodMiniType; optional: boolean; nullable: boolean } {
  let inner = schema, optional = false, nullable = false;
  for (;;) {
    const def = defOf(inner);
    if (def.type === 'optional' || def.type === 'default') optional = true;
    else if (def.type === 'nullable') nullable = true;
    else return { inner, optional, nullable };
    inner = def.innerType as z.ZodMiniType;
  }
}

export function wireType(schema: z.ZodMiniType, named: Map<string, Named>): WireType {
  const def = defOf(schema);
  const meta = metaOf(schema);
  switch (def.type) {
    case 'nullable': {
      const inner = wireType(def.innerType as z.ZodMiniType, named);
      if (inner.word) throw new Error(`${inner.ref}: a bare-word answer is never null`);
      return { ...inner, nullable: true };
    }
    case 'string': return { type: 'string' };
    case 'number': {
      // z.int() carries its format on its own def; a number checked with z.int() on that check's. Classic read the
      // first format only; this reads any, which differs only for a number with two formats (none exists).
      const checks = (def.checks ?? []) as Array<{ _zod: { def: { format?: string } } }>;
      return { type: [def, ...checks.map((c) => c._zod.def)].some((d) => d.format === 'safeint') ? 'int' : 'number' };
    }
    case 'boolean': return { type: 'bool' };
    case 'enum': {
      const values = Object.values(def.entries as Record<string, string>);
      if (!meta?.id) return { type: 'string', enum: values };
      for (const value of values) caseName(meta.id, value, meta.names);
      named.set(meta.id, { type: 'enum', values, ...(meta.open && { open: true as const }), ...(meta.names && { names: meta.names }) });
      return { type: 'ref', ref: meta.id, ...(meta.wire === 'word' && { word: true as const }) };
    }
    case 'unknown': return { type: 'unknown' };
    case 'custom':
      if (meta?.wire === 'bytes' || meta?.wire === 'callback') return { type: meta.wire };
      break;
    case 'record': return { type: 'map', items: inside(wireType(def.valueType as z.ZodMiniType, named)) };
    case 'array': return { type: 'array', items: inside(wireType(def.element as z.ZodMiniType, named)) };
    case 'object':
    case 'union':
      if (!meta?.id) break;
      if (!named.has(meta.id)) {
        named.set(meta.id, { type: 'object', fields: [] }); // reserved before its fields, for a cycle
        named.set(meta.id, def.type === 'object' ? { type: 'object', fields: fields(schema, named) } : {
          type: 'union', discriminator: def.discriminator as string,
          cases: (def.options as z.ZodMiniType[]).map((option) => {
            const [tagField, ...rest] = fields(option, named);
            if (tagField?.name !== def.discriminator) throw new Error(`${meta.id}: each case starts with its ${String(def.discriminator)}`);
            return { tag: String((defOf((option as z.ZodMiniObject).shape[tagField.name]).values as unknown[])[0]), fields: rest };
          }),
          ...(meta.open && { open: true as const }),
        });
      }
      return { type: 'ref', ref: meta.id };
  }
  throw new Error(`contract.ts: no wire type for a ${def.type}${meta?.id ? '' : ' (an object or union needs .meta({ id }))'}`);
}

/** An enum value's case name in both generators: its declared name, else the value in camel case.
 *  `none` and `unknown` need a declared one: Swift's Optional and the open enum's `unknown(text)` take them. */
export function caseName(type: string, value: string, names?: Record<string, string>): string {
  const name = names?.[value];
  if (!name && (value === 'none' || value === 'unknown')) throw new Error(`${type}: "${value}" needs a declared case name`);
  if (!/^[a-z][a-zA-Z]*(-[a-z]+)*$/.test(name ?? value)) throw new Error(`${type}: "${name ?? value}" is not a camel-case or dashed name`);
  return (name ?? value).replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
}

/** A bare word is a door's whole answer: never a field, an argument or an item. */
function inside(type: WireType): WireType {
  if (type.word) throw new Error(`${type.ref}: a bare-word answer is a door's whole answer`);
  return type;
}

function fields(object: z.ZodMiniType, named: Map<string, Named>): WireField[] {
  return Object.entries((object as z.ZodMiniObject).shape).map(([name, schema]) => {
    const { inner, optional, nullable } = peel(schema as z.ZodMiniType);
    const def = defOf(inner);
    const value = def.type === 'literal' ? (def.values as Array<string | boolean>)[0] : undefined;
    const literal = value === undefined ? inside(wireType(inner, named)) : { type: typeof value === 'boolean' ? 'bool' as const : 'string' as const, const: value };
    return { name, ...literal, ...(optional && { optional: true as const }), ...(nullable && { nullable: true as const }) };
  });
}

const argFields = (args: readonly Arg[] | undefined, named: Map<string, Named>): WireField[] =>
  (args ?? []).map(([name, schema]) => {
    const { inner, optional, nullable } = peel(schema);
    return { name, ...inside(wireType(inner, named)), ...(optional && { optional: true as const }), ...(nullable && { nullable: true as const }) };
  });
