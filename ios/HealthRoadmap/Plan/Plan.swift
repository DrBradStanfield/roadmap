import SwiftUI

/// A clinical suggestion is never shown without its evidence fields.
extension Suggestion: Identifiable {
    typealias Reference = PlanReference

    /// Mark sources before the card is opened (App Review 1.4.1).
    var hasSources: Bool { !(references ?? []).isEmpty }

    var hasEvidence: Bool { reason != nil || !(guidelines ?? []).isEmpty || hasSources }

    static let reduceAlcohol = "reduce-alcohol"

    static let measureWaist = "measure-waist"
}

enum PlanState: Sendable {
    case planned(tiles: [StatTile], sections: [PlanSection])
    /// No usable height. Missing sex only leaves out the parts that need it.
    case needsDetails
    /// The engine threw on this record, in its own words.
    case failed(String)

    /// A PlanError counts as planned. Any other throw does not.
    var planned: Bool {
        if case .failed = self { return false }
        return true
    }
}

extension PlanSection: Identifiable {
    var id: String { key }
}

extension PlanCard: Identifiable {
    var id: String { suggestions.map(\.id).joined(separator: "+") }

    static func grouped(_ cards: [PlanCard]) -> [PlanCard] {
        cards.reduce(into: [PlanCard]()) { out, card in
            if let last = out.last, last.category == card.category, last.priority == card.priority {
                out[out.count - 1] = PlanCard(category: last.category, priority: last.priority, suggestions: last.suggestions + card.suggestions,
                                              hidesHeading: last.suggestions.count < 2 || last.hidesHeading)
            } else {
                out.append(card)
            }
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

enum PlanText {
    @MainActor static let disclaimer: LocalizedStringKey = "**Disclaimer:** This tool is for educational purposes only and is not a substitute for professional medical advice. Always consult with your healthcare provider before making any health decisions. General information based on published guidelines and Dr Brad's views. It may not apply to your individual situation."

    static let needsDetails = "Add your sex and height in Settings, and your cards appear here."
}
