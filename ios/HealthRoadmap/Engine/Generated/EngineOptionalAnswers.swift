// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.

import Foundation

enum BpAdvance: Codable, Hashable, Sendable {
    case advance
    case `defer`
    case stay
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [BpAdvance] = [.advance, .`defer`, .stay]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .advance: return "advance"
        case .`defer`: return "defer"
        case .stay: return "stay"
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

struct ClinicalRulesVersion: Codable, Equatable, Hashable, Sendable {
    let version: Int
}

enum EraseHeldAnswer: Codable, Hashable, Sendable {
    case notHeld
    case transient
    case definite
    case deliveryUnknown
    case expired
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [EraseHeldAnswer] = [.notHeld, .transient, .definite, .deliveryUnknown, .expired]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .notHeld: return "none"
        case .transient: return "transient"
        case .definite: return "definite"
        case .deliveryUnknown: return "unknown"
        case .expired: return "expired"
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

struct FigureInkValues: Codable, Equatable, Hashable, Sendable {
    let light: String
    let dark: String
    let strongLight: String
    let strongDark: String
}

struct LabSearchMatch: Codable, Equatable, Hashable, Sendable {
    let name: String
    let key: String
    let kind: String
    let units: [String]
}

struct LibraryFigureArt: Codable, Equatable, Sendable {
    let scene: OpaqueJSON
    let palette: [String: FigureInkValues]
    let contrastWeight: Double
    let minimumStroke: Double
    let miterLimit: Double?
    let figureLabel: String?
    let replayLabel: String?
    let pauseLabel: String?
}

struct MedicationImportCounts: Codable, Equatable, Hashable, Sendable {
    let medicines: Int
    let added: Int
    let withdrawn: Int
    let alreadyInRecord: Int
    let notRead: Int
}

struct MedicationImportResult: Codable, Equatable, Hashable, Sendable {
    let ok: Bool
    let record: String
    let erase: String?
    let outcome: MedicationImportCounts
}

struct MedicationProblem: Codable, Equatable, Hashable, Sendable {
    let code: MedicationProblemCode
    let index: Int?
}

enum MedicationProblemCode: String, Codable, CaseIterable, Sendable {
    case dose = "dose"
    case form = "form"
    case duplicate = "duplicate"
    case empty = "empty"
    case invalid = "invalid"
}

struct MedicationReviewCounts: Codable, Equatable, Hashable, Sendable {
    let confirmed: Int
}

struct MedicationReviewResult: Codable, Equatable, Hashable, Sendable {
    let ok: Bool
    let record: String
    let erase: String?
    let problem: MedicationProblem?
    let outcome: MedicationReviewCounts
}

struct OnboardingPlanAnswer: Codable, Equatable, Hashable, Sendable {
    let needsFlow: Bool?
    let supplied: [OnboardingPlanPage]
    let first: OnboardingPlanPage
    let steps: [OnboardingPlanStep]
}

enum OnboardingPlanPage: String, Codable, CaseIterable, Sendable {
    case health = "health"
    case sex = "sex"
    case birth = "birth"
    case height = "height"
    case weight = "weight"
    case review = "review"
}

struct OnboardingPlanStep: Codable, Equatable, Hashable, Sendable {
    let step: OnboardingPlanPage
    let next: OnboardingPlanPage?
    let previous: OnboardingPlanPage?
}

enum UploadEffect: Codable, Equatable, Hashable, Sendable {
    case list(run: Int, id: String)
    case hash(run: Int, id: String)
    case convert(run: Int, id: String)
    case send(run: Int, id: String, attempt: Int, flags: UploadFlags)
    case abort(ids: [String])
    case forget(ids: [String])
    case save(run: Int, attempt: Int)
    /// A case this build does not list (a later engine added it), by its tag.
    case unknown(String)

