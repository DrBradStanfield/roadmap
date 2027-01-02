import SwiftUI

struct MedicationsSection: View {
    @Environment(\.colorScheme) private var scheme
    let rows: [MyData.MedicineRow]
    let show: (MyData.MedicineRow) -> Void

    var body: some View {
        BandCard(rows) { row in
            VStack(alignment: .leading, spacing: 0) {
                if row.id == rows.first?.id { CardLabel(text: "Medications", symbol: "pills.fill", tint: scheme == .dark ? Color(red: 0.3, green: 0.85, blue: 0.85) : Color(red: 0, green: 128/255, blue: 128/255)) }
                Button { show(row) } label: { MedicineRowView(row: row).padding(.horizontal, 16).padding(.vertical, 14) }
                    .buttonStyle(.plain)
            }
        }
    }
}

struct MedicineRowView: View {
    @Environment(\.phoneWords) private var phoneWords
    let row: MyData.MedicineRow
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: 12) {
            LabelValue.layout(typeSize).callAsFunction {
                Text(row.label)
                Spacer(minLength: 0)
                Text(row.summary ?? phoneWords.common.add)
                    .foregroundStyle(row.summary == nil ? Color.accentColor : .secondary)
                    .multilineTextAlignment(typeSize.isAccessibilitySize ? .leading : .trailing)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(row.summary == nil ? "Records this medicine" : "Changes this medicine")
    }
}

struct MedicineSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let row: MyData.MedicineRow
    let engine: HealthEngine
    let save: (FormEdit) async -> RecordStore.ApplyResult

    enum Dose: Hashable {
        case listed(Double)
        // Recorded dose in its own unit when the sheet cannot list it in mg or accept a typed dose.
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
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)

    var body: some View {
        sheet.pinsRecord()
    }

    private var choice: MyData.MedicineChoice? { Self.choice(row: row, drug: drug) }

    nonisolated static func choice(row: MyData.MedicineRow, drug: String?) -> MyData.MedicineChoice? {
        row.choices.count == 1 ? row.choices.first : row.choices.first { $0.value == drug }
    }

    nonisolated static func needsDose(row: MyData.MedicineRow, choice: MyData.MedicineChoice?) -> Bool {
        choice.map { !$0.doses.isEmpty || row.typedDose } == true
    }

    private var layout: Layout { Self.layout(status: status, row: row, choice: choice, dose: dose) }

    enum WordsPlace: Equatable { case status, medicine, dose }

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
                    Picker(phoneWords.medicine.status, selection: $status) {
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
                        Picker(phoneWords.medicine.medicine, selection: $drug) {
                            ForEach(row.choices) { Text($0.label).tag(Optional($0.value)) }
                        }
                        .pickerStyle(.inline)
                        .labelsHidden()
                    } header: {
                        Text(phoneWords.medicine.medicine)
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
                                TextField(phoneWords.medicine.dose, text: $typed)
                                    .keyboardType(.decimalPad)
                                    .focused($typing)
                                    .monospacedDigit()
                                    .analyticsMasked() // Health value: masked from Clarity.
                                Text("mg").foregroundStyle(.secondary)
                            }
                        }
                    } header: {
                        Text(phoneWords.medicine.dose)
                    } footer: {
                        words(at: .dose)
                    }
                }
            }
            .firmTopEdge()
            .navigationTitle(row.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(phoneWords.common.cancel) { dismiss() }.disabled(state.busy) }
                ToolbarItem(placement: .confirmationAction) { Button(phoneWords.common.save, action: submit).disabled(state.busy || answer == nil && !unchanged) }
            }
            .onAppear(perform: start)
            .onChange(of: status) { SheetSave.send(&state, .wordsStale) }
            .onChange(of: drug) {
                SheetSave.send(&state, .wordsStale)
                let kept = Self.dose(dose, afterPicking: drug, row: row)
                if kept != dose { dose = kept }
            }
            .onChange(of: dose) { SheetSave.send(&state, .wordsStale); typing = dose == .typed }
            .onChange(of: typed) { SheetSave.send(&state, .wordsStale) }
        }
        .announces(state.message)
        .interactiveDismissDisabled(state.busy)
    }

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

    nonisolated static func start(_ row: MyData.MedicineRow) -> Answers {
        let drug = row.drug ?? (row.choices.count == 1 ? row.choices.first?.value : nil)
        var opened = Answers(status: row.status ?? .taking, drug: drug)
        guard row.status == .taking else { return opened }
        // The saved dose does not read as mg, so any pick is a change (health-core sheetStart).
        if row.typedDose, !["", "mg"].contains(row.doseUnit ?? "mg") { return opened }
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

    // Opening the sheet also picks the recorded medicine. Its held dose must stay.
    nonisolated static func dose(_ dose: Dose?, afterPicking drug: String?, row: MyData.MedicineRow) -> Dose? {
        switch dose {
        case .held where drug != row.drug: nil
        case .listed(let mg) where choice(row: row, drug: drug)?.doses.contains(mg) != true: nil
        default: dose
        }
    }

    // While Taking, Save closes without writing a held dose.
    nonisolated static func unchanged(status: MyData.MedicineStatus, dose: Dose?) -> Bool {
        if case .held = dose { status == .taking } else { false }
    }

    private var unchanged: Bool { Self.unchanged(status: status, dose: dose) }

    private var answer: FormEdit? { Self.answer(row: row, status: status, choice: choice, dose: dose, typed: typed) }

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
        let held = Answers(status: status, drug: drug, dose: dose, typed: typed)
        SheetSave.submit($state, dismiss: { dismiss() }) {
            do {
                guard let edit = try await engine.medicineSave(row: row, held: held) else { return .saved() }
                return await save(edit)
            } catch {
                return RecordStore.ApplyResult(refusal: error)
            }
        }
    }
}

