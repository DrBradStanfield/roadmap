import SwiftUI

/// One suggestion, as the engine writes it (`Suggestion` in packages/health-core/src/types.ts).
/// The evidence fields are kept whole: a clinical suggestion is never shown without them.
struct Suggestion: Decodable, Identifiable {
    struct Reference: Decodable {
        let label: String
        let url: URL
    }

    let id: String
    /// nutrition, exercise, bloodwork, blood_pressure, general, sleep, medication, screening, supplements, skin
    let category: String
    /// urgent, attention or info
    let priority: String
    let title: String
    let description: String
    /// A product page the title links to on the web, such as a sunscreen.
    let link: URL?
    /// Why the engine made this suggestion ("Why this suggestion?" on the web).
    let reason: String?
    /// Guideline tags, such as "ESC/EAS 2025".
    let guidelines: [String]?
    let references: [Reference]?
    /// A product's ingredient list, shown as bullets.
    let ingredients: [String]?
    /// Dr Brad's product for this card, for a US adult (US-61): only in the engine's `usProducts`.
    let usProduct: USProduct?
    /// The Dismiss question's words, on the reduce-alcohol suggestion only (US-60 AC7, health-core
    /// `appAlcoholQuestion`); nil from an older engine, which shows no Dismiss. Read leniently.
    let alcoholQuestion: Lenient<AlcoholWords>?

    /// The named authority a screening card follows (US-77, the record plan's screening cards), shown on its face.
    let authority: String?

    /// Whether opening the card shows anything beyond its text: a reason, guideline tags, sources, ingredients, a link
    /// or a product. A card with none draws its whole text and no chevron (the record's general sleep cards).
    var hasDetails: Bool {
        reason != nil || !(guidelines ?? []).isEmpty || hasSources || !(ingredients ?? []).isEmpty || link != nil || usProduct != nil
    }

    /// Whether the card marks, before it is opened, that it cites sources (App Review 1.4.1).
    var hasSources: Bool { !(references ?? []).isEmpty }

    /// The one suggestion with a Dismiss button, which asks "Do you drink alcohol?" (US-60).
    static let reduceAlcohol = "reduce-alcohol"
}

/// The alcohol question's words for the answer the record holds, as the engine sends them (US-60 AC7).
struct AlcoholWords: Decodable, Sendable, Equatable {
    let title: String
    let message: String
    /// Shown after "I still drink".
    let stillDrinks: String
}

/// The plan for one record, as the engine's `screenJson` gave it with My health's rows (US-25 AC2).
enum PlanState: Sendable {
    /// The plan: its tiles and sections.
    case planned(tiles: [StatTile], sections: [PlanSection])
    /// health-core's one PlanError: no usable height (plan.ts). No sex is a plan without
    /// the parts that need it (US-07 AC8). The engine worked.
    case needsDetails
    /// The engine threw on this record, in its own words.
    case failed(String)

    /// Whether the engine planned the record: a plan, or health-core's own PlanError.
    /// Any other throw is not: the failure an engine on trial exists to catch (US-25 AC18).
    var planned: Bool {
        if case .failed = self { return false }
        return true
    }
}

/// One section of the plan screen, as health-core's `planSections` lays it out
/// (packages/health-core/src/plan-sections.ts); the web's results panel uses the same.
struct PlanSection: Decodable, Identifiable {
    let key: String
    let title: String
    let cards: [PlanCard]
    /// Who owns the products, under the section's last card when any of its cards shows one (US-61 AC7).
    let ownershipLine: String?

    var id: String { key }
}

/// One card: a single suggestion, or two or more of one category grouped together.
struct PlanCard: Decodable, Identifiable {
    let category: String
    /// The card's badge: the highest priority among its suggestions.
    let priority: String
    let suggestions: [Suggestion]
    /// A grouped card under a heading that already names it (Sleep, Fitness) draws no heading row of its own.
    var hidesHeading = false

    private enum CodingKeys: String, CodingKey { case category, priority, suggestions }

    var id: String { suggestions.map(\.id).joined(separator: "+") }

