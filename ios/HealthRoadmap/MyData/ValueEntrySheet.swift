import SwiftUI

struct ValueEntrySheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let title: String
    let unit: String
    let current: String?
    let asksForDay: Bool
    /// The day is YYYY-MM-DD.
    let save: (Double, String) async -> RecordStore.ApplyResult
    /// Replacing corrects the day's row. The old value stays marked entered-in-error.
    var replace: ((String, Double) async -> RecordStore.ApplyResult)?
    var units: [String] = []
    /// Writes the record's unit and returns refusal words, or nil on success.
    var chooseUnit: ((String) async -> String?)?
    var typedUnit: Binding<String>?
    /// Input range in `unit`. For "1,234", use the one reading inside it.
    /// With no range, ask which was meant.
    var range: MyData.InputRange?
    /// The engine's question for a number that fits the test's other unit.
    var otherUnit: ((String) async -> OtherUnitOffer?)?
    /// Changes the unit shown and keeps the digits. Writes nothing to the record.
    var changeUnit: ((String) async -> Void)?

    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var day = Date.now
    @State private var state: SheetSave.State<Held> = .editing(message: nil)
    @State private var answered: (ask: UnitAsk, offer: OtherUnitOffer?)?
    @FocusState private var focused: Bool

    var body: some View {
        sheet.pinsRecord()
    }

    private var sheet: some View {
        NavigationStack {
            Form {
                Section {
                    BigNumberField(placeholder: current ?? "0", text: $text, unit: unit, focus: $focused, field: true, label: title)
                        .onChange(of: text) { SheetSave.send(&state, .wordsStale) }
                    if let chooseUnit, !units.isEmpty {
                        // Disable the picker and Save while the unit changes so a value is never read mid-switch.
                        Picker(phoneWords.entry.unit, selection: Binding(get: { unit }, set: { choice in
                            switchUnit { await chooseUnit(choice) }
                        })) {
                            ForEach(units, id: \.self) { Text($0).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .disabled(state.busy)
                    }
                    if let typedUnit {
                        TextField(phoneWords.entry.printedUnit, text: typedUnit)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .analyticsMasked()
                            .onChange(of: typedUnit.wrappedValue) { SheetSave.send(&state, .wordsStale) }
                    }
                } footer: {
                    if let message {
                        Text(message).foregroundStyle(.red)
                    } else if let current {
                        Text(phoneWords.entry.now.filled(["value": current, "unit": unit]))
                    }
                }
                if let changeUnit, let unitAsk, let answered, answered.ask == unitAsk, let offer = answered.offer {
                    Section {
                        Text(offer.question)
                        Button(offer.action) {
                            switchUnit {
                                await changeUnit(offer.unit)
                                return nil
                            }
                        }
                        .disabled(state.busy)
                    }
                }
                if asksForDay {
                    DatePicker(phoneWords.entry.day, selection: $day, in: ...Date.now, displayedComponents: .date)
                        .onChange(of: day) { SheetSave.send(&state, .wordsStale) }
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(phoneWords.common.cancel) { dismiss() }.disabled(state.busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(phoneWords.common.save, action: submit).disabled(number == nil || outside || state.busy || typedUnit?.wrappedValue.trimmingCharacters(in: .whitespaces).isEmpty == true)
                }
            }
            .confirmationDialog("This day already has a value", isPresented: Binding(get: { state.held != nil }, set: { if !$0 { SheetSave.send(&state, .declined) } }), titleVisibility: .visible, presenting: state.held) { held in
                Button("Replace it") {
                    guard let replace else { return }
                    write(.confirmed(held)) { await replace(held.id, held.value) }
                }
            } message: { _ in
                Text("The old value stays in your record, kept as a mistake.")
            }
            .onAppear { focused = true }
            .task(id: unitAsk) {
                guard let ask = unitAsk, let otherUnit else { return }
                let offer = await otherUnit(ask.text)
                if !Task.isCancelled { answered = (ask, offer) }
            }
        }
        // Closing the sheet takes the focus, which would let out a range line held back while typing.
        // A save clears the words, so a refusal in the range line's own words is said too.
        .announces(focused && !state.busy ? message : state.message)
        .interactiveDismissDisabled(state.busy)
    }

    /// Read either decimal mark in full. On a German phone, "3.4" is 3.4, never 3.
    private var number: Double? { TypedNumber.read(text, range: range?.bounds) }

    private var message: String? { Self.footer(state.message, text: text, range: range, editing: focused) }

    static func footer(_ refusal: String?, text: String, range: MyData.InputRange?, editing: Bool) -> String? {
        if let words = refusal ?? TypedNumber.question(text, range: range?.bounds) { return words }
        guard let range, let number = TypedNumber.read(text, range: range.bounds), let words = range.refusal(number) else { return nil }
        return editing && TypedNumber.mayStillFit(text, min: range.min, max: range.max) ? nil : words
    }

    /// Save waits only while the range line says why.
    private var outside: Bool { number != nil && Self.footer(nil, text: text, range: range, editing: focused) != nil }

    /// The typed number and its unit, once the range line says it is outside the limits.
    struct UnitAsk: Equatable {
        let text: String
        let unit: String
    }

    private var unitAsk: UnitAsk? {
        guard otherUnit != nil, outside else { return nil }
        return UnitAsk(text: text, unit: unit)
    }

    private func switchUnit(_ change: @escaping () async -> String?) {
        guard SheetSave.send(&state, .unitChosen) else { return }
        Task { SheetSave.send(&state, .unitLanded(await change())) }
    }

    private func submit() {
        guard let number else { return }
        let when = DayText.iso(day)
        write(.tapped, asks: Self.asks(canReplace: replace != nil, number: number)) { await save(number, when) }
    }

    static let closes = true
    static func asks(canReplace: Bool, number: Double) -> SheetSave.Asks<Held> {
        canReplace ? .holding { Held(id: $0, value: number) } : .never
    }

    private func write(_ claim: SheetSave.Event<Held>, asks: SheetSave.Asks<Held> = .never, _ edit: @escaping () async -> RecordStore.ApplyResult) {
        guard SheetSave.send(&state, claim) else { return }
        Task {
            let result = await edit()
            SheetSave.send(&state, .landed(result, closes: Self.closes, asks: asks))
            if state == .done { dismiss() }
        }
    }

    /// The day's row a replace corrects, with the number typed.
    struct Held: SheetHeld {
        let id: String
        let value: Double
        var isEmpty: Bool { id.isEmpty }
    }
}

extension ValueEntrySheet {
    func reads(in range: MyData.InputRange?) -> ValueEntrySheet {
        var sheet = self
        sheet.range = range
        return sheet
    }

    /// `shows` must carry the changed row and screen forward, so Save reads the number in the unit shown.
    func asksOtherUnit(_ store: RecordStore, _ row: MyData.Row, seen: RecordStore.Screen, shows: @escaping (MyData.Row, RecordStore.Screen) -> Void) -> ValueEntrySheet {
        var sheet = self
        sheet.otherUnit = { await store.otherUnit(for: row, typed: $0) }
        sheet.changeUnit = { if let changed = await store.changeUnit(of: row, to: $0, on: seen) { shows(changed.row, changed.seen) } }
        return sheet
    }

    /// `shows` must carry the chosen unit forward so the value is read in the unit shown at Save.
    func lpaUnits(_ store: RecordStore, _ row: MyData.Row, shows: @escaping (String) -> Void) -> ValueEntrySheet {
        guard store.lpaUnit(for: row) != nil else { return self }
        var sheet = self
        sheet.units = RecordStore.lpaUnits
        sheet.chooseUnit = { unit in
            let refusal = await store.chooseLpaUnit(unit).value
            if refusal == nil { shows(unit) }
            return refusal
        }
        return sheet
    }
}
