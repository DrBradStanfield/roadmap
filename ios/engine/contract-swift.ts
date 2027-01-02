// Generates the Swift side of the bridge from contract.ts (I-2 step 3), through one neutral
// description, contract.schema.json, that contract-kotlin.ts reads too. Checked in, not
// built: a clean clone builds with no generation step, and a review sees the Swift diff.
// contract-drift.test.ts fails when a checked-in file differs from what this writes.
import { createHash } from 'node:crypto';
import { bandStack, measures, sleepWords } from '../../packages/health-core/src/apple-health-display';
import { TREND_DAYS, TREND_FALLBACK, TREND_MINIMUM } from '../../packages/health-core/src/recent-trend';
import { EDIT, EVENTS, FAILURE, NATIVES, VALUES } from './contract';
import { eventPayloads } from './contract-reader-answers';
import { doors as contractDoors, groupedJson, bridgeContractJson, bridgeOptionalJson, caseName, doorWire, metaOf, wireType, type Named, type WireField, type WireType } from './contract-json';

/** Every file generated from contract.ts, by its path under ios/. */
export function generatedFiles(): Record<string, string> {
  return {
    'engine/bridge-contract.json': bridgeContractJson(),
    'engine/bridge-optional.json': bridgeOptionalJson(),
    'engine/contract.schema.json': contractSchemaJson(),
    'HealthRoadmap/Engine/Generated/AppleHealthDisplay.swift': appleHealthDisplaySwift(),
    'HealthRoadmap/Engine/Generated/EngineContract.swift': engineContractSwift(),
    'HealthRoadmap/Engine/Generated/EngineScreen.swift': answerFile('screen'),
    'HealthRoadmap/Engine/Generated/EngineDocuments.swift': answerFile('documents'),
    'HealthRoadmap/Engine/Generated/EngineAnswers.swift': answerFile('answers'),
    'HealthRoadmap/Engine/Generated/EngineDoors.swift': engineDoorsSwift(),
    'HealthRoadmap/Engine/Generated/EngineMoveTest.swift': answerFile('moveTest') + doorsSwift(TYPED_DOORS),
    'HealthRoadmap/Engine/Generated/EngineAppleHealthDays.swift': answerFile('appleHealthDays'),
    'HealthRoadmap/Engine/Generated/EngineLibraryReading.swift': answerFile('libraryReading') + doorsSwift(LIBRARY_DOORS),
    'HealthRoadmap/Engine/Generated/EngineOptionalAnswers.swift': engineOptionalAnswersSwift(),
    'HealthRoadmap/Engine/Generated/EngineSupplements.swift': answerFile('supplements') + doorsSwift(SHEET_DOORS),
    'HealthRoadmap/Engine/Generated/EngineUpload.swift': answerFile('upload') + doorsSwift(UPLOAD_DOORS),
    'HealthRoadmap/Engine/Generated/EnginePhoneWords.swift': answerFile('phoneWords') + doorsSwift(WORD_DOORS),
    'HealthRoadmap/Engine/Generated/EngineCloudStep.swift': answerFile('cloudStep') + doorsSwift(CLOUD_STEP_DOORS),
    'HealthRoadmap/Engine/Generated/EngineInbox.swift': answerFile('inbox') + doorsSwift(INBOX_DOORS),
  };
}

/** contract.schema.json: every door, its arguments and typed answer, and the named shapes. */
export function contractSchema() {
  const named = new Map<string, Named>();
  wireType(EDIT, named);
  wireType(FAILURE, named);
  const doors = Object.fromEntries(contractDoors.map(([name, door]) => [name, doorWire(door, named, true)]));
  return {
    about: 'Generated from ios/engine/contract.ts (npx tsx ios/scripts/gen-contract.ts): the bridge, neutral, for each platform\'s generator.',
    bridge: bridgeId(), natives: Object.keys(NATIVES), events: EVENTS, values: Object.keys(VALUES), doors,
    eventPayloads: Object.fromEntries(Object.entries(eventPayloads).map(([name, payload]) => [name, wireType(payload, named)])),
    types: Object.fromEntries([...named].sort(([a], [b]) => a.localeCompare(b))),
  };
}

