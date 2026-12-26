// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: 67f7f2ebb3df4075

import Foundation

struct DocumentFile: Decodable, Hashable, Sendable {
    let name: String
    let mimeType: String
    var previewName: String?
}

enum ShelfBlock: Codable, Equatable, Hashable, Sendable {
    case heading(level: Int, text: String)
    case paragraph(text: String)
    case bullets(items: [String])
    case numbered(items: [ShelfNumberedItem])
    case table(rows: [[String]])
    /// A case this build does not list (a later engine added it), by its tag.
    case unknown(String)

    private enum Key: String, CodingKey {
        case kind, level, text, items, rows
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "heading":
            self = try .heading(level: json.decode(Int.self, forKey: .level), text: json.decode(String.self, forKey: .text))
        case "paragraph":
            self = try .paragraph(text: json.decode(String.self, forKey: .text))
        case "bullets":
            self = try .bullets(items: json.decode([String].self, forKey: .items))
        case "numbered":
            self = try .numbered(items: json.decode([ShelfNumberedItem].self, forKey: .items))
        case "table":
            self = try .table(rows: json.decode([[String]].self, forKey: .rows))
        case let tag:
            self = .unknown(tag)
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .heading(let level, let text):
            try json.encode("heading", forKey: .kind)
            try json.encode(level, forKey: .level)
            try json.encode(text, forKey: .text)
        case .paragraph(let text):
            try json.encode("paragraph", forKey: .kind)
            try json.encode(text, forKey: .text)
        case .bullets(let items):
            try json.encode("bullets", forKey: .kind)
            try json.encode(items, forKey: .items)
        case .numbered(let items):
            try json.encode("numbered", forKey: .kind)
            try json.encode(items, forKey: .items)
        case .table(let rows):
            try json.encode("table", forKey: .kind)
            try json.encode(rows, forKey: .rows)
        case .unknown(let tag):
            try json.encode(tag, forKey: .kind)
        }
    }
}

struct ShelfDocument: Decodable, Hashable, Sendable {
    let id: String
    let title: String
    let typeLabel: String
    var day: String?
    let content: String
    var blocks: SentBlocks?
    var sourceFileName: String?
    var original: DocumentFile?
}

struct ShelfDocuments: Equatable, Sendable {
    let scans: [ShelfDocument]
    let others: [ShelfDocument]
}

struct ShelfNumberedItem: Codable, Hashable, Sendable {
    let marker: String
    let text: String
}

struct TopicBand: Decodable, Equatable, Sendable {
    let light: String
    let dark: String
}

struct TopicLabel: Decodable, Equatable, Sendable {
    let topic: String
    let title: String
    let shortcut: String
    var band: TopicBand?
    var tint: TopicBand?
}
