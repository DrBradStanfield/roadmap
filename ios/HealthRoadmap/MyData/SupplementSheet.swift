import SwiftUI

struct SupplementSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let row: SupplementsView.Row
    let units: [String]
    let engine: HealthEngine
    let save: (FormEdit) async -> RecordStore.ApplyResult

    @Environment(\.dismiss) private var dismiss
    @State private var dose = ""
    @FocusState private var editingDose: Bool
    @State private var unit = ""
    @State private var confirmingStop = false
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)

    var body: some View {
        sheet.pinsRecord()
    }

    private var sheet: some View {
        NavigationStack {
            Form {
                Section {
                    HStack {
                        TextField(phoneWords.supplement.dose, text: $dose)
                            .analyticsMasked()
                            .keyboardType(.decimalPad)
                            .focused($editingDose)
                            .typedNumber($dose, .dose, editing: editingDose)
                            .onChange(of: dose) { SheetSave.send(&state, .wordsStale) }
                            .font(.title2.weight(.semibold))
                            .monospacedDigit()
                        Picker(phoneWords.entry.unit, selection: $unit) {
                            Text(phoneWords.entry.unit).tag("")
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
                ToolbarItem(placement: .cancellationAction) { Button(phoneWords.common.cancel) { dismiss() }.disabled(state.busy) }
                ToolbarItem(placement: .confirmationAction) { Button(phoneWords.common.save, action: saveDose).disabled(state.busy) }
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
        .announces(state.message)
        .interactiveDismissDisabled(state.busy)
    }

    // Keep the stored unit selectable even if it is missing from the list.
    private var unitChoices: [String] {
        guard let own = row.unit, !own.isEmpty, !units.contains(own) else { return units }
        return [own] + units
    }

    private func saveDose() {
        let (typed, unit) = (dose, unit.isEmpty ? nil : unit)
        SheetSave.submit($state, dismiss: { dismiss() }) {
            do {
                let value = try await engine.supplementDose(typed: typed, stored: row.dose, shown: row.dose.map(Self.doseText) ?? "", unit: unit ?? "", previousUnit: row.unit ?? "")
                return await save(.supplement(key: row.key, name: row.name, dose: value, unit: unit, stopped: false))
            } catch {
                return RecordStore.ApplyResult(refusal: error)
            }
        }
    }

    private func submit(_ edit: FormEdit) {
        SheetSave.submit($state, dismiss: { dismiss() }) { await save(edit) }
    }

    /// Int(_:) traps past its range and doses have no schema upper bound.
    nonisolated static func doseText(_ dose: Double) -> String {
        dose.rounded() == dose && abs(dose) < 1e15 ? String(Int(dose)) : String(dose)
    }
}

extension HealthEngine {
    // Pass the original dose text as shown so an unchanged box keeps the stored dose.
    func supplementDose(typed: String, stored: Double?, shown: String, unit: String? = nil, previousUnit: String? = nil) throws -> Double? {
        let ask = String(decoding: try JSONEncoder().encode(DoseAsk(text: typed, stored: stored, shown: shown, unit: unit, previousUnit: previousUnit)), as: UTF8.self)
        guard let json = try doorSupplementDoseSaveJson(ask: ask) else { throw EngineError.callFailed("no supplementDoseSaveJson") }
        return try Self.readSupplementDoseSaveJson(json).dose
    }

    /// Encodes nil `stored` as null rather than omitting the key.
    private struct DoseAsk: Encodable {
        let text: String, stored: Double?, shown: String, unit: String?, previousUnit: String?

        func encode(to encoder: Encoder) throws {
            var fields = encoder.container(keyedBy: CodingKeys.self)
            try fields.encode(text, forKey: .text)
            try fields.encode(stored, forKey: .stored)
            try fields.encode(shown, forKey: .shown)
            try fields.encodeIfPresent(unit, forKey: .unit)
            try fields.encodeIfPresent(previousUnit, forKey: .previousUnit)
        }

        private enum CodingKeys: String, CodingKey { case text, stored, shown, unit, previousUnit }
    }

    func supplementSearch(search: String, choices: [SupplementsView.Choice], taken: [String]) throws -> SupplementSearch? {
        let ask = SearchAsk(search: search, choices: choices.map { .init(key: $0.key, name: $0.name) }, taken: taken)
        return try doorSupplementSearchJson(ask: String(decoding: try JSONEncoder().encode(ask), as: UTF8.self)).map(Self.readSupplementSearchJson)
    }

    private struct SearchAsk: Encodable {
        struct Named: Encodable { let key: String, name: String }
        let search: String, choices: [Named], taken: [String]
    }
}

struct AddSupplementSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let choices: [SupplementsView.Choice]
    // Names already taken. Do not offer Add for these.
    let taken: [String]
    let engine: HealthEngine
    let save: (FormEdit) async -> RecordStore.ApplyResult

    enum Row: Identifiable, Equatable {
        case choice(SupplementsView.Choice)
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
    @State private var answer: SearchAnswer<Ask, [Row]>?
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
                ForEach(answer?.rows ?? []) { row in
                    switch row {
                    case .choice(let choice):
                        Button {
                            submit(.supplement(key: choice.key, name: choice.name, dose: choice.dose, unit: choice.unit, stopped: false))
                        } label: {
                            HStack {
                                Text(choice.name)
                                if choice.featured {
                                    Spacer()
                                    Image(systemName: "star.fill").foregroundStyle(.yellow).accessibilityLabel(phoneWords.supplement.featured)
                                }
                            }
                        }
                        .tint(.primary)
                        .disabled(state.busy)
                    case .custom(let name):
                        Button { if answer?.fits(ask) == true { submit(.customSupplement(name: name)) } } label: {
                            Label(phoneWords.supplement.addName.filled(["name": name]), systemImage: "plus.circle.fill")
                        }
                        .disabled(state.busy)
                    }
                }
            }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: phoneWords.supplement.search)
            .task(id: ask) { await find(ask) }
            .navigationTitle(phoneWords.supplement.addTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(phoneWords.common.cancel) { dismiss() }.disabled(state.busy) } }
        }
        .announces(state.message)
        .interactiveDismissDisabled(state.busy)
    }

    // Include choices and taken names so a sync refreshes the search even if the text stays the same.
    private struct Ask: Equatable {
        let search: String, choices: [SupplementsView.Choice], taken: [String]
    }

    private var ask: Ask { Ask(search: search, choices: choices, taken: taken) }

    private func find(_ asked: Ask) async {
        let found = try? await engine.supplementSearch(search: asked.search, choices: asked.choices, taken: asked.taken)
        guard !Task.isCancelled, asked == ask else { return }
        answer = SearchAnswer(query: asked, rows: Self.rows(found, choices: asked.choices))
    }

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
