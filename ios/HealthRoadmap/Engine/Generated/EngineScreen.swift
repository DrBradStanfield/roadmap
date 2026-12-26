// Generated from ios/engine/contract.ts by `npx tsx ios/scripts/gen-contract.ts`. Never edit it:
// ios/engine/contract-drift.test.ts fails when it differs from what the contract generates.
// contractHash: 5dc0aa5dc7d39f87

import Foundation

struct AlcoholAnswers: Decodable, Equatable, Sendable {
    let unanswered: String
    let options: [FormOption]
}

struct AlcoholChoice: Decodable, Equatable, Sendable {
    let label: String
    var answer: String?
}

struct AlcoholWords: Decodable, Equatable, Sendable {
    let title: String
    let message: String
    let stillDrinks: String
    var choices: [AlcoholChoice]?
    var dismiss: String?
}

struct EgfrRow: Decodable, Hashable, Sendable {
    let value: String
    let unit: String
    let day: String
    let source: String
    var previous: String?
    let trend: [Double]
}

enum FormField: Codable, Equatable, Hashable, Sendable {
    case choice(key: String, label: String, options: [FormOption], value: String)
    case month(key: String, label: String, value: String, when: String, min: String? = nil)
    case number(key: String, label: String, hint: String? = nil, value: String)
    case measurement(metric: String, label: String)
    /// A case this build does not list (a later engine added it), by its tag.
    case unknown(String)

    private enum Key: String, CodingKey {
        case kind, key, label, options, value, when, min, hint, metric
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "choice":
            self = try .choice(key: json.decode(String.self, forKey: .key), label: json.decode(String.self, forKey: .label), options: json.decode([FormOption].self, forKey: .options), value: json.decode(String.self, forKey: .value))
        case "month":
            self = try .month(key: json.decode(String.self, forKey: .key), label: json.decode(String.self, forKey: .label), value: json.decode(String.self, forKey: .value), when: json.decode(String.self, forKey: .when), min: json.decodeIfPresent(String.self, forKey: .min))
        case "number":
            self = try .number(key: json.decode(String.self, forKey: .key), label: json.decode(String.self, forKey: .label), hint: json.decodeIfPresent(String.self, forKey: .hint), value: json.decode(String.self, forKey: .value))
        case "measurement":
            self = try .measurement(metric: json.decode(String.self, forKey: .metric), label: json.decode(String.self, forKey: .label))
        case let tag:
            self = .unknown(tag)
        }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        switch self {
        case .choice(let key, let label, let options, let value):
            try json.encode("choice", forKey: .kind)
            try json.encode(key, forKey: .key)
            try json.encode(label, forKey: .label)
            try json.encode(options, forKey: .options)
            try json.encode(value, forKey: .value)
        case .month(let key, let label, let value, let when, let min):
            try json.encode("month", forKey: .kind)
            try json.encode(key, forKey: .key)
            try json.encode(label, forKey: .label)
            try json.encode(value, forKey: .value)
            try json.encode(when, forKey: .when)
            try json.encode(min, forKey: .min)
        case .number(let key, let label, let hint, let value):
            try json.encode("number", forKey: .kind)
            try json.encode(key, forKey: .key)
            try json.encode(label, forKey: .label)
            try json.encode(hint, forKey: .hint)
            try json.encode(value, forKey: .value)
        case .measurement(let metric, let label):
            try json.encode("measurement", forKey: .kind)
            try json.encode(metric, forKey: .metric)
            try json.encode(label, forKey: .label)
        case .unknown(let tag):
            try json.encode(tag, forKey: .kind)
        }
    }
}

struct FormGroup: Decodable, Equatable, Sendable {
    let id: String
    let title: String
    let notes: [String]
    let fields: [FormField]
}

struct FormOption: Codable, Hashable, Sendable {
    let value: String
    let label: String
    var disabled: Bool?
}

struct FormSection: Decodable, Equatable, Sendable {
    let id: String
    let title: String
    let intro: String
    let groups: [FormGroup]
}

struct LatestValue: Decodable, Hashable, Sendable {
    let id: String
    let value: String
    let day: String
}

enum LibraryBlock: Decodable, Equatable, Hashable, Sendable {
    case paragraph(String)
    case bullets([String])
    case steps([String])
    case view(label: String, paragraphs: [String])
    case note(String)