    private enum Key: String, CodingKey {
        case type, run, id, attempt, flags, ids
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .type) {
        case "list":
            self = try .list(run: json.decode(Int.self, forKey: .run), id: json.decode(String.self, forKey: .id))
        case "hash":
            self = try .hash(run: json.decode(Int.self, forKey: .run), id: json.decode(String.self, forKey: .id))
        case "convert":
            self = try .convert(run: json.decode(Int.self, forKey: .run), id: json.decode(String.self, forKey: .id))
        case "send":
            self = try .send(run: json.decode(Int.self, forKey: .run), id: json.decode(String.self, forKey: .id), attempt: json.decode(Int.self, forKey: .attempt), flags: json.decode(UploadFlags.self, forKey: .flags))
        case "abort":
            self = try .abort(ids: json.decode([String].self, forKey: .ids))
        case "forget":
            self = try .forget(ids: json.decode([String].self, forKey: .ids))
        case "save":
            self = try .save(run: json.decode(Int.self, forKey: .run), attempt: json.decode(Int.self, forKey: .attempt))
        case let tag:
            self = .unknown(tag)
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .list(let run, let id):
            try json.encode("list", forKey: .type)
            try json.encode(run, forKey: .run)
            try json.encode(id, forKey: .id)
        case .hash(let run, let id):
            try json.encode("hash", forKey: .type)
            try json.encode(run, forKey: .run)
            try json.encode(id, forKey: .id)
        case .convert(let run, let id):
            try json.encode("convert", forKey: .type)
            try json.encode(run, forKey: .run)
            try json.encode(id, forKey: .id)
        case .send(let run, let id, let attempt, let flags):
            try json.encode("send", forKey: .type)
            try json.encode(run, forKey: .run)
            try json.encode(id, forKey: .id)
            try json.encode(attempt, forKey: .attempt)
            try json.encode(flags, forKey: .flags)
        case .abort(let ids):
            try json.encode("abort", forKey: .type)
            try json.encode(ids, forKey: .ids)
        case .forget(let ids):
            try json.encode("forget", forKey: .type)
            try json.encode(ids, forKey: .ids)
        case .save(let run, let attempt):
            try json.encode("save", forKey: .type)
            try json.encode(run, forKey: .run)
            try json.encode(attempt, forKey: .attempt)
        case .unknown(let tag):
            try json.encode(tag, forKey: .type)
        }
    }
}

struct UploadEffects: Codable, Equatable, Hashable, Sendable {
    let effects: [UploadEffect]
}

struct UploadFlags: Codable, Equatable, Hashable, Sendable {
    let ownDates: Bool
    let undatedPrev: Bool
    let refusedRows: Bool
}

struct UploadLetter: Codable, Equatable, Hashable, Sendable {
    let fileId: String
    let fields: UploadLetterFields
}

struct UploadLetterFields: Codable, Equatable, Hashable, Sendable {
    let contentMd: String
    let blocks: [ShelfBlock]?
}

struct UploadLimits: Codable, Equatable, Hashable, Sendable {
    let fileBytes: Int
    let zipMembers: Int
    let folderBytes: Int
    let pdfPages: Int?
    let textPageChars: Int?
    let photoPx: Int?
    let filesPerPick: Int?
    let textPageThreshold: Int?
    let pdfRenderScale: Double?
    let pdfMaxRenderSide: Int?
    let pdfJpegQuality: Double?
}

struct UploadSaveOutcome: Codable, Equatable, Hashable, Sendable {
    let values: Int
    let documents: Int
    let archived: Int
    let unstored: Int?
    let unconfirmed: Int?
    let skippedValues: Int?
    let skippedLabValues: Int?
    let labScreenings: Int?
    let refused: [[String: String]]?
}

struct UploadSavePlan: Codable, Equatable, Hashable, Sendable {
    let documents: [UploadLetter]
}

struct UploadSaveResult: Codable, Equatable, Hashable, Sendable {
    let ok: Bool
    let record: String?
    let erase: String?
    let message: String?
    let outcome: UploadSaveOutcome?
}

struct UploadUsage: Codable, Equatable, Hashable, Sendable {
    let known: Int?
    let failedFinal: Int?
    let firstReadSeconds: Int?
}

enum UploadVerdict: String, Codable, CaseIterable, Sendable {
    case keep = "keep"
    case tooLarge = "tooLarge"
    case unsupported = "unsupported"
    case hidden = "hidden"
}

struct UploadVerdicts: Codable, Equatable, Hashable, Sendable {
    let limits: UploadLimits
    let files: [UploadVerdict]
    let zipMembers: [UploadVerdict]
    let fileTypes: [String: String]?
}

struct UploadView: Codable, Equatable, Hashable, Sendable {
    let progress: UploadViewProgress?
    let summary: String
    let sections: [UploadViewSection]
    let sure: UploadViewSure?
    let documents: UploadViewDocuments?
    let files: UploadViewFiles
    let notices: [UploadViewFileLine]
    let save: UploadViewSave
    let stop: UploadViewStop?
    let done: UploadViewDone?
    let alreadySaved: String?
    let phase: String?
    let refused: String?
    let closeEnabled: Bool?
    let doneLabel: String?
    let engineError: String?
    let editable: Bool?
    let reviewed: [UploadViewReviewed]?
    let fits: [UploadViewFit]?
    let letters: [UploadViewFit]?
}

struct UploadViewDocument: Codable, Equatable, Hashable, Sendable {
    let fileId: String
    let title: String
    let kind: String
    let date: String
    let dateKnown: Bool
    let kindKey: String?
    let day: String?
}

struct UploadViewDocuments: Codable, Equatable, Hashable, Sendable {
    let line: String
    let rows: [UploadViewDocument]
    let kinds: [UploadViewKind]?
    let setDate: String?
    let removeDate: String?
}

struct UploadViewDone: Codable, Equatable, Hashable, Sendable {
    let line: String
    let archived: String?
    let unstored: String?
    let skipped: [String]?
    let notSaved: [String]?
}

struct UploadViewFileLine: Codable, Equatable, Hashable, Sendable {
    let fileId: String
    let name: String
    let line: String
}

struct UploadViewFileRow: Codable, Equatable, Hashable, Sendable {
    let fileId: String
    let name: String
    let status: String
    let notFullyRead: Bool?
}

struct UploadViewFiles: Codable, Equatable, Hashable, Sendable {
    let row: String
    let rows: [UploadViewFileRow]
}

struct UploadViewKind: Codable, Equatable, Hashable, Sendable {
    let key: String
    let word: String
}

struct UploadViewProgress: Codable, Equatable, Hashable, Sendable {
    let done: Int
    let total: Int
    let line: String
    let zip: String?
}

struct UploadViewReviewed: Codable, Equatable, Hashable, Sendable {
    let file: String
    let ref: String
    let lab: Bool
}

struct UploadViewSave: Codable, Equatable, Hashable, Sendable {
    let label: String
    let enabled: Bool
    let why: String?
    let error: String?
}

enum UploadViewSection: Codable, Equatable, Hashable, Sendable {
    case undated(fileId: String, title: String, label: String, name: String, choose: String? = nil, chosen: String? = nil)
    case unsure(title: String, footer: String, rows: [UploadViewValueRow])
    case failed(title: String, rows: [UploadViewFileLine], retry: String? = nil)
    case notSaved(title: String, lines: [String], footer: String)
    /// A case this build does not list (a later engine added it), by its tag.
    case unknown(String)

