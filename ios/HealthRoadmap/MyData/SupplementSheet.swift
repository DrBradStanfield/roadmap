import SwiftUI

/// One supplement taken now: its dose and unit, or stop taking it (US-25 AC8).
/// Stopping keeps the supplement in the record as stopped; nothing is removed.
/// The web twin is a supplement row in InputPanel.tsx renderSupplements.
struct SupplementSheet: View {
    let row: SupplementsView.Row
    /// The units health-core offers; the row's own unit stays pickable even if not listed.
    let units: [String]
    /// Decides what Save sends for the dose box (`HealthEngine.supplementDose`).
    let engine: HealthEngine
    let save: (FormEdit) async -> RecordStore.ApplyResult

    @Environment(\.dismiss) private var dismiss
    @State private var dose = ""
    @FocusState private var editingDose: Bool
    @State private var unit = ""
    @State private var confirmingStop = false
    /// The save (US-25 AC21e): its words show under the fields; Save, Cancel and swipe-down wait while busy.
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)

    var body: some View {
        sheet.pinsRecord()
    }

    private var sheet: some View {
        NavigationStack {
            Form {
                Section {
                    HStack {
                        TextField("Dose", text: $dose)
                            .analyticsMasked()
                            .keyboardType(.decimalPad)
                            .focused($editingDose)
                            .typedNumber($dose, .dose, editing: editingDose)
                            .onChange(of: dose) { SheetSave.send(&state, .wordsStale) }
                            .font(.title2.weight(.semibold))
                            .monospacedDigit()
                        Picker("Unit", selection: $unit) {
                            Text("Unit").tag("")
                            ForEach(unitChoices, id: \.self) { Text($0).tag($0) }
                        }
                        .labelsHidden()
                        .onChange(of: unit) { SheetSave.send(&state, .wordsStale) }
                    }
                } footer: {
                    if let message = state.message { Text(message).foregroundStyle(.red) } else { Text(row.dayLine(stopped: false)) }
                }
                Section {
                    Button("Stop taking \(row.name)") { confirmingStop = true }.disabled(state.busy)
                } footer: {
                    Text("It stays in your record as stopped, and you can take it again.")
                }
            }
            .navigationTitle(row.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(state.busy) }
                ToolbarItem(placement: .confirmationAction) { Button("Save", action: saveDose).disabled(state.busy) }
            }
            .confirmationDialog("Stop taking \(row.name)?", isPresented: $confirmingStop, titleVisibility: .visible) {
                Button("Stop taking") {
                    submit(.supplement(key: row.key, name: row.name, dose: row.dose, unit: row.unit, stopped: true))
                }
            }
            .onAppear {
                dose = row.dose.map(Self.doseText) ?? ""
                unit = row.unit ?? ""
            }
        }
        .interactiveDismissDisabled(state.busy)
    }

    /// The listed units, plus the row's own if the list lacks it (a featured default such as "serving").
    private var unitChoices: [String] {
        guard let own = row.unit, !own.isEmpty, !units.contains(own) else { return units }
        return [own] + units
    }

    /// Save sends the dose the engine decides (US-06 AC35): as stored while the box shows the text it was filled with,
    /// else the typed dose if health-core allows it; a refusal comes back in health-core's words and sends nothing.
    private func saveDose() {
        let (typed, unit) = (dose, unit.isEmpty ? nil : unit)
        SheetSave.submit($state, dismiss: { dismiss() }) {
            do {
                let value = try await engine.supplementDose(typed: typed, stored: row.dose, shown: row.dose.map(Self.doseText) ?? "")
                return await save(.supplement(key: row.key, name: row.name, dose: value, unit: unit, stopped: false))
            } catch {
                return RecordStore.ApplyResult(refusal: error)
            }
        }
    }

    private func submit(_ edit: FormEdit) {
        SheetSave.submit($state, dismiss: { dismiss() }) { await save(edit) }
    }

    /// "5" for a whole dose, "2.5" otherwise. `Int(_:)` traps past its range, and the
    /// schema puts no upper bound on a dose, so only a modest whole number goes through it.
    nonisolated static func doseText(_ dose: Double) -> String {
        dose.rounded() == dose && abs(dose) < 1e15 ? String(Int(dose)) : String(dose)
    }
}

extension HealthEngine {
    /// The dose the supplement sheet's Save sends, nil for none (US-06 AC35): health-core's `supplementDoseSave` through
    /// the optional door `supplementDoseSaveJson`, for the box as typed over the stored dose and the text the box was
    /// filled with (`shown`). Throws the engine's refusal in its words. An engine without the door throws the generic
    /// failure, so nothing is saved: Swift keeps no copy of the rule (US-25 AC74).
    func supplementDose(typed: String, stored: Double?, shown: String) throws -> Double? {
        let ask = String(decoding: try JSONEncoder().encode(DoseAsk(text: typed, stored: stored, shown: shown)), as: UTF8.self)
        guard let json = try doorSupplementDoseSaveJson(ask: ask) else { throw EngineError.callFailed("no supplementDoseSaveJson") }
        return try Self.readSupplementDoseSaveJson(json).dose
    }

