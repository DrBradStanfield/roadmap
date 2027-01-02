import SwiftUI

/// One topic of My health as it is drawn: what stands in it, in order (US-73 AC32). Two pure producers make this value,
/// the engine's layout (`HealthLayout.drawn`) and the app's own order (`HealthPage.today`), and one view draws it.
struct DrawnTopic: Equatable, Identifiable {
    let topic: HealthTopic
    let parts: [Part]
    var id: HealthTopic { topic }

    enum Part: Equatable {
        /// `adds`: "Add blood test" ends the card.
        case values([Value], adds: Bool = false)
        /// `questions`: a guide inside a suggestion, by the suggestion's id.
        case cards([PlanCard], heading: String? = nil, questions: [String: QuestionCard] = [:])
        case questions([QuestionCard])
        case medicines([MyData.MedicineRow])
        /// What Apple Health holds now, which only the phone knows.
        case live
        case providerMedicines
        case screeningNote(String)
        /// `suggestions`: the line under a screening, by its id.
        case screenings([FormSection], suggestions: [String: Suggestion])
        case supplements(Supplements)

        var kind: String {
            switch self {
            case .values: "values"
            case .cards: "cards"
            case .questions: "questions"
            case .medicines: "medicines"
            case .live: "live"
            case .providerMedicines: "providerMedicines"
            case .screeningNote: "screeningNote"
            case .screenings: "screenings"
            case .supplements: "supplements"
            }
        }

        /// The suggestions drawn as cards, a suggested supplement's among them.
        var cards: [Suggestion] {
            switch self {
            case .cards(let cards, _, _): cards.flatMap(\.suggestions)
            case .supplements(let drawn): ((drawn.list?.rows ?? []) + (drawn.list?.group?.rows ?? [])).compactMap(\.card)
            default: []
            }
        }

        /// The suggestions drawn as the line under a screening.
        var onRows: [Suggestion] {
            guard case .screenings(let sections, let suggestions) = self else { return [] }
            return sections.flatMap(\.groups).compactMap { suggestions[$0.id] }
        }
    }

    struct Supplements: Equatable {
        /// The suggested list; nil from an engine without one.
        var list: SupplementList?
        /// The supplements taken that the list does not hold.
        var others: [SupplementsView.Row]
        var stopped: [SupplementsView.Row]
        var heading: String?
        var add: String
    }

    /// One line of a card of numbers, and the page a tap opens.
    struct Value: Equatable, Identifiable {
        let id: String
        let page: MyData.Row
        let label: String
        let value: String?
        let unit: String
        let day: String?
        var target: String?
        var previous: String?
        var trend: [Double] = []
        /// The metric whose colour the trend takes; nil for a lab test's.
        var tint: String?
        /// Drawn large, alone in its card.
        var large = false
    }

    init(_ topic: HealthTopic, _ parts: [Part]) { (self.topic, self.parts) = (topic, parts.reduce(into: []) { $0.join($1) }) }

    /// Each part under an id that stays when another kind of part comes or goes.
    var identified: [(id: String, part: Part)] {
        var counts: [String: Int] = [:]
        return parts.map { part in
            defer { counts[part.kind, default: 0] += 1 }
            return ("\(part.kind).\(counts[part.kind] ?? 0)", part)
        }
    }
}

private extension [DrawnTopic.Part] {
    /// Adds a part, one with the last when nothing stands between two runs of a kind. An empty one is left out.
    mutating func join(_ part: DrawnTopic.Part) {
        switch (last, part) {
        case (_, .values([], adds: false)), (_, .cards([], _, _)), (_, .questions([])), (_, .medicines([])): break
        case (.cards(let cards, let heading, let questions)?, .cards(let more, _, let others)):
            self[count - 1] = .cards(cards + more, heading: heading, questions: questions.merging(others) { first, _ in first })
        case (.questions(let cards)?, .questions(let more)):
            self[count - 1] = .questions(cards + more)
        case (.screenings(let sections, let suggestions)?, .screenings(let more, let others)):
            self[count - 1] = .screenings(sections + more, suggestions: suggestions.merging(others) { first, _ in first })
        default: append(part)
        }
    }
}

extension DrawnTopic.Value {
    init(_ row: MyData.Row, id: String? = nil, target: String? = nil, tint: String?, large: Bool = false) {
        self.init(id: id ?? row.id, page: row, label: row.label, value: row.latest?.value, unit: row.unit, day: row.latest?.day,
                  target: target ?? row.target, previous: row.previous, trend: row.trend ?? [], tint: tint, large: large)
    }

    init(egfr: EgfrRow, opens page: MyData.Row) {
        self.init(id: "egfr.plan", page: page, label: "eGFR", value: egfr.value, unit: egfr.unit, day: egfr.day,
                  target: egfr.source == "lab" ? "Lab result" : "Calculated", previous: egfr.previous, trend: egfr.trend, tint: "creatinine")
    }

    init(nonHdl tile: StatTile, opens page: MyData.Row) {
        self.init(id: HealthPage.Lipid.nonHdl(tile: tile, opens: page).id, page: page, label: tile.label, value: tile.value, unit: tile.unit,
                  day: page.latest?.day, tint: "total_cholesterol")
    }

    /// Waist to height in waist's place, with the waist behind it under its name when both are of one day.
    init(ratio label: String, latest: String, day: String, previous: String?, trend: [Double], waist: MyData.Row) {
        let same = waist.latest.flatMap { $0.day == day ? "\($0.value) \(waist.unit)" : nil }
        self.init(id: MyDataView.firstRow, page: waist, label: label, value: latest, unit: "", day: day, target: same,
                  previous: previous, trend: trend, tint: "waist")
    }

