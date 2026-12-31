// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.

import Foundation

struct DocumentFile: Decodable, Hashable, Sendable {
    let name: String
    let mimeType: String
    var previewName: String?
}

struct FormOption: Codable, Hashable, Sendable {
    let value: String
    let label: String
    var disabled: Bool?
}

struct HealthLayout: Decodable, Equatable, Sendable {
    let topics: [HealthLayoutTopic]
    let shortcuts: [String]
    var notice: HealthLayoutNotice?
    let disclaimer: String
    var fdaLine: String?
}

struct HealthLayoutGroup: Decodable, Equatable, Sendable {
    var heading: String?
    var badge: String?
    var category: String?
    let lines: [HealthLayoutLine]
    var foot: String?
}

enum HealthLayoutLine: Codable, Equatable, Hashable, Sendable {
    case row(id: String, target: String? = nil)
    case derived(id: String, opens: String, label: String? = nil, target: String? = nil)
    case suggestion(id: String, question: String? = nil)
    case screening(id: String, title: String, summary: String? = nil, due: String? = nil, line: String? = nil, suggestions: [String], row: String? = nil, add: String? = nil, page: ScreeningPage? = nil)
    case question(id: String)
    case medicine(id: String, add: String? = nil)
    case supplement(id: String, source: String, heading: String? = nil, day: String? = nil, addDose: String? = nil, tick: SupplementSaved? = nil, asks: Bool? = nil)
    case stopped(id: String, heading: String? = nil, day: String, action: String, addDose: String? = nil)
    case action(id: String, label: String)
    case slot(id: String)
    /// A case this build does not list (a later engine added it), by its tag.
    case unknown(String)

