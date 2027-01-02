import { requiredDoors, contractSchema } from './contract-swift';
import { readCode } from '../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as entry from './entry';
import { checkArgs, DOORS, EDIT, type Door } from './contract';
import { parseEdit } from './my-data';
import { bridgeContractJson, bridgeOptionalJson } from './contract-json';
import { answered } from './bundle.test-helpers';

const file = (name: string) => readFileSync(join(__dirname, name), 'utf8');

const source = ['entry.ts', 'phone-edit.ts', 'cloud.ts', 'cloud-documents.ts', 'app-doors.ts', 'erase.ts', 'library.ts', 'inbox.ts', 'value-doors.ts', 'typed-doors.ts', 'medication-doors.ts', 'cloud-step.ts'].map(name => readCode(join(__dirname, name))).join('\n');

describe('bridge contract source (I-2, US-25 AC18, AC18c)', () => {
  it('generates bridge-contract.json byte for byte, so the bridge id is unchanged', () => {
    expect(bridgeContractJson()).toBe(file('bridge-contract.json'));
    expect(createHash('sha256').update(bridgeContractJson()).digest('hex').slice(0, 16)).toBe('7f19eeb6cad4bb11');
  });

  it('generates bridge-optional.json byte for byte', () => {
    expect(bridgeOptionalJson()).toBe(file('bridge-optional.json'));
  });

  it('names every door entry.ts exports, with entry.ts\'s arity', () => {
    const exported = Object.entries(entry).filter(([, v]) => typeof v === 'function');
    expect(exported.map(([k]) => k).sort()).toEqual(Object.keys(DOORS).sort());
    for (const [name, fn] of exported) {
      const door: Door = DOORS[name as keyof typeof DOORS];
      expect((fn as (...a: unknown[]) => unknown).length, name).toBe(door.args.length + (door.optionalArgs?.length ?? 0));
    }
  });

  // Neither JSON file carries `kind`.
  it('each door\'s kind matches its body', () => {
    for (const [name, door] of Object.entries(DOORS) as [string, Door][]) {
      const start = source.search(new RegExp(`export (?:async )?function ${name}\\(`));
      expect(start, name).toBeGreaterThan(-1);
      const body = source.slice(start, source.indexOf('\n}\n', start));
      const kind = /\breturn settle\(/.test(body) ? 'settle'
        : /^export async function/.test(body) || /\): Promise</.test(body) ? 'promise' : 'sync';
      expect(kind, name).toBe(door.kind);
    }
  });

  it('a door is a contract door or an optional door, and an optional door carries only optional arguments', () => {
    for (const [name, door] of Object.entries(DOORS) as [string, Door][]) {
      if (door.optionalDoor) expect(door.optionalAt ?? door.optionalReturns, name).toBeUndefined();
      else expect(door.optionalAt === undefined, name).toBe(door.optionalArgs === undefined && door.optionalReturns === undefined);
    }
  });

  it('the optional additions\' places are 0 to n-1, each once', () => {
    const places = (Object.values(DOORS) as Door[]).flatMap((door) => (door.optionalAt === undefined ? [] : [door.optionalAt]));
    expect(places.sort((a, b) => a - b)).toEqual(places.map((_, at) => at));
  });
});

