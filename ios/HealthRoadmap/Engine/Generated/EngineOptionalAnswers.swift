// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: 396652aa288919f4

import Foundation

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
