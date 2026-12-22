import SwiftUI

/// A topic's medicines (Brad 2026-12-09, US-77): a "Medications" block of class rows.
/// A recorded Metformin formulation and dose adds a row. Each row shows the class and what the record holds
/// ("Rosuvastatin 5 mg", "Not taking"), or a quiet "Add". A tap opens one sheet for every class.
/// Health-core supplies the rows and writes (record-medicine-rows.ts). Swift draws them.
/// No web twin yet: the web keeps its full form (InputPanel.tsx renderMedications).
struct MedicationsSection: View {
    let rows: [MyData.MedicineRow]
    /// Opens a class's sheet (`MedicineSheet`, held by MyDataView, US-73 AC17).
    let show: (MyData.MedicineRow) -> Void

    var body: some View {
        if !rows.isEmpty {
            Section {
                // One card, as the Nutrition card: its heading row, then the class rows with a hairline between each (Brad 2026-12-09).
                VStack(alignment: .leading, spacing: 0) {
                    CardHeading(title: "Medications") { EmptyView() }
                    CardRows(rows) { row in
                        Button { show(row) } label: { MedicineRowView(row: row).padding(.horizontal, 16).padding(.vertical, 14) }
                            .buttonStyle(.plain)
                    }
                }
                .padding(.bottom, 4)
                .cardGround()
                .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0))
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            }
            .listSectionSpacing(.compact)
        }
    }
}

/// One class row: its name, then what the record holds, or "Add" in the accent.
struct MedicineRowView: View {
    let row: MyData.MedicineRow

    var body: some View {
        HStack(spacing: 12) {
            Text(row.label)
            Spacer(minLength: 8)
            Text(row.summary ?? "Add")
                .foregroundStyle(row.summary == nil ? Color.accentColor : .secondary)
                .multilineTextAlignment(.trailing)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(row.summary == nil ? "Records this medicine" : "Changes this medicine")
    }
}

/// The one medicine sheet: status, then the medicine when the class has more than one, then the dose from the repo's
/// list, typed (where the class takes a typed dose) or not sure. Nothing is saved until Save, and never a made-up dose.
/// The rules are health-core's record-medicine-sheet.ts; MedicineSheetTableTests replays its case table against these.
struct MedicineSheet: View {
    let row: MyData.MedicineRow
    let save: (FormEdit) async -> RecordStore.ApplyResult

    /// The sheet's dose answer.
    enum Dose: Hashable {
        case listed(Double)
        /// The recorded dose, shown in its own unit, where the class takes no typed dose and the sheet lists no such dose (US-79 AC35).
        case held(Double)
        case typed
        case notSure
    }

    @Environment(\.dismiss) private var dismiss
    @State private var status: MyData.MedicineStatus = .taking
    @State private var drug: String?
    @State private var dose: Dose?
    @State private var typed = ""
    @FocusState private var typing: Bool
    /// The save (US-25 AC21e): its words show under the fields; Save, Cancel and swipe-down wait while busy.
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)

    var body: some View {
        sheet.pinsRecord()
    }

    private var choice: MyData.MedicineChoice? { Self.choice(row: row, drug: drug) }

    /// The medicine the dose belongs to: a one-medicine class's own, else the one picked.
    nonisolated static func choice(row: MyData.MedicineRow, drug: String?) -> MyData.MedicineChoice? {
        row.choices.count == 1 ? row.choices.first : row.choices.first { $0.value == drug }
    }

    /// Save waits for a dose choice: the medicine has listed strengths, or the class takes a typed dose.
    nonisolated static func needsDose(row: MyData.MedicineRow, choice: MyData.MedicineChoice?) -> Bool {
        choice.map { !$0.doses.isEmpty || row.typedDose } == true
    }

    private var layout: Layout { Self.layout(status: status, row: row, choice: choice, dose: dose) }

    /// Where the engine's words show under the fields (US-77 AC19).
    enum WordsPlace: Equatable { case status, medicine, dose }

