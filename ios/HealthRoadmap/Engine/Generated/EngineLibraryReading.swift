// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: 67f7f2ebb3df4075

import Foundation

struct CardFigure: Codable, Equatable, Hashable, Sendable {
    let figure: LibraryFigureKey
    let legendLabel: String
    let legend: [CardFigureMark]
    let steps: [String]
}

struct CardFigureMark: Codable, Equatable, Hashable, Sendable {
    let label: String
    let shape: CardFigureShape
    let fill: CardFigureShade
    let edge: CardFigureShade?
}

struct CardFigureShade: Codable, Equatable, Hashable, Sendable {
    let colour: String
    let opacity: Double?
}

enum CardFigureShape: Codable, Hashable, Sendable {
    case dot
    case block
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [CardFigureShape] = [.dot, .block]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .dot: return "dot"
        case .block: return "block"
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

enum LibraryFigureKey: Codable, Hashable, Sendable {
    case waistMeasuring
    case waistHeight
    case bloodPressureCuff
    case apobParticles
    case solubleFibre
    case muscleProtein
    case colonFiber
    case weeklyCardio
    case chairStand
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [LibraryFigureKey] = [.waistMeasuring, .waistHeight, .bloodPressureCuff, .apobParticles, .solubleFibre, .muscleProtein, .colonFiber, .weeklyCardio, .chairStand]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .waistMeasuring: return "waistMeasuring"
        case .waistHeight: return "waistHeight"
        case .bloodPressureCuff: return "bloodPressureCuff"
        case .apobParticles: return "apobParticles"
        case .solubleFibre: return "solubleFibre"
        case .muscleProtein: return "muscleProtein"
        case .colonFiber: return "colonFiber"
        case .weeklyCardio: return "weeklyCardio"
        case .chairStand: return "chairStand"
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

enum LibraryFigurePlace: Codable, Hashable, Sendable {
    case leads
    case after
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [LibraryFigurePlace] = [.leads, .after]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .leads: return "leads"
        case .after: return "after"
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

enum LibraryListLayout: Codable, Hashable, Sendable {
    case steps
    case rows
    case bullets
    /// A value this build does not list (a later engine added it), as it was sent.
    case unknown(String)

    static let allCases: [LibraryListLayout] = [.steps, .rows, .bullets]

    init(rawValue: String) {
        self = Self.allCases.first { $0.rawValue == rawValue } ?? .unknown(rawValue)
    }

    var rawValue: String {
        switch self {
        case .steps: return "steps"
        case .rows: return "rows"
        case .bullets: return "bullets"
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

struct LibraryReading: Codable, Equatable, Hashable, Sendable {
    let sections: [LibraryReadingSection]
    let foldSources: Bool?
}

struct LibraryReadingItem: Codable, Equatable, Hashable, Sendable {
    let label: String?
    let text: String
    let whole: String?
}

enum LibraryReadingPiece: Codable, Equatable, Hashable, Sendable {
    case prose(runs: [String])
    case list(lead: String? = nil, ordered: Bool, items: [LibraryReadingItem], layout: LibraryListLayout? = nil, labelColumn: Bool? = nil, tiesFigure: Bool? = nil)
    case paragraph(text: String)
    case view(label: String, paragraphs: [String])
    case note(text: String)

    private enum Key: String, CodingKey {
        case kind, runs, lead, ordered, items, layout, labelColumn, tiesFigure, text, label, paragraphs
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "prose":
            self = try .prose(runs: json.decode([String].self, forKey: .runs))
        case "list":
            self = try .list(lead: json.decodeIfPresent(String.self, forKey: .lead), ordered: json.decode(Bool.self, forKey: .ordered), items: json.decode([LibraryReadingItem].self, forKey: .items), layout: json.decodeIfPresent(LibraryListLayout.self, forKey: .layout), labelColumn: json.decodeIfPresent(Bool.self, forKey: .labelColumn), tiesFigure: json.decodeIfPresent(Bool.self, forKey: .tiesFigure))
        case "paragraph":
            self = try .paragraph(text: json.decode(String.self, forKey: .text))
        case "view":
            self = try .view(label: json.decode(String.self, forKey: .label), paragraphs: json.decode([String].self, forKey: .paragraphs))
        case "note":
            self = try .note(text: json.decode(String.self, forKey: .text))
        case let tag:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: json, debugDescription: "LibraryReadingPiece: no case \(tag)")
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .prose(let runs):
            try json.encode("prose", forKey: .kind)
            try json.encode(runs, forKey: .runs)
        case .list(let lead, let ordered, let items, let layout, let labelColumn, let tiesFigure):
            try json.encode("list", forKey: .kind)
            try json.encodeIfPresent(lead, forKey: .lead)
            try json.encode(ordered, forKey: .ordered)
            try json.encode(items, forKey: .items)
            try json.encode(layout, forKey: .layout)
            try json.encode(labelColumn, forKey: .labelColumn)
            try json.encode(tiesFigure, forKey: .tiesFigure)
        case .paragraph(let text):
            try json.encode("paragraph", forKey: .kind)
            try json.encode(text, forKey: .text)
        case .view(let label, let paragraphs):
            try json.encode("view", forKey: .kind)
            try json.encode(label, forKey: .label)
            try json.encode(paragraphs, forKey: .paragraphs)
        case .note(let text):
            try json.encode("note", forKey: .kind)
            try json.encode(text, forKey: .text)
        }
    }
}

struct LibraryReadingSection: Codable, Equatable, Hashable, Sendable {
    let heading: String
    let pieces: [LibraryReadingPiece]
    let figure: LibraryFigureKey?
    let figurePlace: LibraryFigurePlace?
    let urgent: Bool?
}

extension HealthEngine {

    /// `libraryReadingJson`: answers at once; nil from an engine without it.
    func doorLibraryReadingJson(id: String) throws -> String? {
        try optionalCall("libraryReadingJson", [id])
    }

    /// `libraryReadingJson`'s answer read as LibraryReading?: a field this build does not know is ignored, an optional one left out is nil.
    static func readLibraryReadingJson(_ text: String) throws -> LibraryReading? {
        try JSONDecoder().decode(LibraryReading?.self, from: Data(text.utf8))
    }

    /// `libraryFigureJson`: answers at once; nil from an engine without it.
    func doorLibraryFigureJson(id: String) throws -> String? {
        try optionalCall("libraryFigureJson", [id])
    }

    /// `libraryFigureJson`'s answer read as LibraryFigureArt?: a field this build does not know is ignored, an optional one left out is nil.
    static func readLibraryFigureJson(_ text: String) throws -> LibraryFigureArt? {
        try JSONDecoder().decode(LibraryFigureArt?.self, from: Data(text.utf8))
    }

    /// `guideLinkFor`: answers at once; nil from an engine without it.
    func doorGuideLinkFor(place: String, key: String) throws -> String? {
        try optionalCall("guideLinkFor", [place, key])
    }

    /// `guideLinkFor`'s answer read as LibraryLink?: a field this build does not know is ignored, an optional one left out is nil.
    static func readGuideLinkFor(_ text: String) throws -> LibraryLink? {
        try JSONDecoder().decode(LibraryLink?.self, from: Data(text.utf8))
    }
}