export const contractSchemaJson = () => groupedJson(contractSchema());
/** The first 16 hex digits of contract.schema.json's SHA-256: the EngineContract files carry it. */
export const contractHash = () => createHash('sha256').update(contractSchemaJson()).digest('hex').slice(0, 16);
export const bridgeId = () => createHash('sha256').update(bridgeContractJson()).digest('hex').slice(0, 16);


const HEADER = `// Generated from ios/engine/contract.ts by \`npx tsx ios/scripts/gen-contract.ts\`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
`;

function swiftType(type: WireType): string {
  switch (type.type) {
    case 'string': return 'String';
    case 'number': return 'Double';
    case 'int': return 'Int';
    case 'bool': return 'Bool';
    case 'unknown': return 'OpaqueJSON';
    case 'bytes': return 'Data';
    case 'callback': return 'AnyObject';
    case 'map': return `[String: ${swiftType(type.items!)}]`;
    case 'array': return `[${swiftType(type.items!)}]`;
    case 'ref': return type.ref!;
  }
}
const fieldType = (field: WireField) => swiftType(field) + (field.optional || field.nullable ? '?' : '');
const quote = (text: string) => JSON.stringify(text);

function appleHealthDisplaySwift(): string {
  const cases = measures.map(m => {
    const unit = 'phoneUnit' in m ? m.phoneUnit : m.unit;
    return `        case .${m.key}:
            AppleHealthDisplay(topic: .${m.topic}, title: ${quote(m.title)}, unit: ${quote(unit)},
                               spokenUnit: ${quote(m.spokenUnit)}, decimals: ${m.decimals}, grouped: ${m.grouped})`;
  });
  return `// Generated from health-core by npx tsx ios/scripts/gen-contract.ts

struct AppleHealthDisplay {
    let topic: HealthTopic
    let title: String
    let unit: String
    let spokenUnit: String
    let decimals: Int
    let grouped: Bool

    static let order: [LiveMetric] = [${measures.map(m => '.' + m.key).join(', ')}]
    static let hour = ${quote(sleepWords.hour)}
    static let minute = ${quote(sleepWords.minute)}
    static let inBed = ${quote(sleepWords.inBed)}
    static let currentBandOpacity = ${bandStack.current}
    static let otherBandOpacity = ${bandStack.rest}
    static let trendDays = ${TREND_DAYS}
    static let trendMinimum = ${TREND_MINIMUM}
    static let trendFallback = ${TREND_FALLBACK}
}

extension LiveMetric {
    var display: AppleHealthDisplay {
        switch self {
${cases.join('\n')}
        }
    }
}
`;
}

/** EngineContract.swift: the bridge's facts and its wire types, Foundation only. */
export function engineContractSwift(): string {
  const schema = contractSchema();
  const lines = [HEADER, 'import Foundation', '', 'extension EngineRelease {',
    '    /// The native bridge this binary serves: the first 16 hex digits of the SHA-256 of',
    '    /// ios/engine/bridge-contract.json (generated from contract.ts).',
    `    static let bridge = ${quote(schema.bridge)}`,
    '    /// The first 16 hex digits of the SHA-256 of ios/engine/contract.schema.json.',
    `    static let contractHash = ${quote(contractHash())}`,
    '    /// Every door the engine must have (the contract\'s doors), checked by the self-test.',
    '    static let doors = [',
    ...chunk(requiredDoors(schema).map(quote), 6).map((row) => `        ${row.join(', ')},`),
    '    ]', '}', ...swiftTypes(schema, 'contract')];
  return lines.join('\n') + '\n';
}

/** EngineOptionalAnswers.swift: the types only an optional door's typed answer reaches (US-25 AC59),
 *  outside the hashed file, kept apart so each file stays small. */
export function engineOptionalAnswersSwift(schema = contractSchema()): string {
  return answerFile('optional', schema);
}

type Schema = ReturnType<typeof contractSchema>;
const typedAnswers = (schema: Schema, optional: boolean) => Object.values(schema.doors)
  .flatMap((door) => !!door.optionalDoor === optional ? [door.result, door.settled, door.refusal].filter((t): t is WireType => !!t) : []);
/** The named types no contract door's argument or answer nor the failure reaches: an optional door's alone. */
export function optionalOnly(schema: Schema): Set<string> {
  const contract = reached([metaOf(EDIT)!.id!, metaOf(FAILURE)!.id!, ...typedAnswers(schema, false), ...Object.values(schema.eventPayloads)], schema.types);
  return new Set(Object.keys(schema.types).filter((name) => !contract.has(name)));
}