    private enum Key: String, CodingKey {
        case kind, id, target, opens, label, question, title, summary, due, line, suggestions, row, add, page, source, heading, day, addDose, tick, asks, action
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "row":
            self = try .row(id: json.decode(String.self, forKey: .id), target: json.decodeIfPresent(String.self, forKey: .target))
        case "derived":
            self = try .derived(id: json.decode(String.self, forKey: .id), opens: json.decode(String.self, forKey: .opens), label: json.decodeIfPresent(String.self, forKey: .label), target: json.decodeIfPresent(String.self, forKey: .target))
        case "suggestion":
            self = try .suggestion(id: json.decode(String.self, forKey: .id), question: json.decodeIfPresent(String.self, forKey: .question))
        case "screening":
            self = try .screening(id: json.decode(String.self, forKey: .id), title: json.decode(String.self, forKey: .title), summary: json.decodeIfPresent(String.self, forKey: .summary), due: json.decodeIfPresent(String.self, forKey: .due), line: json.decodeIfPresent(String.self, forKey: .line), suggestions: json.decode([String].self, forKey: .suggestions), row: json.decodeIfPresent(String.self, forKey: .row), add: json.decodeIfPresent(String.self, forKey: .add), page: json.decodeIfPresent(ScreeningPage.self, forKey: .page))
        case "question":
            self = try .question(id: json.decode(String.self, forKey: .id))
        case "medicine":
            self = try .medicine(id: json.decode(String.self, forKey: .id), add: json.decodeIfPresent(String.self, forKey: .add))
        case "supplement":
            self = try .supplement(id: json.decode(String.self, forKey: .id), source: json.decode(String.self, forKey: .source), heading: json.decodeIfPresent(String.self, forKey: .heading), day: json.decodeIfPresent(String.self, forKey: .day), addDose: json.decodeIfPresent(String.self, forKey: .addDose), tick: json.decodeIfPresent(SupplementSaved.self, forKey: .tick), asks: json.decodeIfPresent(Bool.self, forKey: .asks))
        case "stopped":
            self = try .stopped(id: json.decode(String.self, forKey: .id), heading: json.decodeIfPresent(String.self, forKey: .heading), day: json.decode(String.self, forKey: .day), action: json.decode(String.self, forKey: .action), addDose: json.decodeIfPresent(String.self, forKey: .addDose))
        case "action":
            self = try .action(id: json.decode(String.self, forKey: .id), label: json.decode(String.self, forKey: .label))
        case "slot":
            self = try .slot(id: json.decode(String.self, forKey: .id))
        case let tag:
            self = .unknown(tag)
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .row(let id, let target):
            try json.encode("row", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(target, forKey: .target)
        case .derived(let id, let opens, let label, let target):
            try json.encode("derived", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(opens, forKey: .opens)
            try json.encode(label, forKey: .label)
            try json.encode(target, forKey: .target)
        case .suggestion(let id, let question):
            try json.encode("suggestion", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(question, forKey: .question)
        case .screening(let id, let title, let summary, let due, let line, let suggestions, let row, let add, let page):
            try json.encode("screening", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(title, forKey: .title)
            try json.encode(summary, forKey: .summary)
            try json.encode(due, forKey: .due)
            try json.encode(line, forKey: .line)
            try json.encode(suggestions, forKey: .suggestions)
            try json.encode(row, forKey: .row)
            try json.encode(add, forKey: .add)
            try json.encode(page, forKey: .page)
        case .question(let id):
            try json.encode("question", forKey: .kind)
            try json.encode(id, forKey: .id)
        case .medicine(let id, let add):
            try json.encode("medicine", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(add, forKey: .add)
        case .supplement(let id, let source, let heading, let day, let addDose, let tick, let asks):
            try json.encode("supplement", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(source, forKey: .source)
            try json.encode(heading, forKey: .heading)
            try json.encode(day, forKey: .day)
            try json.encode(addDose, forKey: .addDose)
            try json.encode(tick, forKey: .tick)
            try json.encode(asks, forKey: .asks)
        case .stopped(let id, let heading, let day, let action, let addDose):
            try json.encode("stopped", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(heading, forKey: .heading)
            try json.encode(day, forKey: .day)
            try json.encode(action, forKey: .action)
            try json.encode(addDose, forKey: .addDose)
        case .action(let id, let label):
            try json.encode("action", forKey: .kind)
            try json.encode(id, forKey: .id)
            try json.encode(label, forKey: .label)
        case .slot(let id):
            try json.encode("slot", forKey: .kind)
            try json.encode(id, forKey: .id)
        case .unknown(let tag):
            try json.encode(tag, forKey: .kind)
        }
    }
}

struct HealthLayoutNotice: Decodable, Equatable, Sendable {
    let title: String
    let text: String
    var action: String?
}

struct HealthLayoutTopic: Decodable, Equatable, Sendable {
    let id: String
    let groups: [HealthLayoutGroup]
}

struct LibraryLink: Codable, Hashable, Sendable {
    let id: String
    let title: String
    var label: String?
}

struct PhonePlanRows: Decodable, Equatable, Sendable {
    var weightTarget: String?
    let cholesterol: [String]
    var nonHdlOpens: String?
    var egfrOpens: String?
    var egfrHides: String?
    var egfrOnPage: Lenient<String>?
    let tilePages: [String: [String]]
    var listsPsa: Lenient<Bool>?
    var offersPsa: Lenient<Bool>?
}

struct ScreeningPage: Codable, Hashable, Sendable {
    var latest: SheetTest?
    let shown: [String]
    let followup: [String]
    let asked: [String]
    let past: [SheetTest]
    var methodQuestion: String?
    let adds: Bool
    var tests: SheetChoices?
    var seen: ScreeningSeen?
    var guide: LibraryLink?
}

struct SheetChoices: Codable, Hashable, Sendable {
    let methods: [FormOption]
    let results: [FormOption]
    let resultQuestion: String
}

struct SheetTest: Codable, Hashable, Sendable {
    var id: String?
    let method: String
    let date: String
    var result: String?
    var line: String?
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

struct SupplementSaved: Codable, Hashable, Sendable {
    let key: String
    let name: String
    var dose: Double?
    var unit: String?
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
