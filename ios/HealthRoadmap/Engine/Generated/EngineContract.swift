// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.

import Foundation

extension EngineRelease {
    /// The native bridge this binary serves: the first 16 hex digits of the SHA-256 of
    /// ios/engine/bridge-contract.json (generated from contract.ts).
    static let bridge = "7f19eeb6cad4bb11"
    /// The first 16 hex digits of the SHA-256 of ios/engine/contract.schema.json.
    static let contractHash = "f91102c9cc2c1d6e"
    /// Every door the engine must have (the contract's doors), checked by the self-test.
    static let doors = [
        "aboutPageFor", "applyEditJson", "chatContextJson", "chatDeleteJson", "chatEditsJson", "chatListJson",
        "chatMessagesJson", "chatRecordExchangeJson", "cloudClose", "cloudEdit", "cloudErase", "cloudFlush",
        "cloudHidden", "cloudOpen", "cloudRefresh", "cloudVisible", "convertJson", "documentSave",
        "erasePhoneJson", "fileNamesJson", "healthWritesJson", "historyJson", "libraryIndexJson", "libraryPageJson",
        "mergeJson", "newRecordJson", "numberJson", "planJson", "remindersJson", "screenJson",
        "sectionsJson", "settledJson",
    ]
}

struct ChatMedicationRow: Codable, Equatable, Hashable, Sendable {
    let medicationKey: String
    let drugName: String
    let doseValue: Double?
    let doseUnit: String?
}

enum CloudReason: Codable, Hashable, Sendable {
    case signIn
    case tooNew
    case storageFull
    case unreachable
    case notOpen
    case noOriginal
    case differentRecord
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [CloudReason] = [.signIn, .tooNew, .storageFull, .unreachable, .notOpen, .noOriginal, .differentRecord]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .signIn: return "sign-in"
        case .tooNew: return "too-new"
        case .storageFull: return "storage-full"
        case .unreachable: return "unreachable"
        case .notOpen: return "not-open"
        case .noOriginal: return "no-original"
        case .differentRecord: return "different-record"
        case .unknown(let text): return text
        }
    }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        try json.encode(rawValue)
    }
}

struct EditOutcome: Codable, Equatable, Hashable, Sendable {
    let ok: Bool
    let record: String?
    let erase: String?
    let healthRecords: HealthRecordCounts?
}

enum EngineEdit: Encodable, Equatable, Sendable {
    case profile(sex: String? = nil, birthYear: Double? = nil, birthMonth: Double? = nil, height: Double? = nil, heightFeet: Double? = nil, heightInches: Double? = nil)
    case bloodPressure(systolic: Double, diastolic: Double, day: String, replace: Bool? = nil, seenIds: [String]? = nil)
    case units(unitSystem: String)
    case alcohol(alcohol: String?)
    case lpaUnit(unit: String)
    case add(metric: String, value: Double, day: String? = nil)
    case correct(id: String, value: Double)
    case medication(medicationKey: String, drugName: String, doseValue: Double? = nil, doseUnit: String? = nil)
    case supplement(supplementKey: String, supplementName: String, doseValue: Double? = nil, doseUnit: String? = nil, status: String, startedAt: String? = nil)
    case appleHealth(samples: [HealthSample])
    case healthRecords(records: [HealthRecord])
    case medicationField(field: String, value: String)
    case medicine(key: String, status: String, drug: String?, dose: Double?)
    case screening(key: String, value: String, seen: ScreeningSeen? = nil)
    case customSupplement(name: String)
    case screeningTest(screening: String, method: String, date: String, result: String?)
    case screeningTestCorrect(id: String?, screening: String, method: String, date: String, result: String?)
    case screeningTestRetract(screening: String, id: String?)
    case labAdd(series: String, value: Double, day: String? = nil, unit: String? = nil)
    case labAddName(name: String, value: Double, unit: String, day: String? = nil)
    case chatEdits(part: String, edits: OpaqueJSON, today: String, seen: OpaqueJSON? = nil)
    case chatUndo(medications: [ChatMedicationRow], written: [ChatMedicationRow]? = nil)