export type Group = 'contract' | 'screen' | 'documents' | 'answers' | 'optional' | 'moveTest' | 'appleHealthDays' | 'libraryReading' | 'supplements' | 'inbox' | 'upload' | 'cloudStep' | 'phoneWords';

/** Keep shared edit and conversion types in the contract file on both platforms. */
export function typeGroup(schema: Schema) {
  const core = reached(['EngineEdit', 'EngineFailure', 'EditOutcome', 'UnitConversion'], schema.types);
  const screen = reached(['ScreenAnswer'], schema.types);
  const optional = optionalOnly(schema);
  const move = reached(['MoveTestAnswer', 'RemoveValueAnswer', 'OtherUnitOffer', 'TypedEntryResult', 'OnboardingAnswerResult'], schema.types);
  const days = reached(['AppleHealthDaysAnswer'], schema.types);
  // US-77 AC34: how a library page reads, in a file of its own so the optional answers stay under the size cap.
  const library = reached(['LibraryReading'], schema.types);
  // US-73 AC19: the screen's documents in a file of their own, so the screen's answers stay under the size cap.
  const documents = reached(['ShelfDocuments', 'TopicLabel', 'PhonePlanRows', 'HealthLayout'], schema.types);
  const figures = reached(['CardFigure'], schema.types);
  // US-06 AC36, US-79 AC29a: the supplement, medicine and blood test sheets' answers in a file of their own, so the optional answers stay under the size cap.
  const supplements = reached(['SupplementDoseSave', 'SupplementSearch', 'MedicineSheetSave', 'BloodTestSearch'], schema.types);
  const inbox = reached(['InboxAnswer'], schema.types);
  const upload = reached(['UploadViewFit'], schema.types);
  const words = reached(['PhoneWords'], schema.types);
  const cloudStep = reached(['CloudStep'], schema.types);
  return (name: string): Group => {
    if (core.has(name)) return 'contract';
    if (words.has(name)) return 'phoneWords';
    if (optional.has(name)) return move.has(name) ? 'moveTest' : days.has(name) ? 'appleHealthDays' : library.has(name) ? 'libraryReading' : supplements.has(name) ? 'supplements' : inbox.has(name) ? 'inbox' : upload.has(name) ? 'upload' : cloudStep.has(name) ? 'cloudStep' : 'optional';
    if (screen.has(name)) return documents.has(name) ? 'documents' : figures.has(name) ? 'libraryReading' : 'screen';
    return 'answers';
  };
}

function answerFile(group: Group, schema = contractSchema()): string {
  const whole = group === 'answers' ? Object.values(schema.doors).flatMap(({ settled }) =>
    settled?.whole ? ['', `extension ${swiftType(settled)}: SettledWhole {}`] : []) : [];
  return [HEADER, 'import Foundation', ...(group === 'inbox' || group === 'upload' ? ['import JavaScriptCore'] : []), ...swiftTypes(schema, group), ...whole].join('\n') + '\n';
}

function swiftTypes(schema: Schema, group: Group): string[] {
  const file = typeGroup(schema);
  // Unions reached from a result or the failure need a decoder.
  const read = reached([metaOf(FAILURE)!.id!, ...typedAnswers(schema, false), ...typedAnswers(schema, true), ...Object.values(schema.eventPayloads)], schema.types);
  // A type holding opaque JSON, at any depth, is not Hashable: OpaqueJSON is not.
  const hashable = (name: string) => !reached([name], schema.types).has(OPAQUE);
  return Object.entries(schema.types).filter(([name]) => file(name) === group).flatMap(([name, shape]) => {
    if (shape.type === 'enum') return ['', ...swiftEnum(name, shape.values, shape.open, shape.names)];
    if (shape.type === 'union') return ['', ...swiftUnion(name, shape, read.has(name), hashable(name))];
    if (group === 'screen' || group === 'documents' || group === 'answers') return ['', ...answerStruct(name, shape.fields)];
    return ['', ...swiftStruct(name, shape.fields, hashable(name))];
  });
}