    private enum Key: String, CodingKey {
        case kind, fileId, title, label, name, choose, chosen, footer, rows, retry, lines
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "undated":
            self = try .undated(fileId: json.decode(String.self, forKey: .fileId), title: json.decode(String.self, forKey: .title), label: json.decode(String.self, forKey: .label), name: json.decode(String.self, forKey: .name), choose: json.decodeIfPresent(String.self, forKey: .choose), chosen: json.decodeIfPresent(String.self, forKey: .chosen))
        case "unsure":
            self = try .unsure(title: json.decode(String.self, forKey: .title), footer: json.decode(String.self, forKey: .footer), rows: json.decode([UploadViewValueRow].self, forKey: .rows))
        case "failed":
            self = try .failed(title: json.decode(String.self, forKey: .title), rows: json.decode([UploadViewFileLine].self, forKey: .rows), retry: json.decodeIfPresent(String.self, forKey: .retry))
        case "notSaved":
            self = try .notSaved(title: json.decode(String.self, forKey: .title), lines: json.decode([String].self, forKey: .lines), footer: json.decode(String.self, forKey: .footer))
        case let tag:
            self = .unknown(tag)
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .undated(let fileId, let title, let label, let name, let choose, let chosen):
            try json.encode("undated", forKey: .kind)
            try json.encode(fileId, forKey: .fileId)
            try json.encode(title, forKey: .title)
            try json.encode(label, forKey: .label)
            try json.encode(name, forKey: .name)
            try json.encode(choose, forKey: .choose)
            try json.encode(chosen, forKey: .chosen)
        case .unsure(let title, let footer, let rows):
            try json.encode("unsure", forKey: .kind)
            try json.encode(title, forKey: .title)
            try json.encode(footer, forKey: .footer)
            try json.encode(rows, forKey: .rows)
        case .failed(let title, let rows, let retry):
            try json.encode("failed", forKey: .kind)
            try json.encode(title, forKey: .title)
            try json.encode(rows, forKey: .rows)
            try json.encode(retry, forKey: .retry)
        case .notSaved(let title, let lines, let footer):
            try json.encode("notSaved", forKey: .kind)
            try json.encode(title, forKey: .title)
            try json.encode(lines, forKey: .lines)
            try json.encode(footer, forKey: .footer)
        case .unknown(let tag):
            try json.encode(tag, forKey: .kind)
        }
    }
}

struct UploadViewStop: Codable, Equatable, Hashable, Sendable {
    let label: String
}

struct UploadViewSure: Codable, Equatable, Hashable, Sendable {
    let line: String
    let showAll: String
    let rows: [UploadViewValueRow]
    let hide: String?
}

struct UploadViewValueRow: Codable, Equatable, Hashable, Sendable {
    let fileId: String
    let ref: String
    let label: String
    let value: String?
    let unit: String?
    let question: String?
    let unitNote: String?
    let day: String?
    let dayLine: String?
    let held: String?
    let conflict: String?
    let ticked: Bool
    let error: String?
    let replace: String?
    let replaceLabel: String?
    let replaces: String?
    let replacing: Bool?
    let copy: String?
}
