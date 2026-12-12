import SwiftUI

/// One supplement taken now: its dose and unit, or stop taking it (US-25 AC8).
/// Stopping keeps the supplement in the record as stopped; nothing is removed.
/// The web twin is a supplement row in InputPanel.tsx renderSupplements.
struct SupplementSheet: View {
    let row: SupplementsView.Row
    /// The units health-core offers; the row's own unit stays pickable even if not listed.
    let units: [String]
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
                            .font(.title2.weight(.semibold))
                            .monospacedDigit()
                        Picker("Unit", selection: $unit) {
                            Text("Unit").tag("")
                            ForEach(unitChoices, id: \.self) { Text($0).tag($0) }
                        }
                        .labelsHidden()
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

    /// What Save does with the box's text (US-06 AC27).
    enum DoseSave: Equatable {
        /// Send this dose; nil is "no dose".
        case send(Double?)
        /// Send nothing; show `TypedNumber.doseRefused`.
        case refused
    }

    /// The web's rule: a box still showing the stored dose sends it as stored, never checked or
    /// rewritten (AC26); an empty box is "no dose"; any other text is sent only if health-core's
    /// rule (`TypedNumber.doseAllowed`) allows it.
    nonisolated static func doseSave(typed: String, stored: Double?) -> DoseSave {
        if typed == stored.map(doseText) ?? "" { return .send(stored) }
        guard TypedNumber.doseAllowed(typed) else { return .refused }
        return .send(TypedNumber.read(typed))
    }

    private func saveDose() {
        guard case .send(let value) = Self.doseSave(typed: dose, stored: row.dose) else {
            // Refused before anything is sent, in the web's words.
            return SheetSave.submit($state, dismiss: { dismiss() }) { .refused(message: TypedNumber.doseRefused, existingId: nil) }
        }
        submit(.supplement(key: row.key, name: row.name, dose: value, unit: unit.isEmpty ? nil : unit, stopped: false))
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

/// Add a supplement: search health-core's list, or add the typed name as your own.
struct AddSupplementSheet: View {
    let choices: [SupplementsView.Choice]
    /// The supplements already taken, by name: no Add for these (US-06 AC29).
    let taken: [String]
    let save: (FormEdit) async -> RecordStore.ApplyResult

    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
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
                if canAddTyped {
                    Button { submit(.customSupplement(name: typed)) } label: {
                        Label("Add \u{201C}\(typed)\u{201D}", systemImage: "plus.circle.fill")
                    }
                    .disabled(state.busy)
                }
                ForEach(matches) { choice in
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
                }
            }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search or type a name")
            .navigationTitle("Add a supplement")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(state.busy) } }
        }
        .interactiveDismissDisabled(state.busy)
    }

    private var typed: String { Self.typedName(search) }

    /// The name a typed search adds, health-core's typedSupplementName (US-06 AC31): trimmed, cut to its first 100
    /// Unicode scalars (never between a letter and its combining marks: the cut backs off to before the letter), then
    /// trimmed again. An emoji counts once and is never cut in half.
    nonisolated static func typedName(_ search: String) -> String {
        let scalars = Array(search.trimmingCharacters(in: jsTrimmed).unicodeScalars)
        var end = min(scalars.count, 100)
        if end < scalars.count, isMark(scalars[end]) {
            while end > 0, isMark(scalars[end - 1]) { end -= 1 }
            end = max(0, end - 1)
        }
        var cut = String.UnicodeScalarView()
        cut.append(contentsOf: scalars[..<end])
        return String(cut).trimmingCharacters(in: jsTrimmed)
    }

    /// What JavaScript's trim() removes: its white space and line terminators (ECMAScript), listed so the two clients
    /// trim the same characters. Foundation's whitespacesAndNewlines differs (it takes U+0085 and leaves U+FEFF).
    nonisolated private static let jsTrimmed = CharacterSet(charactersIn:
        "\u{9}\u{A}\u{B}\u{C}\u{D}\u{20}\u{A0}\u{1680}\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}"
        + "\u{2008}\u{2009}\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}")

    /// A combining mark (Unicode category M), as health-core's supplementNameCut reads \p{M}.
    nonisolated private static func isMark(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .nonspacingMark, .spacingMark, .enclosingMark: true
        default: false
        }
    }

    /// What two supplement names are compared by, health-core's supplementNameKey (US-06 AC31): NFD, lower case, upper
    /// case, NFD again. An accent typed either way is the same, case is ignored, "ß", "ẞ" and "ss" match; accents are
    /// kept. Stated here, not left to Foundation's caseInsensitiveCompare, so both clients fold the same letters.
    nonisolated static func nameKey(_ name: String) -> String {
        name.decomposedStringWithCanonicalMapping.lowercased().uppercased().decomposedStringWithCanonicalMapping
    }

    private var matches: [SupplementsView.Choice] { Self.matches(typed, choices: choices) }

    static func matches(_ typed: String, choices: [SupplementsView.Choice]) -> [SupplementsView.Choice] {
        typed.isEmpty ? choices : choices.filter { $0.name.localizedCaseInsensitiveContains(typed) }
    }

    private var canAddTyped: Bool { Self.canAdd(typed, choices: choices, taken: taken) }

    /// The web's rule: a typed name can be added unless it is a choice on the list or a supplement
    /// already taken (`taken`, the engine's takenNames, US-06 AC29), whose add would change nothing,
    /// compared by `nameKey` (AC31).
    nonisolated static func canAdd(_ typed: String, choices: [SupplementsView.Choice], taken: [String]) -> Bool {
        let key = nameKey(typed)
        return !typed.isEmpty && !(choices.map(\.name) + taken).contains { nameKey($0) == key }
    }

    private func submit(_ edit: FormEdit) {
        SheetSave.submit($state, dismiss: { dismiss() }) { await save(edit) }
    }
}