const OPAQUE = '(opaque)';
/** The named types `from` reach through their fields, themselves included; OPAQUE when one holds opaque JSON. */
function reached(from: (string | WireType)[], types: Record<string, Named>): Set<string> {
  const seen = new Set<string>();
  const visit = (type: WireType): void => {
    if (type.type === 'unknown') seen.add(OPAQUE);
    else if (type.type === 'array' || type.type === 'map') visit(type.items!);
    else if (type.type === 'ref' && !seen.has(type.ref!)) {
      seen.add(type.ref!);
      const shape = types[type.ref!];
      if (!shape) throw new Error('Expected a named contract type');
      (shape.type === 'object' ? shape.fields : shape.type === 'union' ? shape.cases.flatMap((c) => c.fields) : []).forEach(visit);
    }
  };
  for (const root of from) visit(typeof root === 'string' ? { type: 'ref', ref: root } : root);
  return seen;
}

/** The contract's doors, the ones the engine must have, sorted by name. */
export const requiredDoors = (schema: ReturnType<typeof contractSchema>) =>
  Object.entries(schema.doors).filter(([, door]) => !('optionalDoor' in door)).map(([name]) => name).sort();

export function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, at) => items.slice(at * size, at * size + size));
}

// Keep the phone's native readers for URLs, tolerant fields and document blocks.
// Custom initializers live beside the views that own their fallback rules.
const native: Record<string, string> = {
  'HealthWrite.version': 'Int64',
  'MyDataProfile.alcohol': 'Lenient<MyData.Alcohol>', 'RecordMedicineRow.status': 'MyData.MedicineStatus',
  'Vo2MaxBand.band': 'Vo2MaxBand.Key', 'ShelfDocument.blocks': 'SentBlocks',
  'MetricHistory.singleReadingLine': 'Lenient<String>',
  'MetricHistory.markers': 'Lenient<[Lenient<HistoryMarker>]>',
  'Suggestion.link': 'URL', 'USProduct.url': 'URL', 'PlanReference.url': 'URL',
  // US-72 AC22: a later field of a save's answer reads as nil when it does not read, never failing the save.
  'HealthRecordCounts.held': 'Lenient<Bool>', 'HealthRecordCounts.lines': 'Lenient<[String]>',
};
const tolerant = new Set(['vo2Bands', 'medicines', 'egfr', 'screeningHistory', 'screeningResults', 'screeningResultQuestions', 'inputRanges', 'documents', 'alcoholAnswers', 'planRows', 'topicLabels', 'whtr']);
function answerStruct(name: string, fields: WireField[]): string[] {
  const custom = ['LibrarySection', 'ScreenPlan', 'ShelfDocuments'].includes(name);
  const hashable = ['LibraryLink', 'LibrarySummary', 'LibrarySource', 'MyDataRow', 'LatestValue', 'DocumentFile', 'ShelfDocument', 'EgfrRow', 'FormOption', 'RecordMedicineChoice',
    'RecordMedicineRow', 'ScreeningHistoryEntry', 'ScreeningView', 'Vo2MaxBand', 'ShelfNumberedItem', 'ScreeningPage', 'SheetTest', 'SheetChoices', 'SupplementSaved'].includes(name);
  const protocols = [custom ? '' : ['HealthWrite', 'FormOption', 'ShelfNumberedItem', 'RecordMedicineChoice', 'RecordMedicineRow', 'LibraryLink', 'ScreeningPage', 'SheetTest', 'SheetChoices', 'SupplementSaved'].includes(name) ? 'Codable' : 'Decodable',
    hashable ? 'Hashable' : 'Equatable', 'Sendable'];
  const properties = fields.map((field) => {
    // US-73 AC19, AC23, US-77 AC46, AC48, US-80: a later field inside a required shape reads as nil when it does not read, never failing its shape.
    const lenient = name === 'ScreenAnswer' && field.name === 'layout' || name === 'MyData' && tolerant.has(field.name) || name === 'Suggestion' && ['alcoholQuestion', 'figure'].includes(field.name)
      || name === 'SupplementsView' && ['layout', 'list'].includes(field.name) || name === 'PhonePlanRows' && ['egfrOnPage', 'listsPsa', 'offersPsa'].includes(field.name);
    const type = native[`${name}.${field.name}`] ?? (lenient ? `Lenient<${swiftType(field)}>` : swiftType(field));
    const fallback = name === 'CloudEraseAnswer' && field.type === 'bool';
    return `    ${field.optional ? 'var' : 'let'} ${field.name}: ${type}${!fallback && (field.optional || field.nullable) ? '?' : ''}`;
  });
  // US-25 AC16h. An erase may have landed even when its view cannot be read.
  // A bad epoch or phase must not hide a sign-in failure.
  if (name === 'CloudEraseAnswer' || name === 'FailedEvent') properties.push('',
    `    private enum Key: String, CodingKey { case ${fields.map((f) => f.name).join(', ')} }`,
    '    init(from decoder: Decoder) throws {', '        let c = try decoder.container(keyedBy: Key.self)',
    ...fields.map((f) => {
      const read = `c.decode(${swiftType(f)}.self, forKey: .${f.name})`;
      const value = !f.optional ? `try ${read}` : name === 'CloudEraseAnswer' && f.type === 'bool' ? `(try? ${read}) ?? false` : `try? ${read}`;
      return `        ${f.name} = ${value}`;
    }), '    }');
  // Swift stamps each view before handing it to the screen.
  if (name === 'CloudRecordView') properties.splice(fields.findIndex((f) => f.name === 'eraseEpoch'), 0, '    var order: Int? = nil');
  if (name === 'PlanCard') properties.push('    var hidesHeading = false',
    `    private enum CodingKeys: String, CodingKey { case ${fields.map((f) => f.name).join(', ')} }`);
  return [`struct ${name}: ${protocols.filter(Boolean).join(', ')} {`, ...properties, '}'];
}