    private enum Key: String, CodingKey {
        case kind, text, items, label, paragraphs
    }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        switch try json.decode(String.self, forKey: .kind) {
        case "paragraph":
            self = try .paragraph(json.decode(String.self, forKey: .text))
        case "bullets":
            self = try .bullets(json.decode([String].self, forKey: .items))
        case "steps":
            self = try .steps(json.decode([String].self, forKey: .items))
        case "view":
            self = try .view(label: json.decode(String.self, forKey: .label), paragraphs: json.decode([String].self, forKey: .paragraphs))
        case "note":
            self = try .note(json.decode(String.self, forKey: .text))
        default:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: json, debugDescription: "unknown block kind")
        }
    }
}

struct LibrarySection: Equatable, Sendable {
    let heading: String
    let blocks: [LibraryBlock]
}

struct LibrarySource: Decodable, Hashable, Sendable {
    let label: String
    let url: String
}

struct MetricInputRange: Decodable, Equatable, Sendable {
    let min: Double
    let max: Double
    var minExclusive: Bool?
    var above: String?
    var below: String?
}

struct MyData: Decodable, Equatable, Sendable {
    let unitSystem: String
    var lpaUnit: String?
    var eraseEpoch: Int?
    var unreadableNote: String?
    let profile: MyDataProfile
    let vitals: [MyDataRow]
    let bloodTests: [MyDataRow]
    let psa: MyDataRow
    var labTests: [MyDataRow]?
    let medications: [FormSection]
    var medicines: Lenient<[RecordMedicineRow]>?
    var egfr: Lenient<EgfrRow>?
    var screeningHistory: Lenient<[String: [ScreeningHistoryEntry]]>?
    var screeningResults: Lenient<[String: [FormOption]]>?
    var screeningResultQuestions: Lenient<[String: String]>?
    let screenings: [FormSection]
    var screeningNote: String?
    let supplements: SupplementsView
    let months: ScreeningMonths
    var vo2Bands: Lenient<Vo2MaxBands>?
    var inputRanges: Lenient<[String: [String: MetricInputRange]]>?
    var documents: Lenient<ShelfDocuments>?
    var alcoholAnswers: Lenient<AlcoholAnswers>?
    var planRows: Lenient<PhonePlanRows>?
    var topicLabels: Lenient<[TopicLabel]>?
}

struct MyDataProfile: Decodable, Equatable, Sendable {
    var sex: String?
    var birthYear: Int?
    var birthMonth: Int?
    var height: String?
    let heightUnit: String
    var feetInches: HeightFeetInches?
    var heightText: String?
    var alcohol: Lenient<MyData.Alcohol>?
}

