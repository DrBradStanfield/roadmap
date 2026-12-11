// US-25 AC54: the bridge contract also generates Kotlin, for a later Android client. No Kotlin
// compiler runs here, so beside the byte check these tests read the text: every door once, every
// type declared, optional fields nullable with a default, balanced brackets, no Swift left in it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { kotlinFiles } from './contract-kotlin';
import { contractHash, contractSchema } from './contract-swift';

const root = join(__dirname, '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const CONTRACT = 'android/bridge/generated/EngineContract.kt';
const DOORS = 'android/bridge/generated/EngineDoors.kt';
const json = (path: string) => JSON.parse(read(path)) as Record<string, Record<string, unknown>>;

/** Kotlin text with its comments and string literals blanked, so only code is left. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/"(?:[^"\\]|\\.)*"/g, '""');

/** Each bracket closed by its own kind, in order. */
function balanced(text: string): boolean {
  const open: string[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{', '>': '<' };
  for (const ch of code(text).replace(/->/g, '')) {
    if ('([{<'.includes(ch)) open.push(ch);
    else if (ch in pairs && open.pop() !== pairs[ch]) return false;
  }
  return open.length === 0;
}

// Swift that would mean the emitter copied a Swift line rather than writing Kotlin.
const SWIFT_ONLY = [/\blet\s/, /\bstruct\s/, /\bfunc\s/, /\bguard\s/, /\bimport Foundation\b/, /\bCodable\b/, /\bSendable\b/,
  /\bstatic let\b/, /\bcase \./, /\?\?/, /\bself\b/, /\[String\]/];
const swiftTokens = (text: string) => SWIFT_ONLY.filter((re) => re.test(code(text))).map(String);

const BUILT_IN = new Set(['String', 'Double', 'Long', 'Boolean', 'List', 'JsonElement', 'DoorKind', 'OptIn', 'ExperimentalSerializationApi']);
/** Each type a property, list or supertype names that the file neither declares nor imports. */
function undeclared(text: string): string[] {
  const body = code(text);
  const declared = new Set([...body.matchAll(/\b(?:class|interface|object)\s+(\w+)/g)].map((m) => m[1]));
  const used = [...body.matchAll(/(?::|<|,)\s*([A-Z]\w*)/g)].map((m) => m[1]);
  return [...new Set(used)].filter((name) => !declared.has(name) && !BUILT_IN.has(name) && !/^[A-Z_]+$/.test(name));
}

describe('US-25 AC54: the generated Kotlin matches the contract', () => {
  it('every Kotlin file is checked in byte for byte, with its header and the contract hash', () => {
    const files = kotlinFiles();
    expect(Object.keys(files).sort()).toEqual([CONTRACT, DOORS]);
    for (const [path, text] of Object.entries(files)) {
      expect(read(path), path).toBe(text);
      expect(text.startsWith('// Generated from ios/engine/contract.ts'), path).toBe(true);
      expect(text.match(/^\/\/ contractHash: (\w+)$/m)?.[1], path).toBe(contractHash());
    }
    const bridge = contractSchema().bridge;
    expect(read(CONTRACT)).toContain(`const val BRIDGE = "${bridge}"`);
    expect(read(CONTRACT)).toContain(`const val CONTRACT_HASH = "${contractHash()}"`);
  });

  it('every door in bridge-contract.json and bridge-optional.json appears exactly once, with its kind', () => {
    const required = Object.keys(json('ios/engine/bridge-contract.json').doors);
    const optional = Object.keys(json('ios/engine/bridge-optional.json').optionalDoors);
    expect(required.length).toBeGreaterThan(20);
    expect(optional.length).toBeGreaterThan(5);
    const doors = read(DOORS);
    const schema = contractSchema();
    for (const name of [...required, ...optional]) {
      const rows = doors.split('\n').filter((line) => line.includes(`("${name}", `));
      expect(rows, name).toHaveLength(1);
      const door = schema.doors[name as keyof typeof schema.doors];
      expect(rows[0], name).toContain(`DoorKind.${door.kind.toUpperCase()}, ${optional.includes(name)}, `);
    }
    expect(doors.split('\n').filter((line) => /^ {4}[A-Z_]+\("/.test(line))).toHaveLength(required.length + optional.length);
  });

  it('every hashed and named type has a Kotlin type', () => {
    const hashed = Object.keys(json('ios/engine/bridge-contract.json').types);
    const named = Object.keys(contractSchema().types);
    expect(hashed.length).toBeGreaterThan(5);
    const text = read(CONTRACT);
    for (const name of new Set([...hashed, ...named])) {
      expect(text, name).toMatch(new RegExp(`^(?:data class|value class|enum class|sealed interface) ${name}\\b`, 'm'));
    }
  });

  it('an optional field is nullable with a null default, so an older engine that leaves it out still decodes', () => {
    const text = read(CONTRACT);
    let checked = 0;
    for (const shape of Object.values(contractSchema().types)) {
      const fields = shape.type === 'object' ? shape.fields : shape.type === 'union' ? shape.cases.flatMap((c) => c.fields) : [];
      for (const field of fields.filter((f) => f.optional)) {
        expect(text, field.name).toMatch(new RegExp(`^ +val ${field.name}: [\\w<>]+\\? = null,?$`, 'm'));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10);
    // The failure's open reasons decode a value this build does not list.
    expect(text).toMatch(/^value class RefusalReason\(val value: String\)/m);
  });

  it('each file is structurally sound: balanced brackets, no Swift-only tokens, every referenced type declared', () => {
    for (const path of [CONTRACT, DOORS]) {
      const text = read(path);
      expect(balanced(text), path).toBe(true);
      expect(swiftTokens(text), path).toEqual([]);
      expect(undeclared(text), path).toEqual([]);
    }
  });

  it('the structural checks catch a broken file', () => {
    expect(balanced('data class A(\n    val x: List<String>\n')).toBe(false);
    expect(balanced('val s = "{"\ndata class A(val x: List<String>)')).toBe(true);
    expect(swiftTokens('struct A: Codable {\n    let x: String\n}')).toEqual(expect.arrayContaining(['/\\blet\\s/', '/\\bstruct\\s/', '/\\bCodable\\b/']));
    expect(undeclared('data class A(\n    val b: Missing\n)')).toEqual(['Missing']);
  });
});
