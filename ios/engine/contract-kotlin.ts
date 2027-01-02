// Generates the Kotlin side of the bridge from the neutral contract.schema.json, as
// contract-swift.ts does the Swift side, for a later Android client (no Android app yet). Checked
// in, never built here: no Kotlin compiler runs in this repo, so the output keeps to plain
// kotlinx.serialization and contract-kotlin.test.ts checks its structure.
import { contractHash, contractSchema, chunk, typeGroup, requiredDoors, type DoorSchema, type Group } from './contract-swift';
import { caseName, type Named, type WireField, type WireType } from './contract-json';

const PACKAGE = 'com.drstanfield.healthroadmap.bridge';
const FOLDER = 'android/bridge/generated';

/** Every Kotlin file generated from the contract, by its path from the repo root. */
export function kotlinFiles(): Record<string, string> {
  return {
    [`${FOLDER}/EngineContract.kt`]: engineContractKotlin('contract'),
    [`${FOLDER}/EngineScreen.kt`]: engineContractKotlin('screen'),
    [`${FOLDER}/EngineDocuments.kt`]: engineContractKotlin('documents'),
    [`${FOLDER}/EngineAnswers.kt`]: engineContractKotlin('answers'),
    [`${FOLDER}/EngineMoveTest.kt`]: engineContractKotlin('moveTest'),
    [`${FOLDER}/EngineAppleHealthDays.kt`]: engineContractKotlin('appleHealthDays'),
    [`${FOLDER}/EngineLibraryReading.kt`]: engineContractKotlin('libraryReading'),
    [`${FOLDER}/EngineOptionalAnswers.kt`]: engineContractKotlin('optional'),
    [`${FOLDER}/EngineSupplements.kt`]: engineContractKotlin('supplements'),
    [`${FOLDER}/EngineInbox.kt`]: engineContractKotlin('inbox'),
    [`${FOLDER}/EngineUpload.kt`]: engineContractKotlin('upload'),
    [`${FOLDER}/EnginePhoneWords.kt`]: engineContractKotlin('phoneWords'),
    [`${FOLDER}/EngineCloudStep.kt`]: engineContractKotlin('cloudStep'),
    [`${FOLDER}/EngineDoors.kt`]: engineDoorsKotlin(),
  };
}

const HEADER = `// Generated from ios/engine/contract.ts, through ios/engine/contract.schema.json, by
// \`npx tsx ios/scripts/gen-contract.ts\` (ios/engine/contract-kotlin.ts). Never edit it:
// ios/engine/contract-kotlin.test.ts fails when it differs from what the contract generates.
`;

// Kotlin's hard keywords: quote a field such as a month's `when` with backticks.
const KEYWORDS = new Set(['as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in', 'interface', 'is',
  'null', 'object', 'package', 'return', 'super', 'this', 'throw', 'true', 'try', 'typealias', 'typeof', 'val', 'var', 'when', 'while']);

/** A Kotlin string literal: JSON's escapes, and `$` escaped so it never starts a template. */
const quote = (text: string) => JSON.stringify(text).replace(/\$/g, '\\$');
function pascal(name: string) {
  const first = name[0];
  if (!first) throw new Error('Expected a Kotlin name');
  return first.toUpperCase() + name.slice(1);
}
/** `sign-in` and `applyEditJson` as SIGN_IN and APPLY_EDIT_JSON. */
const constant = (name: string) => name.replace(/-/g, '_').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();

function kotlinType(type: WireType): string {
  switch (type.type) {
    case 'string': return 'String';
    case 'number': return 'Double';
    case 'int': return 'Long'; // a JavaScript safe integer can pass Int's 32 bits
    case 'bool': return 'Boolean';
    case 'unknown': return 'JsonElement';
    case 'map': return `kotlin.collections.Map<String, ${kotlinType(type.items!)}>`;
    case 'array': return `kotlin.collections.List<${kotlinType(type.items!)}>`;
    case 'ref': return type.ref!;
    case 'bytes': case 'callback': throw new Error(`a ${type.type} is an argument only, never in a wire type`);
  }
}

/** A field as a constructor property. Optional: nullable with a null default, so a field an older
 *  engine leaves out still decodes. Nullable only: the key is always sent, maybe as null. */
function property(field: WireField): string {
  const name = KEYWORDS.has(field.name) ? '`' + field.name + '`' : field.name;
  if (field.const !== undefined) return `@EncodeDefault val ${name}: ${kotlinType(field)} = ${JSON.stringify(field.const)}`;
  return `val ${name}: ${kotlinType(field)}${field.optional || field.nullable ? '?' : ''}${field.optional ? ' = null' : ''}`;
}

const params = (fields: WireField[], indent: string) => fields.map((f, at) => `${indent}${property(f)}${at < fields.length - 1 ? ',' : ''}`);

