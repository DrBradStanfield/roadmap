import SwiftUI

struct AddBloodTestSheet: View {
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
    @State private var found: [LabSearchMatch] = []
    @State private var searches = true

    var body: some View {
        let items = self.items
        NavigationStack {
            List {
                ForEach(items, id: \.id) { item in
                    Button {
                        pick(item.pick)
                        dismiss()
                    } label: {
                        HStack {
                            Text(item.name)
                            Spacer()
                            Text(item.unit).foregroundStyle(.secondary)
                        }
                    }
                    .tint(.primary)
                }
                if items.isEmpty, !typed.isEmpty {
                    if searches {
                        Button {
                            pick(.named(typed, units: []))
                            dismiss()
                        } label: {
                            Label("Add \u{201C}\(typed)\u{201D} as a new test", systemImage: "plus.circle.fill")
                        }
                    } else {
                        Text("\u{201C}\(typed)\u{201D} is not on the list. A test the app does not know cannot be added on iPhone yet.")
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Type a blood test name")
            .task(id: typed) { await find() }
            .navigationTitle("Add blood test")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }

    private var typed: String { search.trimmingCharacters(in: .whitespaces) }

    private func find() async {
        let text = typed
        guard searches, !text.isEmpty else { return found = [] }
        // Only nil means the engine has no search. A failed search finds nothing.
        let matches: [LabSearchMatch]?
        do { matches = try await engine.labSearch(text) } catch { matches = [] }
        guard !Task.isCancelled, text == typed else { return }
        if let matches { found = matches } else { searches = false }
    }

    struct Item {
        /// Must not be the name: a core test and a separate lab test can share a name.
        let id: String
        let name: String
        let unit: String
        let pick: Pick
    }

    private var held: [MyData.Row] { Self.held(data) }

    static func held(_ data: MyData) -> [MyData.Row] {
        data.bloodTests + (data.planRows?.value?.offersPsa?.value == true ? [data.psa] : []) + (data.labTests ?? [])
    }

    private var items: [Item] { Self.items(typed: typed, held: held, found: found, searches: searches) }

    static func items(typed: String, held: [MyData.Row], found: [LabSearchMatch], searches: Bool) -> [Item] {
        let row = { (row: MyData.Row) in Item(id: "row:\(row.id)", name: row.label, unit: row.unit, pick: .row(row)) }
        guard !typed.isEmpty else { return held.map(row) }
        let named = held.filter { $0.label.localizedCaseInsensitiveContains(typed) }
        guard searches else { return named.map(row) }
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