function swiftStruct(name: string, fields: WireField[], hashable: boolean): string[] {
  if (fields.some((field) => field.const !== undefined)) throw new Error(`${name}: a constant field is read only in a union yet`);
  return [`struct ${name}: Codable, Equatable, ${hashable ? 'Hashable, ' : ''}Sendable {`, ...fields.map((field) => `    let ${field.name}: ${native[`${name}.${field.name}`] ?? swiftType(field)}${field.optional || field.nullable ? '?' : ''}`), '}'];
}

const SWIFT_KEYWORDS = new Set(['associatedtype', 'break', 'case', 'catch', 'class', 'continue', 'default', 'defer', 'deinit', 'do', 'else',
  'enum', 'extension', 'fallthrough', 'false', 'fileprivate', 'for', 'func', 'guard', 'if', 'import', 'in', 'init', 'inout', 'internal',
  'is', 'let', 'nil', 'operator', 'private', 'protocol', 'public', 'repeat', 'rethrows', 'return', 'self', 'static', 'struct', 'subscript',
  'super', 'switch', 'throw', 'throws', 'true', 'try', 'typealias', 'var', 'where', 'while']);

/** A named string enum: each value a case, its Swift name the value in camel case. An open one
 *  also has `unknown(text)` for any value it does not list; `allCases` lists the known ones. */
function swiftEnum(name: string, values: string[], open?: true, names?: Record<string, string>): string[] {
  // A Swift keyword (`defer`) is a case name in backticks.
  const swiftCase = (value: string) => {
    const plain = caseName(name, value, names);
    return SWIFT_KEYWORDS.has(plain) ? `\`${plain}\`` : plain;
  };
  if (!open) return [`enum ${name}: String, Codable, CaseIterable, Sendable {`, ...values.map((v) => `    case ${swiftCase(v)} = ${quote(v)}`), '}'];
  return [`enum ${name}: Codable, Hashable, Sendable {`, ...values.map((v) => `    case ${swiftCase(v)}`),
    '    /// A value this build does not list (a later engine added it), as it was sent.', '    case unknown(String)', '',
    `    static let allCases: [${name}] = [${values.map((v) => `.${swiftCase(v)}`).join(', ')}]`, '',
    '    init(rawValue: String) {', '        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)', '    }', '',
    '    var rawValue: String {', '        switch self {', ...values.map((v) => `        case .${swiftCase(v)}: return ${quote(v)}`),
    '        case .unknown(let text): return text', '        }', '    }', '',
    '    init(from decoder: Decoder) throws {', '        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))', '    }', '',
    '    func encode(to encoder: Encoder) throws {', '        var json = encoder.singleValueContainer()', '        try json.encode(rawValue)', '    }', '}'];
}