// kotlinx.serialization's own Long, Double and Boolean read a quoted "3", "70.5" or "true", and its Long
// refuses an integral 3.0; Swift's JSONDecoder does the opposite. @file:UseSerializers replaces them in
// each generated type file (checked with Kotlin 2.2.21 and kotlinx-serialization 1.9.0).
const STRICT_FILE = '@file:UseSerializers(StrictLongSerializer::class, StrictDoubleSerializer::class, StrictBooleanSerializer::class)';

const STRICT_PRIMITIVES = `// Read as Swift's JSONDecoder does: a quoted number is not an int, and an int is any integral
// number that fits (3.0 and 1e2 read, 3.5 does not).
internal fun strictLong(value: JsonPrimitive): Long? {
    if (value.isString || value is JsonNull) return null
    return value.content.toLongOrNull()
        ?: runCatching { value.content.toBigDecimalOrNull()?.longValueExact() }.getOrNull()
}

internal object StrictLongSerializer : KSerializer<Long> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("StrictLong", PrimitiveKind.LONG)
    override fun serialize(encoder: Encoder, value: Long) = encoder.encodeLong(value)
    override fun deserialize(decoder: Decoder): Long {
        val json = decoder as? JsonDecoder ?: return decoder.decodeLong()
        val value = json.decodeJsonElement() as? JsonPrimitive
        return value?.let(::strictLong) ?: throw SerializationException("Expected a JSON integer, got $value")
    }
}

internal object StrictDoubleSerializer : KSerializer<Double> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("StrictDouble", PrimitiveKind.DOUBLE)
    override fun serialize(encoder: Encoder, value: Double) = encoder.encodeDouble(value)
    override fun deserialize(decoder: Decoder): Double {
        val json = decoder as? JsonDecoder ?: return decoder.decodeDouble()
        val value = json.decodeJsonElement() as? JsonPrimitive
        val number = if (value == null || value.isString || value is JsonNull) null else value.content.toDoubleOrNull()
        return number?.takeIf { it.isFinite() } ?: throw SerializationException("Expected a JSON number, got $value")
    }
}

internal object StrictBooleanSerializer : KSerializer<Boolean> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("StrictBoolean", PrimitiveKind.BOOLEAN)
    override fun serialize(encoder: Encoder, value: Boolean) = encoder.encodeBoolean(value)
    override fun deserialize(decoder: Decoder): Boolean {
        val json = decoder as? JsonDecoder ?: return decoder.decodeBoolean()
        val value = json.decodeJsonElement() as? JsonPrimitive
        return (if (value == null || value.isString) null else value.content.toBooleanStrictOrNull())
            ?: throw SerializationException("Expected a JSON boolean, got $value")
    }
}`.split('\n');

