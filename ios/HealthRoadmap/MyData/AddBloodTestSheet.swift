import SwiftUI

/// The last finished search, drawn until the next one lands.
struct SearchAnswer<Query: Equatable, Rows> {
    let query: Query
    /// Nil when the engine has no search.
    let rows: Rows?

    /// An "Add" offer counts only for the words typed now. A listed row is always the row shown.
    func fits(_ typed: Query) -> Bool { query == typed }
}

struct AddBloodTestSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    enum Pick {
        case row(MyData.Row)
        /// Put the stored unit first for a catalogue test. An empty list means a typed unit.
        case named(String, units: [String])
    }

    let engine: HealthEngine
    let data: MyData
    let pick: (Pick) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var answer = SearchAnswer<String, [LabSearchMatch]>(query: "", rows: [])

    var body: some View {
        let items = Self.items(typed: answer.query, held: Self.held(data), found: answer.rows)
        NavigationStack {
            List {
                ForEach(items, id: \.id) { item in
                    Button { choose(item.pick) } label: {
                        HStack {
                            Text(item.name)
                            Spacer()
                            Text(item.unit).foregroundStyle(.secondary)
                        }
                    }
                    .tint(.primary)
                }
                if items.isEmpty, !answer.query.isEmpty {
                    if answer.rows != nil {
                        Button { if answer.fits(typed) { choose(.named(typed, units: [])) } } label: {
                            Label(phoneWords.bloodTest.addName.filled(["name": answer.query]), systemImage: "plus.circle.fill")
                        }
                    } else {
                        Text("\u{201C}\(answer.query)\u{201D} is not on the list. A test the app does not know cannot be added on iPhone yet.")
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: phoneWords.bloodTest.search)
            .task(id: typed) { await find() }
            .navigationTitle(phoneWords.bloodTest.addTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(phoneWords.common.cancel) { dismiss() } } }
        }
    }

    private var typed: String { search.trimmingCharacters(in: .whitespaces) }

    private func choose(_ picked: Pick) {
        pick(picked)
        dismiss()
    }

    private func find() async {
        let text = typed
        // Only nil means the engine has no search. A failed search finds nothing.
        var rows: [LabSearchMatch]? = []
        if !text.isEmpty { do { rows = try await engine.labSearch(text) } catch {} }
        guard !Task.isCancelled, text == typed else { return }
        answer = SearchAnswer(query: text, rows: rows)
    }

    struct Item {
        /// Must not be the name: a core test and a separate lab test can share a name.
        let id: String
        let name: String
        let unit: String
        let pick: Pick
    }

    static func held(_ data: MyData) -> [MyData.Row] {
        data.bloodTests + (data.planRows?.value?.offersPsa?.value == true ? [data.psa] : []) + (data.labTests ?? [])
    }

    /// Nil `found` means the engine has no search: only the record's own tests are listed.
    static func items(typed: String, held: [MyData.Row], found: [LabSearchMatch]?) -> [Item] {
        let row = { (row: MyData.Row) in Item(id: "row:\(row.id)", name: row.label, unit: row.unit, pick: .row(row)) }
        guard !typed.isEmpty else { return held.map(row) }
        let named = held.filter { $0.label.localizedCaseInsensitiveContains(typed) }
        guard let found else { return named.map(row) }
        // A core test matches by its key, a catalogue test by its series key.
        let matched = found.map { match in
            held.first { $0.metric == match.key && ($0.series == nil) == (match.kind == "core") }.map(row)
                ?? Item(id: "match:\(match.kind):\(match.key)", name: match.name, unit: match.units.first ?? "", pick: .named(match.name, units: match.units))
        }
        let shown = Set(matched.map(\.id))
        return matched + named.map(row).filter { !shown.contains($0.id) }
    }
}

struct NamedTestEntry: View {
    let store: RecordStore
    let name: String
    let units: [String]
    let seen: RecordStore.Screen
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    @State private var unit: String

    init(store: RecordStore, name: String, units: [String], seen: RecordStore.Screen, saved: @escaping (RecordStore.ApplyResult) -> RecordStore.ApplyResult) {
        (self.store, self.name, self.units, self.seen, self.saved) = (store, name, units, seen, saved)
        _unit = State(initialValue: units.first ?? "")
    }

    var body: some View {
        var sheet = ValueEntrySheet(title: name, unit: unit, current: nil, asksForDay: true) { value, day in
            saved(await store.apply(.labAddName(name: name, value: value, day: day, unit: unit.trimmingCharacters(in: .whitespaces)), as: seen))
        } replace: { existingId, value in
            saved(await store.apply(.labCorrect(id: existingId, value: value), as: seen))
        }
        if units.isEmpty {
            sheet.typedUnit = $unit
        } else if units.count > 1 {
            sheet.units = units
            sheet.chooseUnit = { chosen in
                unit = chosen
                return nil
            }
        }
        return sheet
    }
}