/** A discriminated union as an enum whose cases carry the fields, written with its tag; with
 *  `decodes`, read by it too, each constant checked. An open one also has `unknown(tag)` for a case
 *  it does not list (a later engine added it), read with no fields and written as its tag alone. */
function swiftUnion(name: string, union: Extract<Named, { type: 'union' }>, decodes: boolean, hashable: boolean): string[] {
  // Library sections skip a block that cannot decode, including a new kind.
  const library = name === 'LibraryBlock';
  const keys = [...new Set([union.discriminator, ...union.cases.flatMap((c) => c.fields.map((f) => f.name))])];
  const label = (field: WireField) => library && ['text', 'items'].includes(field.name) ? '' : `${field.name}: `;
  const param = (field: WireField) => `${label(field)}${fieldType(field)}${field.optional ? ' = nil' : ''}`;
  const cases = union.cases.map((c) => ({ ...c, params: c.fields.filter((f) => f.const === undefined) }));
  if (union.open && cases.some((c) => c.tag === 'unknown')) throw new Error(`${name}: an open union has no case "unknown" of its own`);
  const coding = library ? 'Decodable' : decodes ? 'Codable' : 'Encodable';
  const lines = [`enum ${name}: ${coding}, Equatable, ${hashable ? 'Hashable, ' : ''}Sendable {`];
  for (const c of cases) lines.push(`    case ${c.tag}${c.params.length ? `(${c.params.map(param).join(', ')})` : ''}`);
  if (union.open && !library) lines.push('    /// A case this build does not list (a later engine added it), by its tag.', '    case unknown(String)');
  lines.push('', `    private enum Key: String, CodingKey {`, `        case ${keys.join(', ')}`, '    }', '');
  if (decodes) {
    lines.push('    init(from decoder: Decoder) throws {', '        let json = try decoder.container(keyedBy: Key.self)',
      `        switch try json.decode(String.self, forKey: .${union.discriminator}) {`);
    const read = (f: WireField) => `${label(f)}json.${f.optional || f.nullable ? 'decodeIfPresent' : 'decode'}(${swiftType(f)}.self, forKey: .${f.name})`;
    for (const c of cases) {
      lines.push(`        case ${quote(c.tag)}:`);
      for (const f of c.fields.filter((f) => f.const !== undefined)) {
        lines.push(`            guard try json.decode(${swiftType(f)}.self, forKey: .${f.name}) == ${JSON.stringify(f.const)} else {`,
          `                throw DecodingError.dataCorruptedError(forKey: .${f.name}, in: json, debugDescription: "${name}: ${f.name} is not ${String(f.const)}")`, '            }');
      }
      lines.push(c.params.length ? `            self = try .${c.tag}(${c.params.map(read).join(', ')})` : `            self = .${c.tag}`);
    }
    if (library) return [...lines, '        default:',
      '            throw DecodingError.dataCorruptedError(forKey: .kind, in: json, debugDescription: "unknown block kind")',
      '        }', '    }', '}'];
    lines.push(`        case let tag:`, union.open ? '            self = .unknown(tag)'
      : `            throw DecodingError.dataCorruptedError(forKey: .${union.discriminator}, in: json, debugDescription: "${name}: no case \\(tag)")`,
      '        }', '    }', '');
  }
  lines.push('    func encode(to encoder: Encoder) throws {', '        var json = encoder.container(keyedBy: Key.self)', '        switch self {');
  for (const c of cases) {
    lines.push(`        case .${c.tag}${c.params.length ? `(${c.params.map((f) => `let ${f.name}`).join(', ')})` : ''}:`,
      `            try json.encode(${quote(c.tag)}, forKey: .${union.discriminator})`);
    // A constant is written as it is; a nullable field as null; one that is only optional is left out when nil.
    for (const f of c.fields) {
      lines.push(f.const !== undefined ? `            try json.encode(${JSON.stringify(f.const)}, forKey: .${f.name})`
        : `            try json.${f.optional && !f.nullable ? 'encodeIfPresent' : 'encode'}(${f.name}, forKey: .${f.name})`);
    }
  }
  if (union.open) lines.push('        case .unknown(let tag):', `            try json.encode(tag, forKey: .${union.discriminator})`);
  lines.push('        }', '    }', '}');
  return lines;
}

