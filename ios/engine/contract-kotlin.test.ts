// US-25 AC54: the bridge contract also generates Kotlin, for a later Android client. No Kotlin
// compiler runs here, so beside the byte check these tests read the text against contractSchema():
// each type's block holds exactly its fields, each door's row exactly its columns, and the file is
// structurally sound. Each check is shown to fail on a mutated copy of the real output.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { kotlinFiles } from './contract-kotlin';
import { contractHash, contractSchema } from './contract-swift';
import type { Named, WireField, WireType } from './contract-json';

const root = join(__dirname, '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const CONTRACT = 'android/bridge/generated/EngineContract.kt';
const DOORS = 'android/bridge/generated/EngineDoors.kt';
const TYPES = [CONTRACT, ...['Answers', 'Screen', 'Documents', 'OptionalAnswers', 'MoveTest', 'AppleHealthDays', 'LibraryReading', 'Supplements', 'Inbox', 'Upload'].map((name) => `android/bridge/generated/Engine${name}.kt`)];
const allTypes = TYPES.map(read).join('\n');
const json = (path: string) => JSON.parse(read(path)) as Record<string, Record<string, unknown>>;
const schema = contractSchema();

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

const BUILT_IN = new Set(['JsonObject', 'String', 'Double', 'Long', 'Boolean', 'Map', 'List', 'JsonElement', 'DoorKind', 'OptIn', 'ExperimentalSerializationApi',
  'JsonContentPolymorphicSerializer', 'DeserializationStrategy',
  'KSerializer', 'SerialDescriptor', 'Encoder', 'Decoder', 'Set', 'JsonArray', 'JsonPrimitive']);
/** Each type a property, list or supertype names that the file neither declares nor imports. */
function undeclared(text: string): string[] {
  const body = code(text);
  const declared = new Set([...body.matchAll(/\b(?:class|interface|object)\s+(\w+)/g)].map((m) => m[1]));
  const used = [...body.matchAll(/(?::|<|,)\s*([A-Z]\w*)/g)].map((m) => m[1]);
  return [...new Set(used)].filter((name) => !declared.has(name) && !BUILT_IN.has(name) && !/^[A-Z_]+$/.test(name));
}

// --- What contractSchema() says each line must be, written here apart from the emitter ---------

function kotlin(type: WireType): string {
  const plain: Record<string, string> = { string: 'String', number: 'Double', int: 'Long', bool: 'Boolean', unknown: 'JsonElement' };
  if (type.type === 'map') return `Map<String, ${kotlin(type.items!)}>`;
  return type.type === 'array' ? `List<${kotlin(type.items!)}>` : type.type === 'ref' ? type.ref! : plain[type.type];
}
const expectedProperty = (f: WireField) => (f.const !== undefined ? `@EncodeDefault val ${f.name}: ${kotlin(f)} = ${JSON.stringify(f.const)}`
  : `val ${f.name === 'when' ? '`when`' : f.name}: ${kotlin(f)}${f.optional || f.nullable ? '?' : ''}${f.optional ? ' = null' : ''}`);
const pascal = (tag: string) => tag[0].toUpperCase() + tag.slice(1);
const constant = (name: string) => name.replace(/-/g, '_').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();

/** The lines from the one starting with `head` to the first after it equal to `end`, or null. */
function block(lines: string[], head: string, end: string, from = 0): { at: number; body: string[] } | null {
  const at = lines.indexOf(head, from);
  if (at < 0) return null;
  const stop = lines.indexOf(end, at + 1);
  return stop < 0 ? null : { at, body: lines.slice(at + 1, stop) };
}
const props = (body: string[]) => body.map((line) => line.trim().replace(/,$/, ''));

// US-25 AC64, AC16h: the types whose optional fields Swift reads with Lenient<...> or try?.
const LENIENT_TYPES = new Set(['MyData', 'MyDataProfile', 'Suggestion', 'SupplementsView', 'PhonePlanRows', 'CloudEraseAnswer', 'FailedEvent',
  'MetricHistory', 'HealthRecordCounts']);

/** A lenient type's own serializer follows its class: it reads through decodeLenient and writes as the generated one. */
function serializerProblems(lines: string[], from: number, name: string, problems: string[]): void {
  const b = block(lines, '', `internal object ${name}LenientSerializer : KSerializer<${name}> {`, from);
  const body = b && block(lines, `internal object ${name}LenientSerializer : KSerializer<${name}> {`, '}', b.at);
  const want = [`private val generated = ${name}.generatedSerializer()`, 'override val descriptor: SerialDescriptor = generated.descriptor',
    `override fun serialize(encoder: Encoder, value: ${name}) = generated.serialize(encoder, value)`];
  const got = body ? props(body.body) : [];
  if (got.slice(0, 3).join('\n') !== want.join('\n') || got.length !== 4 || !got[3].startsWith(`override fun deserialize(decoder: Decoder): ${name} = decodeLenient(decoder, generated, lenient = setOf(`)) {
    problems.push(`${name}: lenient serializer ${JSON.stringify(got)}`);
  }
}

/** Every way EngineContract.kt differs from contractSchema()'s types, each type read in its own block. */
function typeProblems(text: string): string[] {
  const lines = text.split('\n');
  const problems: string[] = [];
  const annotated = (at: number, want: string[], what: string) => {
    const got = lines.slice(at - want.length, at);
    if (got.join('\n') !== want.join('\n')) problems.push(`${what}: annotations ${JSON.stringify(got)}`);
  };
  const compare = (what: string, got: string[], fields: WireField[]) => {
    const want = fields.map(expectedProperty);
    if (got.join('\n') !== want.join('\n')) problems.push(`${what}: ${JSON.stringify(got)} is not ${JSON.stringify(want)}`);
  };
  for (const [name, shape] of Object.entries(schema.types) as [string, Named][]) {
    if (shape.type === 'object') {
      const b = block(lines, `data class ${name}(`, ')');
      if (!b) { problems.push(`${name}: no data class`); continue; }
      annotated(b.at, LENIENT_TYPES.has(name) ? [`@Serializable(with = ${name}LenientSerializer::class)`, '@KeepGeneratedSerializer'] : ['@Serializable'], name);
      if (LENIENT_TYPES.has(name)) serializerProblems(lines, b.at + 1 + b.body.length, name, problems);
      compare(name, props(b.body), shape.fields);
    } else if (shape.type === 'enum') {
      const head = shape.open ? `value class ${name}(val value: String) {` : `enum class ${name} {`;
      const b = block(lines, head, '}');
      if (!b) { problems.push(`${name}: no ${shape.open ? 'value' : 'enum'} class`); continue; }
      annotated(b.at, shape.open ? ['@Serializable', '@JvmInline'] : ['@Serializable'], name);
      // US-25 AC70: a declared case name replaces the value's own.
      const member = (v: string) => constant(shape.names?.[v] ?? v);
      const want = shape.open ? ['companion object {', ...shape.values.map((v) => `val ${member(v)} = ${name}(${JSON.stringify(v)})`),
        `val KNOWN: List<${name}> = listOf(${shape.values.map(member).join(', ')})`, '}']
        : shape.values.map((v) => `@SerialName(${JSON.stringify(v)}) ${member(v)}`);
      if (props(b.body).join('\n') !== want.join('\n')) problems.push(`${name}: values ${JSON.stringify(props(b.body))}`);
    } else {
      const b = block(lines, `sealed interface ${name} {`, '}');
      if (!b) { problems.push(`${name}: no sealed interface`); continue; }
      annotated(b.at, shape.open ? [`@Serializable(with = ${name}Serializer::class)`] : ['@Serializable', `@JsonClassDiscriminator(${JSON.stringify(shape.discriminator)})`], name);
      const inner = lines.slice(0, b.at + 1 + b.body.length); // case blocks searched inside this interface only
      for (const c of shape.cases) {
        const what = `${name}.${c.tag}`;
        const cb = c.fields.length ? block(inner, `    data class ${pascal(c.tag)}(`, `    ) : ${name}`, b.at) : null;
        const at = c.fields.length ? cb?.at ?? -1 : inner.indexOf(`    object ${pascal(c.tag)} : ${name}`, b.at);
        if (at < 0) { problems.push(`${what}: no case class`); continue; }
        annotated(at, ['    @Serializable', `    @SerialName(${JSON.stringify(c.tag)})`], what);
        if (cb) compare(what, props(cb.body), c.fields);
      }
      if (!shape.open) continue;
      // US-25 AC59: an open union reads a tag it does not list as Unknown, through its own serializer.
      if (!inner.includes(`    data class Unknown(val ${shape.discriminator}: String) : ${name}`, b.at)) problems.push(`${name}: no Unknown case`);
      const sb = block(lines, `object ${name}Serializer : JsonContentPolymorphicSerializer<${name}>(${name}::class) {`, '}');
      const want = [`override fun selectDeserializer(element: JsonElement): DeserializationStrategy<${name}> =`,
        `when (element.jsonObject[${JSON.stringify(shape.discriminator)}]?.jsonPrimitive?.contentOrNull) {`,
        ...shape.cases.map((c) => `${JSON.stringify(c.tag)} -> ${name}.${pascal(c.tag)}.serializer()`), `else -> ${name}.Unknown.serializer()`, '}'];
      if (!sb || props(sb.body).join('\n') !== want.join('\n')) problems.push(`${name}: serializer ${JSON.stringify(sb && props(sb.body))}`);
    }
  }
  return problems;
}

const ROW = /^ {4}([A-Z_]+)\("(\w+)", DoorKind\.(\w+), (true|false), (true|false), (true|false), listOf\(([^)]*)\), listOf\(([^)]*)\), (null|"[\w<>?]+")\)[,;]$/;
const names = (fields?: WireField[]) => (fields ?? []).map((f) => JSON.stringify(f.name)).join(', ');