extension HealthEngine {
    /// `row` is the row the sheet opened with. Nil closes the sheet and writes nothing.
    func medicineSave(row: MyData.MedicineRow, held: MedicineSheet.Answers) throws -> FormEdit? {
        let ask = MedicineAsk(row: row, held: .init(status: held.status, drug: held.drug, dose: held.dose.map { .init($0, typed: held.typed) }))
        guard let json = try doorMedicineSheetSaveJson(ask: String(decoding: try JSONEncoder().encode(ask), as: UTF8.self)) else {
            throw EngineError.callFailed("no medicineSheetSaveJson")
        }
        let next = try Self.readMedicineSheetSaveJson(json)
        switch (next.kind, next.answer) {
        case ("close", _): return nil
        case ("write", let answer?): return .medicine(key: answer.key, status: answer.status, drug: answer.drug, dose: answer.dose)
        // Save is off without an answer, so wait means the engine reads the sheet otherwise.
        default: throw EngineError.callFailed("medicineSheetSaveJson \(next.kind)")
        }
    }

    private struct MedicineAsk: Encodable {
        struct Held: Encodable { let status: MyData.MedicineStatus, drug: String?, dose: Dose? }
        struct Dose: Encodable {
            let kind: String
            var mg: Double?
            var text: String?

            init(_ dose: MedicineSheet.Dose, typed: String) {
                switch dose {
                case .listed(let value): (kind, mg) = ("listed", value)
                case .held(let value): (kind, mg) = ("held", value)
                case .typed: (kind, text) = ("typed", typed)
                case .notSure: kind = "notSure"
                }
            }
        }
        let row: MyData.MedicineRow, held: Held
    }
}

private struct DoseChips: View {
    @Environment(\.phoneWords) private var phoneWords
    let doses: [Double]
    let typedDose: Bool
    @Binding var dose: MedicineSheet.Dose?

    var body: some View {
        FlowChips(spacing: 8) {
            ForEach(doses, id: \.self) { mg in chip("\(SupplementSheet.doseText(mg)) mg", .listed(mg)) }
            if typedDose { chip(phoneWords.medicine.other, .typed) }
            chip(phoneWords.common.notSure, .notSure)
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