/** The library's optional doors, generated beside its reading types so EngineDoors.swift stays under the size cap. */
const LIBRARY_DOORS: readonly string[] = ['libraryReadingJson', 'libraryFigureJson', 'guideLinkFor'];

const INBOX_DOORS: readonly string[] = ['inboxStart', 'inboxRunJson'];
// The upload's doors that take `fits`, beside the FIT row's types.
const UPLOAD_DOORS: readonly string[] = ['uploadStepJson', 'uploadViewJson', 'uploadSavePlanJson', 'uploadSaveJson'];
const WORD_DOORS = ['phoneWordsJson'];
const CLOUD_STEP_DOORS = ['cloudStepJson', 'placeName'];
const TYPED_DOORS = ['typedEntryJson', 'onboardingAnswerJson'];
const SHEET_DOORS = ['bloodTestSearchJson', 'phoneHoldsJson'];
const APART = [...TYPED_DOORS, ...SHEET_DOORS, ...LIBRARY_DOORS, ...INBOX_DOORS, ...UPLOAD_DOORS, ...CLOUD_STEP_DOORS, ...WORD_DOORS];

function capitalized(name: string) {
  const first = name[0];
  if (!first) throw new Error('Expected a Swift name');
  return first.toUpperCase() + name.slice(1);
}

function doorsSwift(names: readonly string[], schema = contractSchema()): string {
  const methods = names.flatMap(name => {
    const door = schema.doors[name];
    if (!door) throw new Error(`Missing contract door ${name}`);
    return swiftDoor(name, door);
  });
  return ['', 'extension HealthEngine {', ...methods, '}'].join('\n') + '\n';
}

/** EngineDoors.swift: one typed method per door on HealthEngine, the app's only way to a door (the library's
 *  and the Inbox's optional doors, and the upload's that take `fits`, are in their own files). */
export function engineDoorsSwift(schema = contractSchema()): string {
  const lines = [HEADER, 'import Foundation', 'import JavaScriptCore', '', 'extension HealthEngine {'];
  // The manual import needs the whole medicine flow, including the list and choice save.
  const medicines = ['medicationRecordsRulesJson', 'medicationListJson', 'medicationReviewJson',
    'medicationImportJson', 'medicationReviewSaveJson'];
  for (const name of medicines) {
    if (!schema.doors[name]?.optionalDoor) throw new Error(`Expected ${name} to exist as an optional medicine door`);
  }
  lines.push('', '    static func medicineDoorsAvailable(_ optionalCall: (String) -> Bool) -> Bool {',
    ...medicines.map((name, i) => `        ${i ? '    && ' : ''}optionalCall("${name}")`), '    }',
    '', `    var sendsPhoneWords: Bool { ${WORD_DOORS.map((name) => `optionalCall(${quote(name)})`).join(' && ')} }`);
  for (const [name, door] of Object.entries(schema.doors)) if (!APART.includes(name)) lines.push(...swiftDoor(name, door));
  for (const [name, payload] of Object.entries(schema.eventPayloads)) {
    const method = `read${capitalized(name)}Event`;
    const type = swiftType(payload);
    lines.push('', `    static func ${method}(_ text: String) -> ${type}${payload.word ? '' : '?'} {`,
      payload.word ? `        ${type}(rawValue: text)` : `        try? JSONDecoder().decode(${type}.self, from: Data(text.utf8))`, '    }');
  }
  lines.push('}');
  return lines.join('\n') + '\n';
}

export type DoorSchema = Schema['doors'][string];