    /// The door's ask; `stored` goes as null when there is none, never left out.
    private struct DoseAsk: Encodable {
        let text: String, stored: Double?, shown: String

        func encode(to encoder: Encoder) throws {
            var fields = encoder.container(keyedBy: CodingKeys.self)
            try fields.encode(text, forKey: .text)
            try fields.encode(stored, forKey: .stored)
            try fields.encode(shown, forKey: .shown)
        }

        private enum CodingKeys: String, CodingKey { case text, stored, shown }
    }

    /// The add search's rows for `search`, health-core's `supplementSearchOptions` through the optional door
    /// `supplementSearchJson` (US-06 AC36): the matching choices, then the typed name last when it is new. `choices`: the
    /// choices offered; `taken`: the engine's takenNames. Nil from an engine without the door (US-25 AC74).
    func supplementSearch(search: String, choices: [SupplementsView.Choice], taken: [String]) throws -> SupplementSearch? {
        let ask = SearchAsk(search: search, choices: choices.map { .init(key: $0.key, name: $0.name) }, taken: taken)
        return try doorSupplementSearchJson(ask: String(decoding: try JSONEncoder().encode(ask), as: UTF8.self)).map(Self.readSupplementSearchJson)
    }

    private struct SearchAsk: Encodable {
        struct Named: Encodable { let key: String, name: String }
        let search: String, choices: [Named], taken: [String]
    }
}

/// Add a supplement: search health-core's list, or add the typed name as your own. The rows and their order are the
/// engine's (`HealthEngine.supplementSearch`, US-06 AC36), the web's too: the matches first, the typed name last.
struct AddSupplementSheet: View {
    let choices: [SupplementsView.Choice]
    /// The supplements already taken, by name: no Add for these (US-06 AC29).
    let taken: [String]
    /// Answers the search's rows as typed.
    let engine: HealthEngine
    let save: (FormEdit) async -> RecordStore.ApplyResult

    /// One row of the search, as the engine orders them.
    enum Row: Identifiable, Equatable {
        case choice(SupplementsView.Choice)
        /// The typed name, added as the person's own.
        case custom(String)

        var id: String {
            switch self {
            case .choice(let choice): "choice:\(choice.key)"
            case .custom: "custom"
            }
        }
    }

    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    /// The engine's rows for the text typed.
    @State private var rows: [Row] = []
    /// The save (US-25 AC21e): its words show under the fields; Save, Cancel and swipe-down wait while busy.
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)

    var body: some View {
        sheet.pinsRecord()
    }

    private var sheet: some View {
        NavigationStack {
            List {
                if let message = state.message {
                    Text(message).foregroundStyle(.red)
                }
                ForEach(rows) { row in
                    switch row {
                    case .choice(let choice):
                        Button {
                            submit(.supplement(key: choice.key, name: choice.name, dose: choice.dose, unit: choice.unit, stopped: false))
                        } label: {
                            HStack {
                                Text(choice.name)
                                if choice.featured {
                                    Spacer()
                                    Image(systemName: "star.fill").foregroundStyle(.yellow).accessibilityLabel("Featured")
                                }
                            }
                        }
                        .tint(.primary)
                        .disabled(state.busy)
                    case .custom(let name):
                        Button { submit(.customSupplement(name: name)) } label: {
                            Label("Add \u{201C}\(name)\u{201D}", systemImage: "plus.circle.fill")
                        }
                        .disabled(state.busy)
                    }
                }
            }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search or type a name")
            .task(id: ask) { await find(ask) }
            .navigationTitle("Add a supplement")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(state.busy) } }
        }
        .interactiveDismissDisabled(state.busy)
    }

    /// What the rows are asked for: the text typed and the record's choices and taken names, so a sync while the
    /// sheet is open asks again.
    private struct Ask: Equatable {
        let search: String, choices: [SupplementsView.Choice], taken: [String]
    }

    private var ask: Ask { Ask(search: search, choices: choices, taken: taken) }

    /// Asks the engine for the rows of `asked`. A failed ask, or an engine without the door, lists nothing.
    private func find(_ asked: Ask) async {
        let answer = try? await engine.supplementSearch(search: asked.search, choices: asked.choices, taken: asked.taken)
        // An answer for an earlier ask that lands late never replaces the newer one's.
        guard !Task.isCancelled, asked == ask else { return }
        rows = Self.rows(answer, choices: asked.choices)
    }

    /// The engine's options as rows, in its order: a choice by its key, the typed name as given. An option this build
    /// does not know, or a key it was not offered, is left out.
    nonisolated static func rows(_ answer: SupplementSearch?, choices: [SupplementsView.Choice]) -> [Row] {
        (answer?.options ?? []).compactMap { option in
            switch option.kind {
            case "choice": choices.first { $0.key == option.key }.map(Row.choice)
            case "custom": .custom(option.name)
            default: nil
            }
        }
    }

    private func submit(_ edit: FormEdit) {
        SheetSave.submit($state, dismiss: { dismiss() }) { await save(edit) }
    }
}
