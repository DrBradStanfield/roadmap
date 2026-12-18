import SwiftUI

/// One suggestion, as the engine writes it (`Suggestion` in packages/health-core/src/types.ts).
/// The evidence fields are kept whole: a clinical suggestion is never shown without them.
extension Suggestion: Identifiable {
    typealias Reference = PlanReference

    /// Whether opening the card shows anything beyond its text: a reason, guideline tags, sources, ingredients, a link
    /// or a product. A card with none draws its whole text and no chevron (the record's general sleep cards).
    var hasDetails: Bool {
        reason != nil || !(guidelines ?? []).isEmpty || hasSources || !(ingredients ?? []).isEmpty || link != nil || usProduct != nil
    }

    /// Whether the card marks, before it is opened, that it cites sources (App Review 1.4.1).
    var hasSources: Bool { !(references ?? []).isEmpty }

    /// The one suggestion with a Dismiss button, which asks "Do you drink alcohol?" (US-60).
    static let reduceAlcohol = "reduce-alcohol"

    /// "Measure your waist circumference", shown while no waist-to-height ratio can be worked out; a row under it
    /// opens the measuring steps (`MeasureWaistLink`).
    static let measureWaist = "measure-waist"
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
extension PlanSection: Identifiable {
    var id: String { key }
}

extension PlanCard: Identifiable {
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
extension USProduct: Decodable {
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

extension StatTile: Identifiable {
    typealias Status = TileStatus
    var id: String { key }
}

extension TopicLayout {
    typealias Section = TopicSection
    typealias Placed = PlacedSuggestions
}

/// The plan's own lines on My health.
enum PlanText {
    /// The web's disclaimer (ResultsPanel.tsx, `health-disclaimer`) with the record's last sentences (draft, Brad 2026-12-10).
    @MainActor static let disclaimer: LocalizedStringKey = "**Disclaimer:** This tool is for educational purposes only and is not a substitute for professional medical advice. Always consult with your healthcare provider before making any health decisions. General information based on published guidelines and Dr Brad's views. It may not apply to your individual situation."

    /// health-core's PlanError in a plain sentence: its own words are written for connectors.
    static let needsDetails = "Add your sex and height in Settings, and your cards appear here."
}