function swiftDoor(name: string, door: DoorSchema): string[] {
  const method = `door${capitalized(name)}`;
  // A contract argument is always sent; an optional trailing one only when given.
  const params = [...door.args.map((a) => `${a.name}: ${swiftType(a)}${a.nullable ? '?' : ''}`), ...(door.optionalArgs ?? []).map((a) => `${a.name}: ${swiftType(a)}? = nil`)];
  const value = (a: WireField) => (a.type === 'bytes' ? (a.nullable ? `${a.name}.map { arrayBuffer($0) as Any } ?? NSNull()` : `arrayBuffer(${a.name})`)
    : a.nullable ? `${a.name}.map { $0 as Any } ?? NSNull()` : a.name);
  const fixed = `[${door.args.map(value).join(', ')}]`;
  const body: string[] = [];
  let args = fixed;
  if (door.optionalArgs?.length) {
    body.push(`        var arguments: [Any] = ${fixed}`);
    door.optionalArgs.forEach((a, index) => {
      if (index) body.push(`        while ${a.name} != nil, arguments.count < ${door.args.length + index} { arguments.append(undefinedArgument) }`);
      body.push(`        if let ${a.name} { arguments.append(${value({ ...a, nullable: undefined })}) }`);
    });
    args = 'arguments';
  }
  // One expression is its own answer; after the argument lines, Swift needs `return`.
  const ret = body.length ? 'return ' : '';
  const call = door.optionalDoor ? 'optionalCall' : door.kind === 'promise' ? 'callAsync' : 'call';
  const answer = door.optionalDoor ? '?' : '';
  const doc = `    /// \`${name}\`: ${door.kind === 'settle' ? 'a settle door, read through settledJson' : door.kind === 'promise' ? 'answers a Promise' : 'answers at once'}${door.optionalDoor ? '; nil from an engine without it' : ''}.`;
  const signature = (generic: string, extra: string, returns: string, effects: string) =>
    `    func ${method}${generic}(${[...params, ...(extra ? [extra] : [])].join(', ')}) ${effects} -> ${returns} {`;
  if (door.result && door.bytes) throw new Error(`${name}: bytes have no text reader`);
  const type = door.result && swiftType(door.result) + (door.result.nullable ? '?' : '');
  // A bare word is not JSON: its open enum reads the text itself.
  const word = door.result?.word;
  // Parity and upload tests still compare the original JSON from these sync calls.
  const separateReader = ['numberJson', 'sectionsJson', 'fileNamesJson'].includes(name);
  const reader = word ? [
    '', `    static func read${method.slice(4)}(_ text: String) -> ${type} { ${type}(rawValue: text) }`,
  ] : type && (separateReader || door.optionalDoor || door.kind === 'promise') ? [
    '', door.optionalDoor ? `    /// \`${name}\`'s answer read as ${type}: a field this build does not know is ignored, an optional one left out is nil.`
      : `    /// Read the JSON reply from \`${name}\`.`,
    `    static func read${capitalized(name)}(_ text: String) throws -> ${type} {`,
    `        try JSONDecoder().decode(${type}.self, from: Data(text.utf8))`, '    }'] : [];
  if (door.kind === 'settle') {
    if (!door.settled) throw new Error(`${name}: missing settled answer`);
    const answer = swiftType(door.settled);
    return ['', doc, signature('', '', answer, 'throws'), ...body, `        ${ret}try settled(${answer}.self, ${quote(name)}, ${args})`, '    }'];
  }
  if (door.kind === 'promise') {
    // A bytes door has no text form: its value is an ArrayBuffer, which the text reader refuses.
    const text = door.bytes ? [] : ['', doc, signature('', '', `String${answer}`, 'async throws'), ...body, `        ${ret}try await ${call}(${quote(name)}, ${args}${door.optionalDoor ? ', read: HealthEngine.text' : ''})`, '    }'];
    return [...text,
      '', `    /// \`${name}\`, its settled value read by \`read\` on the engine's queue.`,
      signature('<T: Sendable>', 'read: @escaping (JSValue) throws -> T', `T${answer}`, 'async throws'), ...body, `        ${ret}try await ${call}(${quote(name)}, ${args}, read: read)`, '    }', ...reader];
  }
  if (word && !door.optionalDoor) throw new Error(`${name}: a bare word from a required sync door is not generated yet`);
  // A declared refusal field is read only on its own door's refusal (US-25 AC76).
  const refusal = door.refusal ? `, refusal: ${swiftType(door.refusal)}.self` : '';
  if (type && !door.optionalDoor && !separateReader) {
    return ['', doc, signature('', '', type, 'throws'), ...body, `        ${ret}try JSONDecoder().decode(${type}.self, from: Data(call(${quote(name)}, ${args}${refusal}).utf8))`, '    }'];
  }
  if (refusal) throw new Error(`${name}: a refusal field is read only on a typed sync door`);
  return ['', doc, signature('', '', `String${answer}`, 'throws'), ...body, `        ${ret}try ${call}(${quote(name)}, ${args})`, '    }', ...reader];
}