    private enum Key: String, CodingKey {
        case kind, sex, birthYear, birthMonth, height, heightFeet, heightInches, systolic, diastolic, day, replace, seenIds, unitSystem, alcohol, unit, metric, value, id, medicationKey, drugName, doseValue, doseUnit, supplementKey, supplementName, status, startedAt, samples, records, field, key, drug, dose, seen, name, screening, method, date, result, series, part, edits, today, medications, written
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .profile(let sex, let birthYear, let birthMonth, let height, let heightFeet, let heightInches):
            try json.encode("profile", forKey: .kind)
            try json.encodeIfPresent(sex, forKey: .sex)
            try json.encodeIfPresent(birthYear, forKey: .birthYear)
            try json.encodeIfPresent(birthMonth, forKey: .birthMonth)
            try json.encodeIfPresent(height, forKey: .height)
            try json.encodeIfPresent(heightFeet, forKey: .heightFeet)
            try json.encodeIfPresent(heightInches, forKey: .heightInches)
        case .bloodPressure(let systolic, let diastolic, let day, let replace, let seenIds):
            try json.encode("bloodPressure", forKey: .kind)
            try json.encode(systolic, forKey: .systolic)
            try json.encode(diastolic, forKey: .diastolic)
            try json.encode(day, forKey: .day)
            try json.encodeIfPresent(replace, forKey: .replace)
            try json.encodeIfPresent(seenIds, forKey: .seenIds)
        case .units(let unitSystem):
            try json.encode("units", forKey: .kind)
            try json.encode(unitSystem, forKey: .unitSystem)
        case .alcohol(let alcohol):
            try json.encode("alcohol", forKey: .kind)
            try json.encode(alcohol, forKey: .alcohol)
        case .lpaUnit(let unit):
            try json.encode("lpaUnit", forKey: .kind)
            try json.encode(unit, forKey: .unit)
        case .add(let metric, let value, let day):
            try json.encode("add", forKey: .kind)
            try json.encode(metric, forKey: .metric)
            try json.encode(value, forKey: .value)
            try json.encodeIfPresent(day, forKey: .day)
        case .correct(let id, let value):
            try json.encode("correct", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(value, forKey: .value)
        case .medication(let medicationKey, let drugName, let doseValue, let doseUnit):
            try json.encode("medication", forKey: .kind)
            try json.encode(medicationKey, forKey: .medicationKey)
            try json.encode(drugName, forKey: .drugName)
            try json.encode(doseValue, forKey: .doseValue)
            try json.encode(doseUnit, forKey: .doseUnit)
        case .supplement(let supplementKey, let supplementName, let doseValue, let doseUnit, let status, let startedAt):
            try json.encode("supplement", forKey: .kind)
            try json.encode(supplementKey, forKey: .supplementKey)
            try json.encode(supplementName, forKey: .supplementName)
            try json.encode(doseValue, forKey: .doseValue)
            try json.encode(doseUnit, forKey: .doseUnit)
            try json.encode(status, forKey: .status)
            try json.encodeIfPresent(startedAt, forKey: .startedAt)
        case .appleHealth(let samples):
            try json.encode("appleHealth", forKey: .kind)
            try json.encode(samples, forKey: .samples)
        case .healthRecords(let records):
            try json.encode("healthRecords", forKey: .kind)
            try json.encode(records, forKey: .records)
        case .medicationField(let field, let value):
            try json.encode("medicationField", forKey: .kind)
            try json.encode(field, forKey: .field)
            try json.encode(value, forKey: .value)
        case .medicine(let key, let status, let drug, let dose):
            try json.encode("medicine", forKey: .kind)
            try json.encode(key, forKey: .key)
            try json.encode(status, forKey: .status)
            try json.encode(drug, forKey: .drug)
            try json.encode(dose, forKey: .dose)
        case .screening(let key, let value, let seen):
            try json.encode("screening", forKey: .kind)
            try json.encode(key, forKey: .key)
            try json.encode(value, forKey: .value)
            try json.encodeIfPresent(seen, forKey: .seen)
        case .customSupplement(let name):
            try json.encode("customSupplement", forKey: .kind)
            try json.encode(name, forKey: .name)
        case .screeningTest(let screening, let method, let date, let result):
            try json.encode("screeningTest", forKey: .kind)
            try json.encode(screening, forKey: .screening)
            try json.encode(method, forKey: .method)
            try json.encode(date, forKey: .date)
            try json.encode(result, forKey: .result)
        case .screeningTestCorrect(let id, let screening, let method, let date, let result):
            try json.encode("screeningTestCorrect", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(screening, forKey: .screening)
            try json.encode(method, forKey: .method)
            try json.encode(date, forKey: .date)
            try json.encode(result, forKey: .result)
        case .screeningTestRetract(let screening, let id):
            try json.encode("screeningTestRetract", forKey: .kind)
            try json.encode(screening, forKey: .screening)
            try json.encode(id, forKey: .id)
        case .labAdd(let series, let value, let day, let unit):
            try json.encode("labAdd", forKey: .kind)
            try json.encode(series, forKey: .series)
            try json.encode(value, forKey: .value)
            try json.encodeIfPresent(day, forKey: .day)
            try json.encodeIfPresent(unit, forKey: .unit)
        case .labAddName(let name, let value, let unit, let day):
            try json.encode("labAddName", forKey: .kind)
            try json.encode(name, forKey: .name)
            try json.encode(value, forKey: .value)
            try json.encode(unit, forKey: .unit)
            try json.encodeIfPresent(day, forKey: .day)
        case .chatEdits(let part, let edits, let today, let seen):
            try json.encode("chatEdits", forKey: .kind)
            try json.encode(part, forKey: .part)
            try json.encode(edits, forKey: .edits)
            try json.encode(today, forKey: .today)
            try json.encodeIfPresent(seen, forKey: .seen)
        case .chatUndo(let medications, let written):
            try json.encode("chatUndo", forKey: .kind)
            try json.encode(medications, forKey: .medications)
            try json.encodeIfPresent(written, forKey: .written)
        }
    }
}

enum EngineFailure: Codable, Equatable, Hashable, Sendable {
    case refused(reason: RefusalReason, message: String, existingId: String? = nil)
    case cloud(reason: CloudReason, message: String, switchMessage: String? = nil)
    case failed(reason: FailedReason, message: String)

