import Foundation

/// The engine's order for My health, matched to what the record holds (US-73 AC32).
/// It gives ids and their order only. A badge, foot, notice, target or any other words in it are never read, so an engine
/// cannot put a flag or a grade from a result on the iPhone; what is said comes from `myData` and the plan, as today.
extension HealthLayout {
    /// The layout names something this answer does not hold.
    struct Unmatched: Error, Equatable { let id: String }

    func drawn(_ data: MyData, _ plan: PlanState?, _ questions: QuestionCards?) throws -> [DrawnTopic] {
        let parts = LayoutParts(data, plan, questions)
        return try topics.map { topic in
            guard let known = HealthTopic(rawValue: topic.id) else { throw Unmatched(id: topic.id) }
            return DrawnTopic(known, try parts.parts(topic.groups))
        }
    }
}

private struct LayoutParts {
    private let data: MyData
    private let tiles: PlanTiles
    private let rows: [String: MyData.Row]
    private let cards: [String: PlanCard]
    private let suggestions: [String: Suggestion]
    private let questions: [String: QuestionCard]
    private let medicines: [String: MyData.MedicineRow]

    init(_ data: MyData, _ plan: PlanState?, _ questions: QuestionCards?) {
        let sections: [PlanSection] = if case .planned(_, let sections) = plan { sections } else { [] }
        let all = sections.flatMap(\.cards)
        self.data = data
        tiles = PlanTiles(plan)
        rows = Self.keyed(data.rows) { $0.id }
        cards = Dictionary(all.flatMap { card in card.suggestions.map { ($0.id, card) } }, uniquingKeysWith: { first, _ in first })
        suggestions = Self.keyed(all.flatMap(\.suggestions)) { $0.id }
        self.questions = Self.keyed(questions?.cards ?? []) { $0.id }
        medicines = Self.keyed(data.medicines?.value ?? []) { $0.key }
    }

    private static func keyed<T>(_ items: [T], _ key: (T) -> String) -> [String: T] {
        Dictionary(items.map { (key($0), $0) }, uniquingKeysWith: { first, _ in first })
    }

    private func find<T>(_ id: String, in items: [String: T]) throws -> T {
        guard let item = items[id] else { throw HealthLayout.Unmatched(id: id) }
        return item
    }

    func parts(_ groups: [HealthLayoutGroup]) throws -> [DrawnTopic.Part] {
        let drawn = groups.map(\.lines), isList = drawn.map { $0.contains { (rank($0) ?? 0) >= Self.supplements } }
        guard let first = isList.firstIndex(of: true), let last = isList.lastIndex(of: true) else { return try drawn.flatMap(part) }
        // The supplement list is drawn as one part, from its first group to its last.
        return try drawn[..<first].flatMap(part) + [.supplements(try ordered(drawn[first...last].flatMap(\.self)))] + drawn[(last + 1)...].flatMap(part)
    }

    private static let supplements = 7

    /// Where a line's kind is drawn among its group's.
    private func rank(_ line: HealthLayoutLine) -> Int? {
        switch line {
        case .slot: 0
        case .row, .derived: 1
        case .action("addSupplement", _): Self.supplements + 3
        case .action: 2
        case .suggestion: 3
        case .question: 4
        case .medicine: 5
        case .screening: 6
        case .supplement(let id, "list", _, _, _, _, _):
            Self.supplements + (data.supplements.list?.value?.group?.rows.contains { $0.key == id } == true ? 1 : 0)
        case .supplement: Self.supplements + 2
        case .stopped: Self.supplements + 4
        case .unknown: nil
        }
    }

    /// A group in any other order would not be drawn as the engine sent it.
    private func checkOrder(_ lines: [HealthLayoutLine]) throws {
        let ranks = lines.compactMap(rank)
        guard zip(ranks, ranks.dropFirst()).allSatisfy(<=) else { throw HealthLayout.Unmatched(id: "order") }
    }