struct MyDataRow: Decodable, Hashable, Sendable {
    let metric: String
    let label: String
    let unit: String
    var latest: LatestValue?
    var trend: [Double]?
    var switchable: Bool?
    var target: String?
    var previous: String?
    var series: String?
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

struct PlacedSuggestions: Decodable, Equatable, Sendable {
    var group: String?
    let suggestions: [Suggestion]
}

struct PlanCard: Decodable, Equatable, Sendable {
    let category: String
    let priority: String
    let suggestions: [Suggestion]
    var hidesHeading = false
    private enum CodingKeys: String, CodingKey { case category, priority, suggestions }
}

struct PlanReference: Decodable, Equatable, Sendable {
    let label: String
    let url: URL
}

struct PlanSection: Decodable, Equatable, Sendable {
    let key: String
    let title: String
    let cards: [PlanCard]
    var ownershipLine: String?
}

struct QuestionCard: Decodable, Equatable, Sendable {
    let id: String
    let label: String
    let lead: String
    var intro: String?
    let sections: [LibrarySection]
    let sources: [LibrarySource]
    var foldSources: Bool?
}

struct QuestionCards: Decodable, Equatable, Sendable {
    let cards: [QuestionCard]
    let topics: [String: QuestionPlacement]
}

struct QuestionPlacement: Decodable, Equatable, Sendable {
    let underRows: [String]
    let amongCards: [String]
    let cardsAbove: Int
    let last: [String]
}

struct RecordMedicineChoice: Decodable, Hashable, Sendable {
    let value: String
    let label: String
    let doses: [Double]
}

struct RecordMedicineRow: Decodable, Hashable, Sendable {
    let key: String
    let topic: String
    let label: String
    var status: MyData.MedicineStatus?
    var summary: String?
    var drug: String?
    var dose: Double?
    var doseUnit: String?
    let choices: [RecordMedicineChoice]
    let typedDose: Bool
}

struct ScreenAnswer: Decodable, Equatable, Sendable {
    let myData: MyData
    let plan: ScreenPlan
    var movedRecord: String?
}

struct ScreeningHistoryEntry: Decodable, Hashable, Sendable {
    var id: String?
    let method: String
    let methodLabel: String
    let date: String
    let dateLabel: String
    var result: String?
    var resultLabel: String?
    let derived: Bool
    var current: Bool?
}

struct ScreeningMonths: Decodable, Equatable, Sendable {
    let past: [String]
    let future: [String]
}

struct ScreeningView: Decodable, Hashable, Sendable {
    let screening: String
    let label: String
    let paragraphs: [String]
}

struct ScreenPlan: Equatable, Sendable {
    var sections: [PlanSection]?
    var tiles: [StatTile]?
    var error: String?
    var planError: Bool?
    var usProducts: [PlanSection]?
    var topics: TopicLayout?
    var screeningViews: [ScreeningView]?
    var questions: QuestionCards?
}

struct StatTile: Decodable, Equatable, Sendable {
    let key: String
    let label: String
    let value: String
    let unit: String
    var status: TileStatus?
    let about: String
}

struct Suggestion: Decodable, Equatable, Sendable {
    let id: String
    let category: String
    let priority: String
    let title: String
    let description: String
    var link: URL?
    var reason: String?
    var guidelines: [String]?
    var references: [PlanReference]?
    var ingredients: [String]?
    var usProduct: USProduct?
    var alcoholQuestion: Lenient<AlcoholWords>?
    var authority: String?
    var plain: Bool?
}

struct SupplementChoice: Decodable, Equatable, Sendable {
    let key: String
    let name: String
    let featured: Bool
    var dose: Double?
    var unit: String?
}

struct SupplementEntry: Decodable, Equatable, Sendable {
    let key: String
    let name: String
    var dose: Double?
    var unit: String?
    let startedDay: String
    var stoppedDay: String?
}

struct SupplementInsideRow: Decodable, Equatable, Sendable {
    let title: String
    var card: Suggestion?
    var note: String?
}

struct SupplementLayout: Decodable, Equatable, Sendable {
    let order: [String]
    let taking: String
    let cards: String
    let add: String
}

struct SupplementList: Decodable, Equatable, Sendable {
    let words: SupplementListWords
    let rows: [SupplementListRow]
    var group: SupplementListGroup?
    let others: [String]
    let lines: [String]
    var fdaLine: String?
}

struct SupplementListGroup: Decodable, Equatable, Sendable {
    let title: String
    let rows: [SupplementListRow]
}

struct SupplementListRow: Decodable, Equatable, Sendable {
    let key: String
    let name: String
    let title: String
    var line: String?
    var card: Suggestion?
    let dose: Bool
    var product: SupplementProductCard?
    let ticked: Bool
    var savedName: String?
    var savedKey: String?
    var confirmInCard: Bool?
}

struct SupplementListWords: Decodable, Equatable, Sendable {
    let inside: String
    let whichOne: String
    let placeholder: String
    var confirm: String?
}

struct SupplementPoint: Decodable, Equatable, Sendable {
    let text: String
    let sources: [PlanReference]
}

struct SupplementProductCard: Decodable, Equatable, Sendable {
    let product: String
    var headline: String?
    var subline: String?
    let points: [SupplementPoint]
    let lines: [String]
    var link: PlanReference?
    let inside: [SupplementInsideRow]
    var image: String?
    var safety: [String]?
}

struct SupplementsView: Decodable, Equatable, Sendable {
    let active: [SupplementEntry]
    let stopped: [SupplementEntry]
    let choices: [SupplementChoice]
    let units: [String]
    var takenNames: [String]?
    var layout: Lenient<SupplementLayout>?
    var list: Lenient<SupplementList>?
}

struct TileStatus: Decodable, Equatable, Sendable {
    let label: String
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
}

struct TopicLayout: Decodable, Equatable, Sendable {
    let sections: [TopicSection]
    let screenings: [PlacedSuggestions]
}

struct TopicSection: Decodable, Equatable, Sendable {
    let topic: String
    let cards: [PlanCard]
    var ownershipLine: String?
}

struct USProduct: Decodable, Equatable, Sendable {
    let name: String
    let line: String
    let url: URL
}

struct Vo2MaxBand: Decodable, Hashable, Sendable {
    let band: Vo2MaxBand.Key
    let label: String
    var from: Double?
    var below: Double?
}

struct Vo2MaxBands: Decodable, Equatable, Sendable {
    let sex: String
    let fromAge: Int
    let toAge: Int
    let bands: [Vo2MaxBand]
    let note: String
}