/** EngineContract.kt: the bridge's facts and its wire types. */
function engineContractKotlin(group: Group): string {
  const schema = contractSchema();
  const list = (names: readonly string[]) => chunk(names.map(quote), 6).map((row, at, rows) => `        ${row.join(', ')}${at < rows.length - 1 ? ',' : ''}`);
  const file = typeGroup(schema);
  const types = Object.entries(schema.types).filter(([name]) => file(name) === group);
  const open = types.some(([, shape]) => shape.type === 'union' && shape.open);
  const lines = [HEADER, '@file:OptIn(ExperimentalSerializationApi::class)', STRICT_FILE, '', `package ${PACKAGE}`, '',
    ...(open ? ['import kotlinx.serialization.DeserializationStrategy'] : []),
    'import kotlinx.serialization.EncodeDefault', 'import kotlinx.serialization.ExperimentalSerializationApi',
    'import kotlinx.serialization.SerialName', 'import kotlinx.serialization.Serializable', 'import kotlinx.serialization.UseSerializers',
    ...(group === 'contract' ? ['import kotlinx.serialization.KSerializer', 'import kotlinx.serialization.SerializationException',
      'import kotlinx.serialization.descriptors.PrimitiveKind', 'import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor',
      'import kotlinx.serialization.descriptors.SerialDescriptor', 'import kotlinx.serialization.encoding.Decoder', 'import kotlinx.serialization.encoding.Encoder',
      'import kotlinx.serialization.json.JsonDecoder', 'import kotlinx.serialization.json.JsonNull', 'import kotlinx.serialization.json.JsonPrimitive'] : []),
    ...(group === 'answers' ? ['import kotlinx.serialization.json.Json', 'import kotlinx.serialization.json.JsonObject', 'import kotlinx.serialization.json.JsonPrimitive',
      'import kotlinx.serialization.json.decodeFromJsonElement'] : []),
    'import kotlinx.serialization.json.JsonClassDiscriminator',
    ...(open ? ['import kotlinx.serialization.json.JsonContentPolymorphicSerializer'] : []), 'import kotlinx.serialization.json.JsonElement',
    ...(open ? ['import kotlinx.serialization.json.contentOrNull', 'import kotlinx.serialization.json.jsonObject', 'import kotlinx.serialization.json.jsonPrimitive'] : []), '',
    '// Decode with Json { ignoreUnknownKeys = true }: a later engine may add an optional field.', '',
  ];
  if (group === 'contract') lines.push('object EngineBridge {',
    '    /** The native bridge: the first 16 hex digits of the SHA-256 of ios/engine/bridge-contract.json. */',
    `    const val BRIDGE = ${quote(schema.bridge)}`,
    '    /** The first 16 hex digits of the SHA-256 of ios/engine/contract.schema.json. */',
    `    const val CONTRACT_HASH = ${quote(contractHash())}`,
    '    /** Every door the engine must have (the contract\'s doors). */',
    '    val DOORS: kotlin.collections.List<String> = listOf(', ...list(requiredDoors(schema)), '    )',
    '    /** The natives the host supplies to the engine. */',
    '    val NATIVES: kotlin.collections.List<String> = listOf(', ...list(schema.natives), '    )',
    '    /** The events the engine sends the host. */',
    '    val EVENTS: kotlin.collections.List<String> = listOf(', ...list(schema.events), '    )',
    '    /** The values the engine publishes (its version, the record schema it writes). */',
    '    val VALUES: kotlin.collections.List<String> = listOf(', ...list(schema.values), '    )',
    '}');
  for (const [name, shape] of types) {
    lines.push('', ...(shape.type === 'object' ? kotlinClass(name, shape.fields) : shape.type === 'enum' ? kotlinEnum(name, shape.values, shape.open, shape.names) : kotlinUnion(name, shape)));
  }
  if (group === 'answers') {
    lines.push('', '// Each reader takes a success envelope: its caller checks ok first.', 'private val answers = Json { ignoreUnknownKeys = true }');
    for (const [name, { settled }] of Object.entries(schema.doors)) {
      if (!settled) continue;
      lines.push('', `fun read${pascal(name)}(success: JsonObject): ${kotlinType(settled)} =`,
        `    answers.decodeFromJsonElement(${settled.whole ? 'success' : 'success.getValue("value")'})`);
    }
    for (const [name, payload] of Object.entries(schema.eventPayloads)) {
      const type = kotlinType(payload);
      const head = `fun read${pascal(name)}Event(text: String): ${type}`;
      if (payload.word) {
        lines.push('', `${head} = ${type}(text)`);
        continue;
      }
      const shape = schema.types[type];
      if (shape?.type !== 'object' || shape.fields.some(f => !f.optional)) throw new Error(`${name}: expected optional event fields`);
      // Read as Swift's JSONDecoder does: a quoted number is not an int, and an int is any integral
      // number that fits (3.0 and 1e2 read, 3.5 does not).
      const field = (f: WireField) => {
        const token = `        ${f.name} = (fields[${quote(f.name)}] as? JsonPrimitive)`;
        if (f.type === 'int') return `        ${f.name} = (fields[${quote(f.name)}] as? JsonPrimitive)?.let(::strictLong),`;
        const text = token + '?.takeIf { it.isString }?.content';
        if (f.type === 'string') return text + ',';
        const shape = f.ref && schema.types[f.ref];
        if (shape && shape.type === 'enum' && shape.open) return text + `?.let(::${f.ref}),`;
        throw new Error(`${name}.${f.name}: unsupported event field`);
      };
      lines.push('', `${head}? {`, '    val fields = runCatching { answers.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: return null',
        `    return ${type}(`, ...shape.fields.map(field),
        '    )', '}');
    }
  }
  if (group === 'contract') lines.push('', ...STRICT_PRIMITIVES);
  return lines.join('\n') + '\n';
}

function kotlinClass(name: string, fields: WireField[]): string[] {
  if (fields.some((field) => field.const !== undefined)) throw new Error(`${name}: a constant field is read only in a union yet`);
  return ['@Serializable', `data class ${name}(`, ...params(fields, '    '), ')'];
}

/** A closed enum as an enum class; an open one as a string value class, so a value a later engine
 *  adds still decodes, with the values this build knows as constants. */
function kotlinEnum(name: string, values: string[], open?: true, names?: Record<string, string>): string[] {
  // Swift's case name, in Kotlin's constant case: both clients name a value alike.
  const member = (value: string) => constant(caseName(name, value, names));
  if (!open) return ['@Serializable', `enum class ${name} {`, ...values.map((v, at) => `    @SerialName(${quote(v)}) ${member(v)}${at < values.length - 1 ? ',' : ''}`), '}'];
  return ['@Serializable', '@JvmInline', `value class ${name}(val value: String) {`, '    companion object {',
    ...values.map((v) => `        val ${member(v)} = ${name}(${quote(v)})`),
    `        val KNOWN: kotlin.collections.List<${name}> = listOf(${values.map(member).join(', ')})`, '    }', '}'];
}