    /// The sections drawn below status, and the one whose footer carries the engine's words.
    struct Layout: Equatable {
        let medicine: Bool
        let dose: Bool
        let words: WordsPlace?
    }

    nonisolated static func layout(status: MyData.MedicineStatus, row: MyData.MedicineRow, choice: MyData.MedicineChoice?, dose: Dose?) -> Layout {
        let medicine = status == .taking && row.choices.count > 1
        let dose = status == .taking && needsDose(row: row, choice: choice) || unchanged(status: status, dose: dose)
        return Layout(medicine: medicine, dose: dose, words: dose ? .dose : medicine ? .medicine : .status)
    }

    @ViewBuilder private func words(at place: WordsPlace) -> some View {
        if layout.words == place, let message = state.message { Text(message).foregroundStyle(.red) }
    }

    private var sheet: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Status", selection: $status) {
                        ForEach(MyData.MedicineStatus.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                } footer: {
                    words(at: .status)
                }
                if layout.medicine {
                    Section {
                        Picker("Medicine", selection: $drug) {
                            ForEach(row.choices) { Text($0.label).tag(Optional($0.value)) }
                        }
                        .pickerStyle(.inline)
                        .labelsHidden()
                    } header: {
                        Text("Medicine")
                    } footer: {
                        words(at: .medicine)
                    }
                }
                if layout.dose, let choice {
                    Section {
                        if case .held(let recorded) = dose {
                            Text("\(SupplementSheet.doseText(recorded)) \(row.doseUnit ?? "mg")").foregroundStyle(.secondary)
                        }
                        DoseChips(doses: choice.doses, typedDose: row.typedDose, dose: $dose)
                        if dose == .typed {
                            HStack {
                                TextField("Dose", text: $typed)
                                    .keyboardType(.decimalPad)
                                    .focused($typing)
                                    .monospacedDigit()
                                    .analyticsMasked() // a typed dose is a health value: Clarity never sees it (US-25 AC19)
                                Text("mg").foregroundStyle(.secondary)
                            }
                        }
                    } header: {
                        Text("Dose")
                    } footer: {
                        words(at: .dose)
                    }
                }
            }
            .firmTopEdge()
            .navigationTitle(row.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(state.busy) }
                ToolbarItem(placement: .confirmationAction) { Button("Save", action: submit).disabled(state.busy || answer == nil && !unchanged) }
            }
            .onAppear(perform: start)
            // A changed answer clears the engine's words, as typing does in the value sheets (US-77 AC19).
            .onChange(of: status) { SheetSave.send(&state, .wordsStale) }
            .onChange(of: drug) {
                SheetSave.send(&state, .wordsStale)
                let kept = Self.dose(dose, afterPicking: drug, row: row)
                if kept != dose { dose = kept }
            }
            .onChange(of: dose) { SheetSave.send(&state, .wordsStale); typing = dose == .typed }
            .onChange(of: typed) { SheetSave.send(&state, .wordsStale) }
        }
        .interactiveDismissDisabled(state.busy)
    }

    /// What the sheet holds: the status, the medicine picked, the dose answer and the typed box's text.
    struct Answers: Equatable {
        var status: MyData.MedicineStatus
        var drug: String?
        var dose: Dose?
        var typed = ""
    }

    private func start() {
        let opened = Self.start(row)
        status = opened.status
        drug = opened.drug
        dose = opened.dose
        if opened.dose == .typed { typed = opened.typed }
    }

    /// The sheet opens on what the record holds; with nothing recorded, on "Taking" and no medicine picked.
    nonisolated static func start(_ row: MyData.MedicineRow) -> Answers {
        let drug = row.drug ?? (row.choices.count == 1 ? row.choices.first?.value : nil)
        var opened = Answers(status: row.status ?? .taking, drug: drug)
        guard row.status == .taking else { return opened }
        if let recorded = row.dose {
            if ["", "mg"].contains(row.doseUnit ?? "mg"), choice(row: row, drug: drug)?.doses.contains(recorded) == true {
                opened.dose = .listed(recorded)
            } else if !row.typedDose {
                opened.dose = .held(recorded)
            } else {
                opened.dose = .typed
                opened.typed = SupplementSheet.doseText(recorded)
            }
        } else {
            opened.dose = .notSure
        }
        return opened
    }

    /// A new medicine picked keeps the dose, unless it is the recorded medicine's held dose or a listed strength the
    /// new medicine does not list. Opening the sheet also lands here, with the recorded medicine: its held dose stays.
    nonisolated static func dose(_ dose: Dose?, afterPicking drug: String?, row: MyData.MedicineRow) -> Dose? {
        switch dose {
        case .held where drug != row.drug: nil
        case .listed(let mg) where choice(row: row, drug: drug)?.doses.contains(mg) != true: nil
        default: dose
        }
    }

    /// The recorded dose still held while Taking: Save closes and writes nothing (US-79 AC35).
    nonisolated static func unchanged(status: MyData.MedicineStatus, dose: Dose?) -> Bool {
        if case .held = dose { status == .taking } else { false }
    }

    private var unchanged: Bool { Self.unchanged(status: status, dose: dose) }

    private var answer: FormEdit? { Self.answer(row: row, status: status, choice: choice, dose: dose, typed: typed) }

    /// The edit Save sends, or nil when there is none: no medicine, no dose choice, an empty typed dose, or a held dose.
    nonisolated static func answer(row: MyData.MedicineRow, status: MyData.MedicineStatus, choice: MyData.MedicineChoice?,
                                   dose: Dose?, typed: String) -> FormEdit? {
        switch status {
        case .notTaking, .notTolerated:
            return .medicine(key: row.key, status: status.rawValue, drug: nil, dose: nil)
        case .taking:
            guard let choice else { return nil }
            let needsDose = Self.needsDose(row: row, choice: choice)
            let mg: Double?
            switch dose {
            case .listed(let value): mg = value
            case .typed: guard let value = TypedNumber.read(typed), value > 0 else { return nil }; mg = value
            case .notSure: mg = nil
            case .held: return nil
            case nil: if needsDose { return nil } else { mg = nil }
            }
            return .medicine(key: row.key, status: status.rawValue, drug: choice.value, dose: mg)
        }
    }

    private func submit() {
        if unchanged { return dismiss() }
        guard let answer else { return }
        SheetSave.submit($state, dismiss: { dismiss() }) { await save(answer) }
    }
}