describe('US-25 AC18c: doors parse their arguments (I-2 step 2)', () => {
  it('every door\'s first line checks its arguments against the contract', () => {
    for (const name of Object.keys(DOORS)) {
      const start = source.search(new RegExp(`export (?:async )?function ${name}\\(`));
      expect(start, name).toBeGreaterThan(-1);
      const body = source.slice(source.indexOf('{\n', start) + 2);
      expect(body.trimStart().startsWith(`checkArgs('${name}', arguments);`), name).toBe(true);
    }
  });

  it('a call of the wrong type is refused by name, never echoing the value', () => {
    const door = entry as unknown as Record<string, (...a: unknown[]) => unknown>;
    expect(() => door.planJson(42, '2026-10-21T08:00:00.000Z', 'phone')).toThrow(new TypeError("planJson: recordJson is not the contract's type"));
    expect(() => door.numberJson(null)).toThrow('numberJson: text');
    expect(() => door.convertJson('weight', 'secret-80', 'si', 'conventional')).toThrow(/^convertJson: value is not the contract's type$/);
    expect(() => checkArgs('cloudOpen', ['dropbox', 'phone', true, 'yes'])).toThrow('cloudOpen: mergePhone');
    expect(() => checkArgs('cloudOpen', ['icloud', 'phone', true, false])).toThrow('cloudOpen: provider');
  });

  it('an optional argument may be left out; a contract one may not', () => {
    expect(() => checkArgs('screenJson', ['{}', 'now', 'phone'])).not.toThrow();
    expect(() => checkArgs('screenJson', ['{}', 'now', 'phone', '{}', true])).not.toThrow();
    expect(() => checkArgs('screenJson', ['{}', 'now', 'phone', '{}', false, 'NZ', true])).not.toThrow();
    expect(() => checkArgs('screenJson', ['{}', 'now', 'phone', '{}', false, 'NZ', 'yes'])).toThrow('includeLayout');
    expect(() => checkArgs('screenJson', ['{}', 'now'])).toThrow('screenJson: deviceId');
    expect(() => checkArgs('documentSave', ['{}', '{}', '{}', null, 'e', 'now', 'phone'])).not.toThrow();
    expect(() => checkArgs('documentSave', ['{}', '{}', '{}', new ArrayBuffer(1), 'e', 'now', 'phone'])).not.toThrow();
    expect(() => checkArgs('documentSave', ['{}', '{}', '{}', new Uint8Array(1), 'e', 'now', 'phone'])).toThrow('documentSave: original');
  });
});

const SWIFT_EDITS: unknown[] = Object.values((JSON.parse(file('__fixtures__/record-edits.json')) as { edits: Record<string, unknown> }).edits);

describe('US-25 AC18c: the Edit the app sends (I-2 step 2)', () => {
  it('reads every kind the app and the engine write, unchanged', () => {
    for (const edit of SWIFT_EDITS) expect(parseEdit(JSON.stringify(edit)), JSON.stringify(edit)).toEqual({ ok: true, edit });
  });

  it('names every kind of the contract\'s Edit', () => {
    const kinds = new Set(SWIFT_EDITS.map((edit) => (edit as { kind: string }).kind));
    expect([...kinds].sort()).toEqual(EDIT.def.options.map((option) => option.shape.kind.def.values[0]).sort());
  });

  it('refuses an edit that is not JSON, names no kind, or has a field of the wrong type', () => {
    const refused = { ok: false, reason: 'invalid-edit', message: 'This change could not be read, so it was not saved.' };
    for (const text of ['not json', '[]', 'null', '{"kind":"delete"}', '{"kind":"add","metric":"weight","value":"80"}',
      '{"kind":"correct","id":7,"value":81}', '{"kind":"appleHealth","samples":"nope"}', '{"kind":"bloodPressure","systolic":120,"day":"2026-10-20"}']) {
      expect(parseEdit(text), text).toEqual(refused);
    }
  });

  it('applyEditJson and cloudEdit answer a malformed edit with the refusal, writing nothing', () => {
    const record = entry.newRecordJson('2026-10-21T08:00:00.000Z', 'phone', 'en-NZ', 'Pacific/Auckland');
    const refused = { kind: 'refused', ok: false, reason: 'invalid-edit', message: 'This change could not be read, so it was not saved.' };
    expect(answered('applyEditJson', record, '{"kind":"add","metric":"weight"}', '2026-10-21T08:00:00.000Z', 'phone')).toEqual(refused);
    expect(answered('cloudEdit', '{"kind":"add","metric":"weight"}', 'e', 'si', '2026-10-21T08:00:00.000Z')).toEqual(refused);
  });
});

it('US-25 AC94 needs no record and keeps the boot contract of a bundle without phone words', () => {
  const old = JSON.parse(file('bridge-contract.json'));
  expect(entry.schemaVersion).toBe(5);
  expect(entry.phoneWordsJson).toHaveLength(0);
  expect(DOORS.phoneWordsJson.args).toEqual([]);
  expect(DOORS.phoneWordsJson.optionalDoor).toBe(true);
  expect(requiredDoors(contractSchema())).toEqual(Object.keys(old.doors).sort());
  expect(old.doors).not.toHaveProperty('phoneWordsJson');
  const answer = entry.phoneWordsJson();
  expect(answer + '\n').toBe(file('../../packages/health-core/src/__fixtures__/phone-words.json'));
  expect(DOORS.phoneWordsJson.result.parse(JSON.parse(answer))).toEqual(JSON.parse(answer));
  expect(DOORS.phoneWordsJson.result.parse({ entry: {} })).toEqual({ entry: {} });
});