/** A discriminated union as a sealed interface, each case a class nested in it under its tag. An open
 *  one is read by its own serializer, which picks the case by its tag and reads a tag it does not list
 *  as `Unknown`, so a case a later engine adds still decodes. */
function kotlinUnion(name: string, union: Extract<Named, { type: 'union' }>): string[] {
  const serializer = `${name}Serializer`;
  const lines = union.open ? [`@Serializable(with = ${serializer}::class)`, `sealed interface ${name} {`]
    : ['@Serializable', `@JsonClassDiscriminator(${quote(union.discriminator)})`, `sealed interface ${name} {`];
  const caseNames = new Set(union.cases.map((c) => pascal(c.tag)));
  if (union.open && caseNames.has('Unknown')) throw new Error(`${name}: an open union has no case "unknown" of its own`);
  for (const c of union.cases) {
    const refs = c.fields.flatMap((f) => [f.ref, f.items?.ref]).filter((ref) => ref && caseNames.has(ref));
    if (refs.length) throw new Error(`${name}.${c.tag}: a case would hide the type ${refs[0]}`);
    lines.push('', '    @Serializable', `    @SerialName(${quote(c.tag)})`);
    lines.push(...(c.fields.length ? [`    data class ${pascal(c.tag)}(`, ...params(c.fields, '        '), `    ) : ${name}`]
      : [`    object ${pascal(c.tag)} : ${name}`]));
  }
  if (!union.open) return [...lines, '}'];
  lines.push('', '    /** A case this build does not list (a later engine added it), by its tag. */', '    @Serializable',
    `    data class Unknown(val ${union.discriminator}: String) : ${name}`, '}', '',
    `/** ${name} read by its ${quote(union.discriminator)}: a tag this build does not list reads as Unknown. */`,
    `object ${serializer} : JsonContentPolymorphicSerializer<${name}>(${name}::class) {`,
    `    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<${name}> =`,
    `        when (element.jsonObject[${quote(union.discriminator)}]?.jsonPrimitive?.contentOrNull) {`,
    ...union.cases.map((c) => `            ${quote(c.tag)} -> ${name}.${pascal(c.tag)}.serializer()`),
    `            else -> ${name}.Unknown.serializer()`, '        }', '}');
  return lines;
}

/** EngineDoors.kt: each door's name, kind and arguments, for an Android host to call it by. */
export function engineDoorsKotlin(): string {
  const schema = contractSchema();
  const entries = Object.entries(schema.doors) as [string, DoorSchema][];
  const names = (args: WireField[] | undefined) => `listOf(${(args ?? []).map((a) => quote(a.name)).join(', ')})`;
  // A settle door's declared answer is its result too: readXxx in EngineAnswers.kt reads it.
  const result = (door: DoorSchema) => door.result ?? door.settled;
  const rows = entries.map(([name, door], at) => `    ${constant(name)}(${quote(name)}, DoorKind.${door.kind.toUpperCase()}, ${!!door.optionalDoor}, `
    + `${!!door.envelope}, ${!!door.bytes}, ${names(door.args)}, ${names(door.optionalArgs)}, ${result(door) ? quote(kotlinType(result(door)!) + (result(door)!.nullable ? '?' : '')) : 'null'})${at < entries.length - 1 ? ',' : ';'}`);
  if (new Set(entries.map(([name]) => constant(name))).size !== entries.length) throw new Error('two doors share a Kotlin constant');
  return [HEADER, `package ${PACKAGE}`, '',
    '/** How a door answers: SYNC at once, PROMISE a Promise, SETTLE a value read through settledJson. */',
    'enum class DoorKind { SYNC, PROMISE, SETTLE }', '',
    '/**',
    ' * Every door: its name in the engine, its kind, whether it is optional (outside the bridge id: an',
    ' * engine without it reads as the feature unavailable), whether it answers the failure envelope,',
    ' * whether its answer is bytes, its contract arguments, its optional trailing arguments, and its',
    ' * typed answer (a generated type), or null for an answer read as JSON text.',
    ' */',
    'enum class EngineDoor(',
    '    val wireName: String,', '    val kind: DoorKind,', '    val optional: Boolean,', '    val envelope: Boolean,',
    '    val bytes: Boolean,', '    val args: kotlin.collections.List<String>,', '    val optionalArgs: kotlin.collections.List<String>,', '    val result: String?',
    ') {', ...rows, '}'].join('\n') + '\n';
}