    private enum Key: String, CodingKey {
        case kind, ok, reason, message, existingId, switchMessage
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "refused":
            guard try json.decode(Bool.self, forKey: .ok) == false else {
                throw DecodingError.dataCorruptedError(forKey: .ok, in: json, debugDescription: "EngineFailure: ok is not false")
            }
            self = try .refused(reason: json.decode(RefusalReason.self, forKey: .reason), message: json.decode(String.self, forKey: .message), existingId: json.decodeIfPresent(String.self, forKey: .existingId))
        case "cloud":
            guard try json.decode(Bool.self, forKey: .ok) == false else {
                throw DecodingError.dataCorruptedError(forKey: .ok, in: json, debugDescription: "EngineFailure: ok is not false")
            }
            self = try .cloud(reason: json.decode(CloudReason.self, forKey: .reason), message: json.decode(String.self, forKey: .message), switchMessage: json.decodeIfPresent(String.self, forKey: .switchMessage))
        case "failed":
            guard try json.decode(Bool.self, forKey: .ok) == false else {
                throw DecodingError.dataCorruptedError(forKey: .ok, in: json, debugDescription: "EngineFailure: ok is not false")
            }
            self = try .failed(reason: json.decode(FailedReason.self, forKey: .reason), message: json.decode(String.self, forKey: .message))
        case let tag:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: json, debugDescription: "EngineFailure: no case \(tag)")
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .refused(let reason, let message, let existingId):
            try json.encode("refused", forKey: .kind)
            try json.encode(false, forKey: .ok)
            try json.encode(reason, forKey: .reason)
            try json.encode(message, forKey: .message)
            try json.encodeIfPresent(existingId, forKey: .existingId)
        case .cloud(let reason, let message, let switchMessage):
            try json.encode("cloud", forKey: .kind)
            try json.encode(false, forKey: .ok)
            try json.encode(reason, forKey: .reason)
            try json.encode(message, forKey: .message)
            try json.encodeIfPresent(switchMessage, forKey: .switchMessage)
        case .failed(let reason, let message):
            try json.encode("failed", forKey: .kind)
            try json.encode(false, forKey: .ok)
            try json.encode(reason, forKey: .reason)
            try json.encode(message, forKey: .message)
        }
    }
}