/** Every way EngineDoors.kt differs from contractSchema()'s doors: each door once, each column its own. */
function doorProblems(text: string): string[] {
  const rows = text.split('\n').filter((line) => /^ {4}[A-Z_]+\(/.test(line));
  const problems: string[] = [];
  if (rows.length !== Object.keys(schema.doors).length) problems.push(`${rows.length} rows for ${Object.keys(schema.doors).length} doors`);
  for (const [name, door] of Object.entries(schema.doors) as [string, { kind: string; optionalDoor?: true; envelope?: true; bytes?: true; args: WireField[]; optionalArgs?: WireField[]; result?: WireType; settled?: WireType }][]) {
    const result = door.result ?? door.settled;
    const mine = rows.filter((row) => row.includes(`("${name}", `));
    if (mine.length !== 1) { problems.push(`${name}: ${mine.length} rows`); continue; }
    const want = [constant(name), name, door.kind.toUpperCase(), String(!!door.optionalDoor), String(!!door.envelope), String(!!door.bytes),
      names(door.args), names(door.optionalArgs), result ? JSON.stringify(kotlin(result) + (result.nullable ? '?' : '')) : 'null'];
    const got = mine[0].match(ROW)?.slice(1);
    if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${name}: ${JSON.stringify(got)} is not ${JSON.stringify(want)}`);
  }
  return problems;
}

/** `text` with the first `from` at or after the first line equal to `after` replaced by `to`; throws if absent. */
function mutate(text: string, after: string, from: string, to: string): string {
  const start = text.indexOf(`\n${after}\n`);
  const at = text.indexOf(from, start);
  if (start < 0 || at < 0) throw new Error(`mutation target missing: ${after} / ${from}`);
  return text.slice(0, at) + to + text.slice(at + from.length);
}

describe('US-25 AC54: the generated Kotlin matches the contract', () => {
  it('US-25 AC64, AC16h: optional fields Swift reads with Lenient or try? are read leniently', () => {
    const files = kotlinFiles();
    const all = Object.values(files).join('\n');
    const classes = ['MyData', 'MyDataProfile', 'Suggestion', 'SupplementsView', 'PhonePlanRows', 'CloudEraseAnswer', 'FailedEvent', 'MetricHistory', 'HealthRecordCounts'];
    for (const name of classes) {
      expect(all, name).toContain('@Serializable(with = ' + name + 'LenientSerializer::class)\n@KeepGeneratedSerializer\ndata class ' + name + '(');
      expect(all, name).toContain('internal object ' + name + 'LenientSerializer : KSerializer<' + name + '> {');
    }
    expect(all).toContain('internal fun <T> decodeLenient(');
    expect(all).toContain('markers = "markers"');
    expect(all).toContain('alcohol = "alcohol"');
    expect(all).toContain('falseFlags = setOf("chatErased", "cloudChatErased")');
  });

  it('every Kotlin file is checked in byte for byte, with its header, and the contract file carries the hash', () => {
    const files = kotlinFiles();
    expect(Object.keys(files).sort()).toEqual([...TYPES, DOORS].sort());
    for (const [path, text] of Object.entries(files)) {
      expect(read(path), path).toBe(text);
      expect(text.startsWith('// Generated from ios/engine/contract.ts'), path).toBe(true);
    }
    expect(Object.keys(files).filter(path => files[path].includes(contractHash()))).toEqual([CONTRACT]);
    expect(read(CONTRACT)).toContain(`const val BRIDGE = "${schema.bridge}"`);
    expect(read(CONTRACT)).toContain(`const val CONTRACT_HASH = "${contractHash()}"`);
  });

  it('every door in bridge-contract.json and bridge-optional.json has exactly one row, every column as the schema says', () => {
    const required = Object.keys(json('ios/engine/bridge-contract.json').doors);
    const optional = Object.keys(json('ios/engine/bridge-optional.json').optionalDoors);
    expect(required.length).toBeGreaterThan(20);
    expect(optional.length).toBeGreaterThan(5);
    expect(Object.keys(schema.doors).sort()).toEqual([...required, ...optional].sort());
    expect(doorProblems(read(DOORS))).toEqual([]);
  });

  it('US-25 AC72 names and reads the settled value, the whole envelope when saved travels beside it', () => {
    for (const [name, type] of Object.entries({
      ErasePhoneJson: 'PhoneEraseAnswer', ChatListJson: 'List<ChatConversation>', ChatMessagesJson: 'List<ChatMessage>', ChatDeleteJson: 'String', ChatRecordExchangeJson: 'ChatRecorded',
    })) {
      const source = name === 'ChatRecordExchangeJson' ? 'success' : 'success.getValue("value")';
      expect(allTypes).toContain(`fun read${name}(success: JsonObject): ${type} =\n    answers.decodeFromJsonElement(${source})`);
      expect(read(DOORS)).toMatch(new RegExp(`\\("${name[0].toLowerCase() + name.slice(1)}", DoorKind\\.SETTLE, .*, ${JSON.stringify(type).replace(/[<>]/g, '\\$&')}\\),`));
    }
  });

  it('US-25 AC72 reads each failure field alone and keeps a bare sync word', () => {
    expect(allTypes).toContain('fun readSyncedEvent(text: String): SyncedEvent = SyncedEvent(text)');
    expect(allTypes).toContain('fun readFailedEvent(text: String): FailedEvent?');
    expect(allTypes).toContain('kind = (fields["kind"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.let(::SyncFailureKind)');
    // As Swift's JSONDecoder: 3.0 and 1e2 read as an int; "3", 3.5 and an overflow do not.
    expect(allTypes).toContain('eraseEpoch = runCatching { (fields["eraseEpoch"] as? JsonPrimitive)?.takeUnless { it.isString }'
      + '?.content?.toBigDecimalOrNull()?.longValueExact() }.getOrNull(),');
    expect(allTypes).not.toContain('longOrNull');
    expect(allTypes).toContain('phase = (fields["phase"] as? JsonPrimitive)?.takeIf { it.isString }?.content');
  });

  it('every hashed and named type is declared, @Serializable, with exactly its fields in its own block', () => {
    const hashed = Object.keys(json('ios/engine/bridge-contract.json').types);
    expect(hashed.length).toBeGreaterThan(5);
    for (const name of hashed) expect(Object.keys(schema.types), name).toContain(name);
    // An optional field is nullable with a null default, so an older engine that leaves it out still decodes;
    // an int is a Long; an open enum is a value class, so a later value still decodes; a union keeps its tag.
    expect(typeProblems(allTypes)).toEqual([]);
    const optional = Object.values(schema.types).flatMap((s) => (s.type === 'object' ? s.fields : s.type === 'union' ? s.cases.flatMap((c) => c.fields) : []))
      .filter((f) => f.optional);
    expect(optional.length).toBeGreaterThan(10);
  });

  it('each file is structurally sound: balanced brackets, no Swift-only tokens, every referenced type declared', () => {
    for (const path of [...TYPES, DOORS]) {
      const text = read(path);
      expect(balanced(text), path).toBe(true);
      expect(swiftTokens(text), path).toEqual([]);
    }
    expect(undeclared(allTypes)).toEqual([]);
    expect(undeclared(read(DOORS))).toEqual([]);
  });

  describe('each check fails on a mutated copy of the real output', () => {
    const contract = allTypes;
    const doors = read(DOORS);
    type Break = [string, (text: string) => string, string];
    it.each<Break>([
      // `day` is optional in both Add and LabAdd: dropping it from LabAdd alone is caught in LabAdd's block.
      ['LabAdd\'s optional day not nullable', (t) => mutate(t, '    @SerialName("labAdd")', 'val day: String? = null', 'val day: String = null'), 'EngineEdit.labAdd'],
      ['Add\'s optional day without its default', (t) => mutate(t, '    @SerialName("add")', 'val day: String? = null', 'val day: String?'), 'EngineEdit.add'],
      ['an int as Int', (t) => mutate(t, 'data class HeightFeetInches(', 'val feet: Long', 'val feet: Int'), 'HeightFeetInches'],
      ['a union\'s discriminator', (t) => t.replace('("kind")\nsealed interface EngineFailure', '("type")\nsealed interface EngineFailure'), 'EngineFailure'],
      ['@Serializable dropped', (t) => t.replace('@Serializable(with = HealthRecordCountsLenientSerializer::class)\n@KeepGeneratedSerializer\ndata class HealthRecordCounts(', 'data class HealthRecordCounts('), 'HealthRecordCounts'],
      ['a declared case name lost', (t) => t.replace('val NOT_HELD = EraseHeldAnswer("none")', 'val NONE = EraseHeldAnswer("none")'), 'EraseHeldAnswer'],
      ['an open enum made closed', (t) => t.replace('value class CloudReason(val value: String) {', 'enum class CloudReason {'), 'CloudReason'],
      ['a case\'s tag', (t) => t.replace('@SerialName("refused")', '@SerialName("refusal")'), 'EngineFailure.refused'],
      // US-25 AC59: an open union's serializer and its Unknown case.
      ['an open union\'s case left to Unknown', (t) => t.replace('            "failed" -> UploadViewSection.Failed.serializer()\n', ''), 'UploadViewSection: serializer'],
      ['an open union without Unknown', (t) => t.replace('    data class Unknown(val kind: String) : UploadViewSection', '    data class Other(val kind: String) : UploadViewSection'), 'UploadViewSection: no Unknown'],
      ['an open union made closed', (t) => t.replace('@Serializable(with = UploadViewSectionSerializer::class)\nsealed', '@Serializable\nsealed'), 'UploadViewSection: annotations'],
    ])('EngineContract.kt: %s', (_what, change, named) => {
      const broken = change(contract);
      expect(broken).not.toBe(contract);
      expect(typeProblems(broken).join('\n')).toContain(named);
    });

    it.each<Break>([
      ['a door\'s kind swapped', (t) => t.replace('"applyEditJson", DoorKind.SYNC', '"applyEditJson", DoorKind.PROMISE'), 'applyEditJson'],
      ['a door renamed', (t) => t.replace('"labSearchJson"', '"labSearchJsn"'), 'labSearchJson'],
      ['the envelope column flipped', (t) => t.replace('"settledJson", DoorKind.SYNC, false, false', '"settledJson", DoorKind.SYNC, false, true'), 'settledJson'],
      ['the bytes column flipped', (t) => t.replace('"documentOriginal", DoorKind.PROMISE, true, true, true', '"documentOriginal", DoorKind.PROMISE, true, true, false'), 'documentOriginal'],
      ['an argument dropped', (t) => t.replace('listOf("recordJson", "metric", ', 'listOf("metric", '), 'historyJson'],
      ['an optional argument dropped', (t) => t.replace('listOf("series")', 'listOf()'), 'historyJson'],
      ['a typed answer lost', (t) => t.replace(/("convertJson".*), "UnitConversion"\),/, '$1, null),'), 'convertJson'],
      ['an optional door\'s typed answer lost', (t) => t.replace(/("uploadViewJson".*), "UploadView"\),/, '$1, null),'), 'uploadViewJson'],
    ])('EngineDoors.kt: %s', (_what, change, named) => {
      const broken = change(doors);
      expect(broken).not.toBe(doors);
      expect(doorProblems(broken).join('\n')).toContain(named);
    });

    it('the structural checks catch a dropped brace, a Swift line and an undeclared type', () => {
      expect(balanced(contract.replace(/\n}\n/, '\n'))).toBe(false);
      expect(swiftTokens(contract.replace('val drugName: String', 'let drugName: String'))).toEqual(['/\\blet\\s/']);
      expect(undeclared(contract.replace('val healthRecords: HealthRecordCounts?', 'val healthRecords: HealthRecordTally?'))).toEqual(['HealthRecordTally']);
      expect(balanced('val s = "{"\ndata class A(val x: List<String>)')).toBe(true);
    });
  });
});