/// One-tap dose chips: the repo's strengths for the medicine, then "Other" (where a typed dose can be saved) and "Not sure".
private struct DoseChips: View {
    let doses: [Double]
    let typedDose: Bool
    @Binding var dose: MedicineSheet.Dose?

    var body: some View {
        FlowChips(spacing: 8) {
            ForEach(doses, id: \.self) { mg in chip("\(SupplementSheet.doseText(mg)) mg", .listed(mg)) }
            if typedDose { chip("Other", .typed) }
            chip("Not sure", .notSure)
        }
        .padding(.vertical, 4)
    }

    private func chip(_ title: String, _ value: MedicineSheet.Dose) -> some View {
        let on = dose == value
        return Button { dose = value } label: {
            Text(title)
                .font(.body.weight(on ? .semibold : .regular))
                .frame(minWidth: 44, minHeight: 36)
                .padding(.horizontal, 12)
                .background(on ? Color.accentColor.opacity(0.18) : Color(.tertiarySystemFill), in: Capsule())
                .foregroundStyle(on ? Color.accentColor : .primary)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// Chips that wrap onto the next line when a row is full.
private struct FlowChips: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width { x = 0; y += line + spacing; line = 0 }
            x += size.width + spacing
            line = max(line, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: proposal.width ?? widest, height: y + line)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, line: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX { x = bounds.minX; y += line + spacing; line = 0 }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            line = max(line, size.height)
        }
    }
}