    /// Runs of cards of one category and the same priority joined into one grouped card, in order: several cards
    /// with one icon each draw as one card with a heading row, as Nutrition does.
    static func grouped(_ cards: [PlanCard]) -> [PlanCard] {
        cards.reduce(into: [PlanCard]()) { out, card in
            if let last = out.last, last.category == card.category, last.priority == card.priority {
                out[out.count - 1] = PlanCard(category: last.category, priority: last.priority, suggestions: last.suggestions + card.suggestions,
                                              hidesHeading: true)
            } else {
                out.append(card)
            }
        }
    }
}

/// Dr Brad's product on one supplement card (US-61). The engine's `screenJson` gives the
/// sections ready to draw in `plan.usProducts` from health-core's us-products.ts: blocks only
/// for a known adult on a US App Store storefront, so every word, link and card choice
/// updates with the engine. The app only draws them.
struct USProduct: Decodable, Sendable {
    let name: String
    let line: String
    /// The product page with the fixed UTM tag; nothing from the record.
    let url: URL

    private enum CodingKeys: CodingKey { case name, line, url }

    /// Refuses a link that is not https on microvitamin.com, so a signed engine cannot point
    /// one anywhere else (US-61): the whole `usProducts` then fails to decode and the plan
    /// shows with no block.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        line = try c.decode(String.self, forKey: .line)
        url = try c.decode(URL.self, forKey: .url)
        guard url.scheme?.lowercased() == "https", url.host()?.lowercased() == "microvitamin.com" else {
            throw DecodingError.dataCorruptedError(forKey: .url, in: c, debugDescription: "a product link must be https on microvitamin.com")
        }
    }
}

/// One summary tile above the plan, as the engine writes it (ios/engine/entry.ts `screenJson`): the web's
/// Quick Stats. Every word and number is the engine's; the app only draws it (US-25 AC22).
struct StatTile: Decodable, Identifiable {
    struct Status: Decodable {
        let label: String
        /// normal, info, attention or urgent: the web's status colour. Absent: no colour.
        let tone: String?
    }

    /// Evidence behind a tap, as on the web.
    struct Evidence: Decodable {
        let reason: String
        let guidelines: [String]
        let references: [Suggestion.Reference]
    }

    /// whtr, bmi, ibw, protein, apoB, nonHdl, ldl, egfr, lpa or hba1c.
    let key: String
    let label: String
    let value: String
    /// Empty for a value with no unit (BMI, waist-to-height).
    let unit: String
    let status: Status?
    let evidence: Evidence?
    /// What the tile is, in plain words (US-57 AC5); a known minor's tile has it too, so
    /// every tile opens.
    let about: String

    var id: String { key }
}

/// The plan's cards by topic for My health (health-core `topicSections`, `plan.topics`, US-73 AC3):
/// every suggestion is a card in a topic, or sits on a row (a screening group by its id; the record
/// plan holds no medicine suggestion, US-77); an urgent one is both. The engine decides every placement.
/// Dr Brad's view on one screening where his rule differs from the authority's (US-77): the same note for every
/// record, drawn after that screening's question in Cancer screening.
struct ScreeningView: Decodable, Sendable, Hashable {
    /// The screening's group id: "colorectal" or "dexa".
    let screening: String
    let label: String
    let paragraphs: [String]
}

struct TopicLayout: Decodable {
    struct Section: Decodable {
        /// weight, sleep, fitness, bloodPressure, cholesterol, screening, skin, bloodTests,
        /// supplements or other; one the app does not know is drawn under Other.
        let topic: String
        let cards: [PlanCard]
        /// Who owns the products, under the supplement cards (US-61 AC7).
        let ownershipLine: String?
    }

    /// Suggestions on one row: a screening group's `group`. The engine's medicine rows are not read: no row draws them (US-77).
    struct Placed: Decodable {
        let group: String?
        let suggestions: [Suggestion]
    }

    let sections: [Section]
    let screenings: [Placed]
}

/// The plan's own lines on My health.
enum PlanText {
    /// The web's disclaimer (ResultsPanel.tsx, `health-disclaimer`) with the record's last sentences (draft, Brad 2026-12-10).
    @MainActor static let disclaimer: LocalizedStringKey = "**Disclaimer:** This tool is for educational purposes only and is not a substitute for professional medical advice. Always consult with your healthcare provider before making any health decisions. General information based on published guidelines and Dr Brad's views. It may not apply to your individual situation."

    /// health-core's PlanError in a plain sentence: its own words are written for connectors.
    static let needsDetails = "Add your sex and height in Settings, and your cards appear here."
}