enum FailedReason: Codable, Hashable, Sendable {
    case engineError
    case invalidRecord
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [FailedReason] = [.engineError, .invalidRecord]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .engineError: return "engine-error"
        case .invalidRecord: return "invalid-record"
        case .unknown(let text): return text
        }
    }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        try json.encode(rawValue)
    }
}

struct HealthRecord: Codable, Equatable, Hashable, Sendable {
    let sourceId: String
    let resourceType: String
    let fhirVersion: String
    let json: String
}

struct HealthRecordCounts: Codable, Equatable, Hashable, Sendable {
    let added: Int
    let corrected: Int
    let withdrawn: Int
    let alreadyInRecord: Int
    let notRead: Int
    let undated: Int?
    let held: Lenient<Bool>?
    let lines: Lenient<[String]>?
}

struct HealthSample: Codable, Equatable, Hashable, Sendable {
    let externalId: String
    let metricType: String
    let value: Double
    let measuredAt: String
    let pairId: String?
}

struct HeightFeetInches: Codable, Equatable, Hashable, Sendable {
    let feet: Int
    let inches: Int
}

enum RefusalReason: Codable, Hashable, Sendable {
    case invalidEdit
    case invalidValue
    case outOfRange
    case slotOccupied
    case recordChanged
    case chatRefused
    case unitsChanged
    case notOpen
    case erased
    case phoneWrite
    case notFound
    case invalidDate
    case coreName
    case unknownMetric
    case coreMetric
    case unknownUnit
    case futureDate
    case notActive
    case valueChanged
    case invalidPlatform
    case invalidState
    case invalidEvent
    case invalidRecord
    case recordTooNew
    case engineError
    case invalidOriginals
    case notSaving
    case notReady
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [RefusalReason] = [.invalidEdit, .invalidValue, .outOfRange, .slotOccupied, .recordChanged, .chatRefused, .unitsChanged, .notOpen, .erased, .phoneWrite, .notFound, .invalidDate, .coreName, .unknownMetric, .coreMetric, .unknownUnit, .futureDate, .notActive, .valueChanged, .invalidPlatform, .invalidState, .invalidEvent, .invalidRecord, .recordTooNew, .engineError, .invalidOriginals, .notSaving, .notReady]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .invalidEdit: return "invalid-edit"
        case .invalidValue: return "invalid-value"
        case .outOfRange: return "out-of-range"
        case .slotOccupied: return "slot-occupied"
        case .recordChanged: return "record-changed"
        case .chatRefused: return "chat-refused"
        case .unitsChanged: return "units-changed"
        case .notOpen: return "not-open"
        case .erased: return "erased"
        case .phoneWrite: return "phone-write"
        case .notFound: return "not-found"
        case .invalidDate: return "invalid-date"
        case .coreName: return "core-name"
        case .unknownMetric: return "unknown-metric"
        case .coreMetric: return "core-metric"
        case .unknownUnit: return "unknown-unit"
        case .futureDate: return "future-date"
        case .notActive: return "not-active"
        case .valueChanged: return "value-changed"
        case .invalidPlatform: return "invalid-platform"
        case .invalidState: return "invalid-state"
        case .invalidEvent: return "invalid-event"
        case .invalidRecord: return "invalid-record"
        case .recordTooNew: return "record-too-new"
        case .engineError: return "engine-error"
        case .invalidOriginals: return "invalid-originals"
        case .notSaving: return "not-saving"
        case .notReady: return "not-ready"
        case .unknown(let text): return text
        }
    }

    init(from decoder: Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        try json.encode(rawValue)
    }
}

struct ScreeningSeen: Codable, Equatable, Hashable, Sendable {
    let method: String
    let date: String
    let result: String
}

struct UnitConversion: Codable, Equatable, Hashable, Sendable {
    let value: Double
    let text: String
    let feetInches: HeightFeetInches?
}
