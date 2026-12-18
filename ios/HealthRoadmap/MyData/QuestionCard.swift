import Foundation

/// A question card: a button on a My health section, worded as a question, that opens static education text.
/// The same card for every reader: it reads no record, and nothing in it is picked or marked by a value.
/// The approved text lives once, in health-core `question-cards.ts` (US-79 AC6); the app reads the copy
/// build-engine.mjs bundles, `question-cards.json`.
struct QuestionCard: Identifiable, Equatable, Sendable, Decodable {
    typealias Section = LibraryPage.Section
    typealias Source = LibraryPage.Source

    let id: String
    /// The button's words, and the card's title.
    let label: String
    /// One line under the title.
    let lead: String
    /// A paragraph between the lead and the first section, when the card has one.
    var intro: String?
    /// A few short sections, each a small heading over bullets or numbered steps.
    let sections: [Section]
    let sources: [Source]
}

/// The bundled question cards and each topic's offer (US-79 AC7): health-core `questionCardsFor` decides which cards a
/// topic offers, for an adult or unknown age and for a known minor; the app only looks the list up.
struct QuestionCatalogue: Decodable, Sendable {
    struct Offers: Decodable, Sendable {
        let adult: [String: [String]]
        let minor: [String: [String]]
    }

    let cards: [QuestionCard]
    let topics: Offers

    /// The app's copy; nil when it is missing or cannot be read, and then no question row shows.
    static let bundled = read(Bundle.main.url(forResource: "question-cards", withExtension: "json").flatMap { try? Data(contentsOf: $0) })

    static func read(_ data: Data?) -> QuestionCatalogue? {
        data.flatMap { try? JSONDecoder().decode(QuestionCatalogue.self, from: $0) }
    }

    /// The cards `topic` offers, in order. An id the list names but the cards lack is left out.
    func cards(for topic: HealthTopic, knownMinor: Bool) -> [QuestionCard] {
        ((knownMinor ? topics.minor : topics.adult)[topic.rawValue] ?? []).compactMap { id in cards.first { $0.id == id } }
    }
}
