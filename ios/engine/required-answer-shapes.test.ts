// US-25 AC64. These required answers are declared for the generated
// readers but kept out of bridge-contract.json, since their wire did not change and the bridge id
// stays. Each declared shape is frozen here instead, append-only: a field may be added as optional,
// an open list may gain a value or case; a declared field is never removed, renamed, retyped or made
// required, and a new required field never appears, without a deliberate bridge move.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { doors as contractDoors, groupedJson, type Named, type WireField, type WireType } from './contract-json';
import { contractSchema } from './contract-swift';

/** The doors whose answer is declared outside the hash: those with `unhashedResult`. */
const DOORS = contractDoors.filter(([, door]) => door.unhashedResult).map(([name]) => name);
const path = join(__dirname, '__fixtures__/required-answer-shapes.json');

/** The frozen file: each unhashed door's answer type, and every named type those answers reach. */
type Frozen = { eventPayloads?: Record<string, WireType>; doors: Record<string, WireType>; types: Record<string, Named> };

/** Each unhashed door's answer wire, by door. */
function declaredDoors(): Record<string, WireType> {
  const doors = contractSchema().doors;
  const results = Object.fromEntries(DOORS.map((door) => [door, doors[door].settled ?? doors[door].result!]));
  for (const [name, door] of Object.entries(doors)) if (door.refusal) results[name + '.refusal'] = door.refusal;
  return results;
}

