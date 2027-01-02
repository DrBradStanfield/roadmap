import Foundation

/// What My health must draw and what a drawing holds, in the same words, so an engine's order is drawn only when it is whole
/// (US-73 AC33). health-core's `expectedItems` is the same list; layout-items-cases.json holds the two together.
extension HealthPage {
    /// The engine's order, or nil when it would leave anything out, draw anything twice or move a card (US-73 AC4).
    static func engineOrder(_ layout: HealthLayout?, _ data: MyData, _ plan: PlanState?, _ topics: TopicLayout?, _ questions: QuestionCards?) -> [DrawnTopic]? {
        guard let drawn = try? layout?.drawn(data, plan, questions),
              drawn.flatMap(\.items).sorted() == held(data, plan, topics, questions).sorted() else { return nil }
        return drawn
    }

    /// Each thing once in its topic, from the record and the plan, never from the layout: an engine's mistake must not hide itself.
    static func held(_ data: MyData, _ plan: PlanState?, _ topics: TopicLayout?, _ questions: QuestionCards?) -> [String] {
        var items: [String] = []
        func add(_ topic: String, _ kind: String, _ ids: [String]) { items += ids.map { "\(topic): \(kind) \($0)" } }
        values(data, add)
        items += ["sleep: live", "fitness: live", "cholesterol: providerMedicines"]
        for row in data.medicines?.value ?? [] { add(row.topic, "medicine", [row.key]) }

        let list = data.supplements.list?.value
        let offered = (list?.rows ?? []) + (list?.group?.rows ?? [])
        let ticked = Set(offered.compactMap(\.savedKey))
        add("supplements", "offered", offered.map(\.key))
        add("supplements", "taken", data.supplements.active.map(\.key).filter { !ticked.contains($0) })
        add("supplements", "stopped", data.supplements.stopped.map(\.key))
        items.append("supplements: add")

        let sections: [PlanSection] = if case .planned(_, let sections) = plan { sections } else { [] }
        var cards: [String: [String]] = [:]
        for (topic, placed) in topics?.sections.map({ ($0.topic, $0.cards) }) ?? [("other", sections.flatMap(\.cards))] {
            let topic = HealthTopic(rawValue: topic)?.rawValue ?? "other"
            // The suggested list draws the supplement cards.
            if list == nil || topic != "supplements" { cards[topic, default: []] += placed.flatMap(\.suggestions).map(\.id) }
        }
        for (topic, ids) in cards { add(topic, "card", ids.enumerated().map { "\($0.offset + 1) \($0.element)" }) }
        let onRows = topics?.screenings ?? []
        if data.screeningNote != nil {
            items.append("screening: note")
        } else {
            add("screening", "section", data.screenings.filter { !$0.groups.isEmpty }.map(\.item))
            for group in data.screenings.flatMap(\.groups) {
                add("screening", "group", [group.id])
                // Its row says the first. Its sheet says the rest.
                add("screening", "advice", onRows.filter { $0.group == group.id }.compactMap { $0.suggestions.first?.id })
            }
        }
        let drawn = Set(cards.values.joined()).union(onRows.flatMap(\.suggestions).map(\.id))
            .union(offered.flatMap { [$0.card?.id] + ($0.product?.inside ?? []).map(\.card?.id) }.compactMap(\.self))
        // The waist row asks for the waist itself.
        add("nowhere", "suggestion", Set(sections.flatMap(\.cards).flatMap(\.suggestions).map(\.id)).subtracting(drawn).filter { $0 != "measure-waist" })
        for (topic, at) in questions?.topics ?? [:] { add(topic, "question", at.underRows + at.amongCards + at.last) }

        let always: [HealthTopic] = [.weight, .sleep, .fitness, .bloodPressure, .cholesterol, .bloodTests, .supplements]
        let screening = data.screeningNote != nil || !data.screenings.isEmpty ? ["screening"] : []
        return items + Set(always.map(\.rawValue) + screening + cards.filter { !$0.value.isEmpty }.keys)
    }

    private static func values(_ data: MyData, _ add: (String, String, [String]) -> Void) {
        let (rows, tests) = (data.planRows?.value, data.bloodTests.map(\.id))
        let kidneys = tests.filter { $0 == "creatinine" }
        let egfr = !kidneys.isEmpty && data.egfr?.value != nil && rows?.egfrOpens != nil ? ["egfr opens \(rows?.egfrOpens ?? "")"] : []
        let (pressure, body) = (data.vitals.filter { $0.metric == MyData.bloodPressure }, data.vitals.filter { $0.metric != MyData.bloodPressure })
        add("weight", "value", body.map { $0.metric == "waist" && data.whtr?.value?.latest != nil ? "whtr opens waist" : $0.id } + tests.filter { $0 == "hba1c" })
        add("bloodPressure", "value", pressure.map(\.id) + kidneys + egfr)
        add("cholesterol", "value", (rows?.cholesterol ?? []).map { $0 == "nonHdl" ? "nonHdl opens \(rows?.nonHdlOpens ?? "")" : $0 })
        let labs = (data.labTests ?? []).map(\.id).filter { egfr.isEmpty || $0 != rows?.egfrHides }
        add("bloodTests", "value", tests + (rows?.listsPsa?.value == true ? [data.psa.id] : []) + egfr + labs + ["add"])
    }
}

extension DrawnTopic {
    var items: [String] {
        let cards = parts.flatMap { part -> [Suggestion] in if case .cards(let cards, _, _) = part { cards.flatMap(\.suggestions) } else { [] } }
        return [id.rawValue] + (cards.enumerated().map { "card \($0.offset + 1) \($0.element.id)" } + parts.flatMap(\.items)).map { "\(id.rawValue): \($0)" }
    }
}

private extension DrawnTopic.Part {
    /// All but the cards, which a topic numbers through.
    var items: [String] {
        switch self {
        case .values(let values, let adds): values.map { "value \($0.item)" } + (adds ? ["value add"] : [])
        case .cards(let cards, _, let inside): cards.flatMap(\.suggestions).compactMap { inside[$0.id] }.map { "question \($0.id)" }
        case .questions(let cards): cards.map { "question \($0.id)" }
        case .medicines(let rows): rows.map { "medicine \($0.key)" }
        case .live: ["live"]
        case .providerMedicines: ["providerMedicines"]
        case .screeningNote: ["note"]
        case .screenings(let sections, let advice):
            sections.map { "section \($0.item)" } + sections.flatMap(\.groups).flatMap { group in ["group \(group.id)"] + (advice[group.id].map { ["advice \($0.id)"] } ?? []) }
        case .supplements(let drawn):
            ((drawn.list?.rows ?? []) + (drawn.list?.group?.rows ?? [])).map { "offered \($0.key)" }
                + drawn.others.map { "taken \($0.key)" } + drawn.stopped.map { "stopped \($0.key)" } + ["add"]
        }
    }
}

private extension FormSection {
    /// By all its screenings, so a section drawn in two halves matches neither.
    var item: String { groups.map(\.id).sorted().joined(separator: ", ") }
}

private extension DrawnTopic.Value {
    var item: String {
        switch id {
        // The ratio stands in the waist's place, under its own name.
        case MyDataView.firstRow: label == page.label ? page.id : "whtr opens \(page.id)"
        case "egfr.plan": "egfr opens \(page.id)"
        case "nonHdl": "nonHdl opens \(page.id)"
        default: id
        }
    }
}
