// US-25 AC64. The screen, history, chat edits and reminders answers are declared for the generated
// readers but kept out of bridge-contract.json, since their wire did not change and the bridge id
// stays. Each declared shape is frozen here instead, append-only: a field may be added as optional,
// an open list may gain a value or case; a declared field is never removed, renamed, retyped or made
// required, and a new required field never appears, without a deliberate bridge move.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { groupedJson, type Named, type WireField, type WireType } from './contract-json';
import { contractSchema } from './contract-swift';

const DOORS = ['screenJson', 'historyJson', 'chatEditsJson', 'remindersJson'];
const path = join(__dirname, '__fixtures__/required-answer-shapes.json');

/** Every named type the four answers reach, by name. */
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
  for (const door of DOORS) visit((schema.doors as Record<string, { result?: WireType }>)[door].result!);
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
      const kept = was.values.every((v) => is.values.includes(v)) && !!was.open === !!is.open;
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

describe('US-25 AC64: the required answers are declared outside the hash and frozen', () => {
  const shapes = declaredShapes();
  if (process.env.WRITE_REQUIRED_SHAPES) writeFileSync(path, groupedJson(shapes));
  const frozen = JSON.parse(readFileSync(path, 'utf8')) as Record<string, Named>;

  it('every declared shape keeps what it froze, and every addition is recorded', () => {
    expect(answerBreaks(frozen, shapes)).toEqual([]);
    expect(shapes, 'append the new optional field or type to __fixtures__/required-answer-shapes.json').toEqual(frozen);
  });

  it('none of the four doors puts its answer in the hashed file', () => {
    const hashed = JSON.parse(readFileSync(join(__dirname, 'bridge-contract.json'), 'utf8'));
    for (const name of ['ScreenAnswer', 'MetricHistory', 'ChatEditsPreview', 'PhoneReminders']) expect(hashed.types[name], name).toBeUndefined();
    for (const door of DOORS) expect(hashed.doors[door].wire.result, door).toBeUndefined();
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