/** Every named type the answers reach, by name. */
function declaredShapes(): Record<string, Named> {
  const schema = contractSchema();
  const types = schema.types as Record<string, Named>;
  const out: Record<string, Named> = {};
  const visit = (type: WireType): void => {
    if (type.items) visit(type.items);
    if (type.type !== 'ref' || out[type.ref!]) return;
    const shape = out[type.ref!] = types[type.ref!];
    const fields = shape.type === 'object' ? shape.fields : shape.type === 'union' ? shape.cases.flatMap((c) => c.fields) : [];
    fields.forEach(visit);
  };
  Object.values(declaredDoors()).forEach(visit);
  Object.values(schema.eventPayloads).forEach(visit);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** What `now` breaks of what `frozen` declared; empty when every change is an allowed addition. */
export function answerBreaks(frozen: Record<string, Named>, now: Record<string, Named>): string[] {
  const breaks: string[] = [];
  const fieldsBreak = (at: string, was: WireField[], is: WireField[]) => {
    for (const field of was) {
      const match = is.find((f) => f.name === field.name);
      if (!match) breaks.push(`${at}.${field.name}: removed`);
      else if (JSON.stringify(match) !== JSON.stringify(field)) breaks.push(`${at}.${field.name}: changed`);
    }
    for (const field of is) if (!was.some((f) => f.name === field.name) && !field.optional) breaks.push(`${at}.${field.name}: new and required`);
  };
  for (const [name, was] of Object.entries(frozen)) {
    const is = now[name];
    if (!is || is.type !== was.type) breaks.push(`${name}: ${is ? 'kind changed' : 'removed'}`);
    else if (was.type === 'object' && is.type === 'object') fieldsBreak(name, was.fields, is.fields);
    else if (was.type === 'enum' && is.type === 'enum') {
      // A declared case name (US-25 AC70) is the callers' name: it stays.
      const named = Object.entries(was.names ?? {}).every(([v, n]) => is.names?.[v] === n);
      const kept = was.values.every((v) => is.values.includes(v)) && !!was.open === !!is.open && named;
      if (!kept || (!was.open && is.values.length !== was.values.length)) breaks.push(`${name}: values changed`);
    } else if (was.type === 'union' && is.type === 'union') {
      if (was.discriminator !== is.discriminator || !!was.open !== !!is.open) breaks.push(`${name}: union changed`);
      for (const c of was.cases) {
        const match = is.cases.find((x) => x.tag === c.tag);
        if (match) fieldsBreak(`${name}.${c.tag}`, c.fields, match.fields);
        else breaks.push(`${name}.${c.tag}: removed`);
      }
      if (!was.open && is.cases.length !== was.cases.length) breaks.push(`${name}: cases changed`);
    }
  }
  return breaks;
}

/** A frozen door whose answer type is gone or changed (two doors swapping answers included). */
export function doorBreaks(frozen: Record<string, WireType>, now: Record<string, WireType>): string[] {
  return Object.entries(frozen).filter(([door, type]) => JSON.stringify(now[door]) !== JSON.stringify(type))
    .map(([door]) => `${door}: ${now[door] ? 'answer type changed' : 'removed'}`);
}

/** What the write switch may do: write only an append; with any break it writes nothing. */
export function freeze(frozen: Frozen, now: Frozen): { breaks: string[]; text: string | null } {
  const breaks = [...doorBreaks(frozen.doors, now.doors), ...doorBreaks(frozen.eventPayloads ?? {}, now.eventPayloads ?? {}),
    ...answerBreaks(frozen.types, now.types)];
  return { breaks, text: breaks.length ? null : groupedJson(now) };
}

describe('US-25 AC64: the required answers are declared outside the hash and frozen', () => {
  // Read first: the switch writes only an append, so it can never unfreeze a shape.
  const frozen = JSON.parse(readFileSync(path, 'utf8')) as Frozen;
  const now: Frozen = { doors: declaredDoors(), eventPayloads: contractSchema().eventPayloads, types: declaredShapes() };
  const { breaks, text } = freeze(frozen, now);
  if (process.env.WRITE_REQUIRED_SHAPES && text) writeFileSync(path, text);

  it('every declared shape and door answer keeps what it froze, and every addition is recorded', () => {
    expect(breaks).toEqual([]);
    expect(now, 'set WRITE_REQUIRED_SHAPES=1 to append the new optional field or type').toEqual(JSON.parse(readFileSync(path, 'utf8')));
  });

  it('every door with a typed answer is hashed or frozen here', () => {
    const hashed = JSON.parse(readFileSync(join(__dirname, 'bridge-contract.json'), 'utf8'));
    for (const [name, door] of contractDoors) {
      if (!door.result || door.optionalDoor) continue;
      expect(!!hashed.doors[name]?.wire.result !== (name in frozen.doors), name).toBe(true);
    }
    expect([...DOORS].sort()).toEqual([
      'aboutPageFor', 'bpSysAdvance', 'chatDeleteJson', 'chatEditsJson', 'chatListJson', 'chatMessagesJson', 'chatRecordExchangeJson',
      'cloudClose', 'cloudErase', 'cloudEraseHeld', 'cloudFlush', 'cloudOpen', 'cloudRefresh', 'documentSave', 'erasePhoneJson', 'fileNamesJson',
      'healthWritesJson', 'historyJson', 'labResultsRulesJson', 'libraryIndexJson', 'libraryPageJson', 'medicationRecordsRulesJson',
      'moveTestJson', 'numberJson', 'remindersJson', 'screenJson', 'sectionsJson',
    ]);
  });

  it('the write switch refuses a removal, a changed answer type or two doors swapping answers, and writes an append', () => {
    const types: Record<string, Named> = { A: { type: 'object', fields: [{ name: 'id', type: 'string' }] }, B: { type: 'object', fields: [] } };
    const was: Frozen = { doors: { one: { type: 'ref', ref: 'A' }, two: { type: 'ref', ref: 'B' } }, types };
    expect(freeze(was, { ...was, types: { ...types, A: { type: 'object', fields: [] } } })).toEqual({ breaks: ['A.id: removed'], text: null });
    expect(freeze(was, { ...was, doors: { one: was.doors.two, two: was.doors.one } }))
      .toEqual({ breaks: ['one: answer type changed', 'two: answer type changed'], text: null });
    expect(freeze(was, { ...was, doors: { one: was.doors.one } }).breaks).toEqual(['two: removed']);
    const added: Frozen = { doors: { ...was.doors, three: { type: 'string' } },
      types: { ...types, B: { type: 'object', fields: [{ name: 'extra', type: 'int', optional: true }] } } };
    expect(freeze(was, added)).toEqual({ breaks: [], text: groupedJson(added) });
  });

  it('US-25 AC72 refuses to drop or swap an event payload', () => {
    const { failed, synced } = contractSchema().eventPayloads;
    expect(freeze(now, { ...now, eventPayloads: { failed: synced, synced: failed } }).text).toBeNull();
    expect(freeze(now, { ...now, eventPayloads: { synced } })).toEqual({ breaks: ['failed: removed'], text: null });
  });

  it('none of the frozen doors puts its answer in the hashed file', () => {
    const hashed = JSON.parse(readFileSync(join(__dirname, 'bridge-contract.json'), 'utf8'));
    for (const result of [...Object.values(now.doors), ...Object.values(now.eventPayloads!)]) {
      const name = result.ref ?? result.items?.ref;
      if (['string', 'number'].includes(result.type) || result.items?.type === 'string') continue;
      expect(name).toBeDefined();
      expect(hashed.types[name!], name).toBeUndefined();
    }
    for (const door of DOORS) expect(hashed.doors[door]?.wire.result, door).toBeUndefined();
  });

  it('the check refuses a removed, renamed, retyped or required field and accepts an optional one', () => {
    const was: Record<string, Named> = {
      Row: { type: 'object', fields: [{ name: 'id', type: 'string' }, { name: 'note', type: 'string', optional: true }] },
      Kind: { type: 'enum', values: ['a'], open: true },
      Block: { type: 'union', discriminator: 'kind', open: true, cases: [{ tag: 'text', fields: [{ name: 'text', type: 'string' }] }] },
    };
    const row = (fields: WireField[]) => ({ ...was, Row: { type: 'object' as const, fields } });
    expect(answerBreaks(was, was)).toEqual([]);
    expect(answerBreaks(was, row([...(was.Row as { fields: WireField[] }).fields, { name: 'extra', type: 'int', optional: true }]))).toEqual([]);
    expect(answerBreaks(was, { ...was, Kind: { type: 'enum', values: ['a', 'b'], open: true } })).toEqual([]);
    expect(answerBreaks({ Kind: { type: 'enum', values: ['a'], open: true, names: { a: 'first' } } }, was)).toEqual(['Kind: values changed']);
    const block = was.Block as Extract<Named, { type: 'union' }>;
    expect(answerBreaks(was, { ...was, Block: { ...block, cases: [...block.cases, { tag: 'image', fields: [] }] } })).toEqual([]);
    expect(answerBreaks(was, row([{ name: 'note', type: 'string', optional: true }]))).toEqual(['Row.id: removed']);
    expect(answerBreaks(was, row([{ name: 'key', type: 'string' }, { name: 'note', type: 'string', optional: true }])))
      .toEqual(['Row.id: removed', 'Row.key: new and required']);
    expect(answerBreaks(was, row([{ name: 'id', type: 'int' }, { name: 'note', type: 'string', optional: true }]))).toEqual(['Row.id: changed']);
    expect(answerBreaks(was, row([{ name: 'id', type: 'string' }, { name: 'note', type: 'string' }]))).toEqual(['Row.note: changed']);
    expect(answerBreaks(was, { ...was, Kind: { type: 'enum', values: ['b'], open: true } })).toEqual(['Kind: values changed']);
    expect(answerBreaks(was, { Row: was.Row, Kind: was.Kind })).toEqual(['Block: removed']);
  });
});