    /// One group of the layout, which is one card or one run of them.
    private func part(_ lines: [HealthLayoutLine]) throws -> [DrawnTopic.Part] {
        try checkOrder(lines)
        var (values, adds) = ([DrawnTopic.Value](), false)
        var (run, inside) = ([PlanCard](), [String: QuestionCard]())
        var (guides, taken, groups, others) = ([QuestionCard](), [MyData.MedicineRow](), [String](), [DrawnTopic.Part]())
        for line in lines {
            switch line {
            case .row(let id, _): values.append(value(try find(id, in: rows)))
            case .derived(let id, let opens, _, _): values.append(try derived(id, opens: find(opens, in: rows)))
            case .action(let id, _): adds = adds || id == "addBloodTest"
            case .suggestion(let id, let question):
                let card = try find(id, in: cards)
                run.append(PlanCard(category: card.category, priority: card.priority, suggestions: [try find(id, in: suggestions)]))
                if let question { inside[id] = try find(question, in: questions) }
            case .question(let id): guides.append(try find(id, in: questions))
            case .medicine(let id, _): taken.append(try find(id, in: medicines))
            case .screening(let id, _, _, _, _, _, _, _, _): groups.append(id)
            case .slot(let id):
                switch id {
                case "liveMetrics": others.append(.live)
                case "providerMedicines": others.append(.providerMedicines)
                case "screeningNote": if let note = data.screeningNote { others.append(.screeningNote(note)) }
                default: throw HealthLayout.Unmatched(id: id)
                }
            case .supplement(let id, _, _, _, _, _, _), .stopped(let id, _, _, _, _): throw HealthLayout.Unmatched(id: id)
            case .unknown: break
            }
        }
        return others + [.values(values, adds: adds), .cards(whole(run), questions: inside), .questions(guides), .medicines(taken)]
            + (groups.isEmpty ? [] : [try screenings(groups, lines)])
    }

    private func value(_ row: MyData.Row) -> DrawnTopic.Value {
        switch row.metric {
        case "waist": .init(row, id: MyDataView.firstRow, tint: row.metric)
        case "weight": .init(row, target: data.planRows?.value?.weightTarget, tint: row.metric)
        case MyData.bloodPressure: .init(row, tint: row.metric, large: row.latest != nil)
        default: .init(row, tint: data.labTests?.contains { $0.id == row.id } == true ? nil : row.metric)
        }
    }

    private func derived(_ id: String, opens page: MyData.Row) throws -> DrawnTopic.Value {
        switch id {
        case "whtr":
            if let drawn = data.whtr?.value.flatMap({ DrawnTopic.Value(ratio: $0, waist: page) }) { return drawn }
        case "egfr": if let egfr = data.egfr?.value { return .init(egfr: egfr, opens: page) }
        case "nonHdl": if let tile = tiles[id] { return .init(nonHdl: tile, opens: page) }
        default: break
        }
        throw HealthLayout.Unmatched(id: id)
    }

    /// The plan's own cards again from a group's suggestions, drawn as one under one heading.
    private func whole(_ run: [PlanCard]) -> [PlanCard] {
        guard let first = run.first.flatMap({ $0.suggestions.first }).flatMap({ cards[$0.id] }) else { return [] }
        let ids = Set(first.suggestions.map(\.id))
        let lead = run.prefix { ids.contains($0.suggestions.first?.id ?? "") }.flatMap(\.suggestions)
        return PlanCard.grouped([PlanCard(category: first.category, priority: first.priority, suggestions: lead)] + run.dropFirst(lead.count))
    }

    private func screenings(_ ids: [String], _ lines: [HealthLayoutLine]) throws -> DrawnTopic.Part {
        guard let first = ids.first, let section = data.screenings.first(where: { $0.groups.contains { $0.id == first } }) else {
            throw HealthLayout.Unmatched(id: ids.first ?? "")
        }
        let groups = Self.keyed(section.groups) { $0.id }
        var lead: [String: Suggestion] = [:]
        for case .screening(let id, _, _, _, _, let advice, _, _, _) in lines {
            if let suggestion = advice.first { lead[id] = try find(suggestion, in: suggestions) }
        }
        return .screenings([FormSection(id: section.id, title: section.title, intro: section.intro, groups: try ids.map { try find($0, in: groups) })], suggestions: lead)
    }

    private func ordered(_ lines: [HealthLayoutLine]) throws -> DrawnTopic.Supplements {
        try checkOrder(lines)
        var drawn = DrawnTopic.Supplements(data.supplements)
        let active = Self.keyed(data.supplements.active) { $0.key }, stopped = Self.keyed(data.supplements.stopped) { $0.key }
        let own = Self.keyed(drawn.list?.rows ?? []) { $0.key }, grouped = Self.keyed(drawn.list?.group?.rows ?? []) { $0.key }
        var (rows, more) = ([SupplementListRow](), [SupplementListRow]())
        (drawn.others, drawn.stopped) = ([], [])
        for line in lines {
            switch line {
            case .supplement(let id, "list", _, _, _, _, _): if let row = own[id] { rows.append(row) } else { more.append(try find(id, in: grouped)) }
            case .supplement(let id, _, _, _, _, _, _): drawn.others.append(try find(id, in: active))
            case .stopped(let id, _, _, _, _): drawn.stopped.append(try find(id, in: stopped))
            default: break
            }
        }
        if let list = drawn.list {
            drawn.list = SupplementList(words: list.words, rows: rows, group: list.group.map { SupplementListGroup(title: $0.title, rows: more) },
                                        others: list.others, lines: list.lines, fdaLine: list.fdaLine)
        }
        return drawn
    }
}
