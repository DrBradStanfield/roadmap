// US-25 AC70. Compare the raw answers a phone gets with every word the readers list.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { answeredText } from './bundle.test-helpers';
import { add, FakeDropbox, NOW, phone, recordWith } from './cloud.test-helpers';
import { HOLD_MS } from '../../packages/health-core/src/cloud-leave';
import { contractSchema, generatedFiles } from './contract-swift';
import { kotlinFiles } from './contract-kotlin';
import { wireType, type Named } from './contract-json';
import * as z from '../../packages/health-core/src/zod';

const schema = contractSchema();
const files = generatedFiles();
const swift = files['HealthRoadmap/Engine/Generated/EngineDoors.swift'];

it('keeps both bridge files byte-identical', () => {
  expect(schema.bridge).toBe('7f19eeb6cad4bb11');
  for (const path of ['engine/bridge-contract.json', 'engine/bridge-optional.json']) {
    expect(readFileSync(join(__dirname, '..', path), 'utf8'), path).toBe(files[path]);
  }
});

function check(door: string, answers: string[]) {
  const result = schema.doors[door].result;
  const name = result?.ref;
  if (!name) throw new Error(`${door} has no named answer`);
  expect(result, door).toEqual({ type: 'ref', ref: name, word: true });
  const method = 'read' + door[0].toUpperCase() + door.slice(1);
  expect(swift).toContain(`static func ${method}(_ text: String) -> ${name} { ${name}(rawValue: text) }`);
  const { names: _, ...shape } = schema.types[name] as Extract<Named, { type: 'enum' }>;
  expect(shape, door).toEqual({ type: 'enum', open: true, values: answers });
}

it('the generators refuse a word they cannot name or read as a whole answer', () => {
  const named = new Map<string, Named>();
  const word = (values: [string, ...string[]], names?: Record<string, string>) =>
    z.enum(values).check(z.meta({ id: 'Word', wire: 'word', open: true, ...(names && { names }) }));
  expect(() => wireType(word(['none']), named)).toThrow('"none" needs a declared case name');
  expect(() => wireType(word(['unknown']), named)).toThrow('"unknown" needs a declared case name');
  expect(() => wireType(word(['a'], { a: 'not_camel' }), named)).toThrow('is not a camel-case');
  expect(() => wireType(z.nullable(word(['a'])), named)).toThrow('never null');
  expect(() => wireType(z.object({ a: word(['a']) }).check(z.meta({ id: 'Holder' })), named)).toThrow("a door's whole answer");
  expect(wireType(word(['none'], { none: 'notOpen' }), named)).toEqual({ type: 'ref', ref: 'Word', word: true });
  expect(named.get('Word')).toEqual({ type: 'enum', values: ['none'], open: true, names: { none: 'notOpen' } });
});

it('both clients share the declared case names, and a Swift keyword is quoted', () => {
  const swiftTypes = Object.values(files).join('\n');
  const kotlin = Object.values(kotlinFiles()).join('\n');
  for (const [value, swiftCase, kotlinCase] of [['none', 'notOpen', 'NOT_OPEN'], ['none', 'notHeld', 'NOT_HELD'], ['unknown', 'deliveryUnknown', 'DELIVERY_UNKNOWN']]) {
    expect(swiftTypes).toContain(`case .${swiftCase}: return "${value}"`);
    expect(kotlin).toMatch(new RegExp(`val ${kotlinCase} = \\w+\\("${value}"\\)`));
  }
  expect(swiftTypes).toContain('    case `defer`\n');
});

async function session() {
  const box = new FakeDropbox();
  box.put(await recordWith(['2026-10-01'], 'web'));
  const { engine, advance } = await phone(box);
  const { erase } = JSON.parse(await engine.cloudOpen('dropbox', 'ios-1', false, false));
  return { box, engine, advance, erase };
}

it('cloudRefresh reports a new row once', async () => {
  const { box, engine } = await session();
  box.put(await recordWith(['2026-10-01', '2026-10-05'], 'web'));
  check('cloudRefresh', [await engine.cloudRefresh(), await engine.cloudRefresh()]);
});

it('cloudFlush reports a save and an offline edit', async () => {
  const { box, engine, erase } = await session();
  const saved = await engine.cloudFlush();
  box.online = false;
  engine.cloudEdit(add('2026-10-07'), erase, 'si', NOW);
  check('cloudFlush', [saved, await engine.cloudFlush()]);
});

it('cloudClose distinguishes no session, no copy, a copy and a failed read', async () => {
  const unopened = await phone(new FakeDropbox());
  const answers = [await unopened.engine.cloudClose(true)];
  for (const [copy, online] of [[false, true], [true, true], [true, false]]) {
    const { box, engine } = await session();
    box.online = online;
    answers.push(await engine.cloudClose(copy));
  }
  check('cloudClose', answers);
});

it('cloudEraseHeld reports no hold, a passing or definite failure, uncertain delivery and expiry', async () => {
  const open = await session();
  const answers = [await open.engine.cloudEraseHeld()];
  for (const cause of ['server', 'full', 'refusal', 'expired']) {
    const { box, engine, advance } = await session();
    if (cause === 'full') box.full = true;
    else box.uploadsWork = false;
    await engine.cloudErase(null, NOW, () => '');
    if (cause === 'refusal') box.refusal = 'This app does not send that request.';
    if (cause === 'expired') advance(HOLD_MS);
    answers.push(await engine.cloudEraseHeld());
  }
  check('cloudEraseHeld', answers);
});

it('bpSysAdvance answers immediately, after a pause or without moving', () => {
  check('bpSysAdvance', ['120', '75', '12'].map(s => answeredText('bpSysAdvance', s, '')));
});