    /// The ratio as an answer with a layout sends it.
    init?(ratio: MyDataRow, waist: MyData.Row) {
        guard let latest = ratio.latest else { return nil }
        self.init(ratio: ratio.label, latest: latest.value, day: latest.day, previous: ratio.previous, trend: ratio.trend ?? [], waist: waist)
    }

    /// What the value column must hold.
    var width: HealthPage.Reading { (value, previous, unit, nil) }

    @MainActor func row(_ column: ValueRow.Column?) -> ValueRow {
        ValueRow(label: label, value: value, unit: unit, day: day, target: target, previous: previous, trend: trend,
                 tint: tint.map { MetricChart.colors(for: $0)[0] } ?? MetricChart.labTint, card: large, column: large ? nil : column)
    }
}

extension HealthPage {
    /// The app's own order, drawn when the engine's is missing or not whole.
    func today(_ data: MyData) -> [DrawnTopic] {
        HealthTopic.allCases.compactMap { topic in
            let parts: [DrawnTopic.Part]
            switch topic {
            case .weight: parts = advice(topic, rows: [.values(weightValues(data))], after: [.medicines(data.medicineRows("weight"))])
            case .sleep, .fitness: parts = advice(topic, rows: [.live])
            case .bloodPressure:
                let kidneys = [creatinine.map { .init($0, tint: $0.metric) }, egfrValue].compactMap { $0 }
                parts = advice(topic, rows: [.values(pressure.map { [.init($0, tint: $0.metric, large: $0.latest != nil)] } ?? []), .values(kidneys)])
            case .cholesterol: parts = advice(topic, rows: [.values(lipidValues)], after: [.medicines(data.medicineRows("cholesterol")), .providerMedicines])
            case .screening:
                guard showsScreening else { return nil }
                let screenings = data.screeningNote.map(DrawnTopic.Part.screeningNote)
                    ?? .screenings(data.screenings, suggestions: screenings.compactMapValues(\.first))
                parts = advice(topic, rows: [screenings])
            case .skin, .other:
                guard !self[topic].isEmpty else { return nil }
                parts = advice(topic)
            case .bloodTests: parts = advice(topic, rows: [.values(bloodValues, adds: true)])
            case .supplements: parts = supplementParts(data.supplements)
            }
            return DrawnTopic(topic, parts)
        }
    }

    private var egfrValue: DrawnTopic.Value? { egfr.map { .init(egfr: $0.data, opens: $0.page) } }

    private func weightValues(_ data: MyData) -> [DrawnTopic.Value] {
        let first: DrawnTopic.Value? = waist.map { waist in
            if let ratio = data.whtr?.value, let sent = DrawnTopic.Value(ratio: ratio, waist: waist) { return sent }
            guard let ratio = whtr else { return .init(waist, id: MyDataView.firstRow, tint: waist.metric) }
            return .init(ratio: ratio.history.label, latest: ratio.latest.value, day: ratio.latest.day, previous: ratio.previous, trend: ratio.trend, waist: waist)
        }
        return [first, weight.map { .init($0, target: weightTarget, tint: $0.metric) }, hba1c.map { .init($0, tint: $0.metric) }].compactMap { $0 }
    }

    private var lipidValues: [DrawnTopic.Value] {
        lipids.map { lipid in
            switch lipid {
            case .row(let row): .init(row, tint: row.metric)
            case .nonHdl(let tile, let opens): .init(nonHdl: tile, opens: opens)
            }
        }
    }

    private var bloodValues: [DrawnTopic.Value] {
        bloodTests.flatMap { row in [.init(row, tint: row.metric), row.metric == "creatinine" ? egfrValue : nil].compactMap { $0 } }
            + labs.map { .init($0, tint: nil) }
    }

    private func supplementParts(_ supplements: SupplementsView) -> [DrawnTopic.Part] {
        let order = SupplementParts(supplements.layout?.value)
        let drawn = DrawnTopic.Part.supplements(.init(supplements))
        // The suggested list already holds the supplement cards.
        if supplements.list?.value != nil { return [drawn] }
        return advice(.supplements, heading: order.cardsHeading, rows: order.takingFirst ? [drawn] : [], after: order.takingFirst ? [] : [drawn])
    }

    /// A topic's cards and guides between its rows and what comes after them.
    private func advice(_ topic: HealthTopic, heading: String? = nil, rows: [DrawnTopic.Part] = [], after: [DrawnTopic.Part] = []) -> [DrawnTopic.Part] {
        let placed = questions[topic] ?? Questions()
        let cards = self[topic].cards
        let inside = Dictionary(placed.amongCards.compactMap { card in card.suggestionId.map { ($0, card) } }, uniquingKeysWith: { first, _ in first })
        let run = { (cards: ArraySlice<PlanCard>, heading: String?) -> DrawnTopic.Part in
            let ids = Set(cards.flatMap(\.suggestions).map(\.id))
            return .cards(PlanCard.grouped(Array(cards)), heading: heading, questions: inside.filter { ids.contains($0.key) })
        }
        let (above, below) = (cards.prefix(placed.cardsAbove), cards.dropFirst(placed.cardsAbove))
        return rows + [.questions(placed.underRows), run(above, heading), .questions(placed.amongCards.filter { $0.suggestionId == nil }),
                       run(below, above.isEmpty ? heading : nil)] + after + [.questions(placed.last)]
    }
}

extension DrawnTopic.Supplements {
    init(_ supplements: SupplementsView) {
        let (list, parts) = (supplements.list?.value, SupplementParts(supplements.layout?.value))
        self.init(list: list, others: supplements.active.filter { list?.others.contains($0.key) ?? true }, stopped: supplements.stopped,
                  heading: list == nil ? parts.takingHeading : nil, add: parts.add)
    }
}
