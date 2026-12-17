import SwiftUI

/// One form question from the engine (US-25 AC8), drawn natively: a choice is
/// a menu of the web's options, a month opens a month picker, a number and a
/// dated value open the entry sheet. The words are health-core's; this view
/// only lays them out and hands the answer back. The web twin is a field in
/// InputPanel.tsx's medication and screening sections.
struct FormFieldRow: View {
    let field: FormField
    /// The months a past or future date may name.
    let months: ScreeningMonths
    /// Saves an answer ('' clears it) and says whether it was saved.
    let answer: (String) async -> RecordStore.ApplyResult
    /// A dated value's current row (PSA), and how to open it.
    var measurement: MyData.Row?
    var openMeasurement: () -> Void = {}

    /// Asking in a sheet, a menu answer landing, or its refusal: one state, changed only through `send`.
    @State private var mode: FormFieldAsk = .idle

    var body: some View {
        Group {
            switch field {
            case .choice(_, let label, let options, let value):
                choice(label: label, options: options, value: value)
            case .month(_, let label, let value, _, _):
                Button { send(.ask(.month)) } label: {
                    labelled(label, hint: nil) {
                        Text(value.isEmpty ? "Add" : DayText.month(value))
                            .foregroundStyle(value.isEmpty ? Color.accentColor : .primary)
                    }
                }
                .tint(.primary)
            case .number(_, let label, let hint, let value):
                Button { send(.ask(.number)) } label: {
                    labelled(label, hint: hint) {
                        Text(value.isEmpty ? "Add" : value)
                            .monospacedDigit()
                            .foregroundStyle(value.isEmpty ? Color.accentColor : .primary)
                    }
                }
                .tint(.primary)
            case .unknown:
                EmptyView()
            case .measurement(_, let label):
                Button(action: openMeasurement) {
                    labelled(label, hint: nil) {
                        if let latest = measurement?.latest {
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(latest.value).font(.body.weight(.semibold)).monospacedDigit()
                                Text(DayText.short(latest.day)).font(.caption).foregroundStyle(.secondary)
                            }
                        } else {
                            Text("Add").foregroundStyle(Color.accentColor)
                        }
                    }
                }
                .tint(.primary)
            }
        }
        // An answer sheet saves, so its close also asks for a due backup offer (S65).
        .sheet(item: Binding(get: { mode.sheet }, set: { if $0 == nil { send(.closed) } }), closeAsksOffer: true) { asking in
            switch (asking, field) {
            case (.month, .month(_, let label, let value, let when, let min)):
                let future = when == "future"
                MonthPickerSheet(title: label, months: future ? months.future : months.past, min: min,
                                 future: future, current: value, save: answer)
                    .partSheetDetents([.medium])
            case (.number, .number(_, let label, _, let value)):
                ValueEntrySheet(title: label, unit: "", current: value.isEmpty ? nil : value, asksForDay: false) { number, _ in
                    // Sent as typed; the engine refuses what the question does not offer (a whole number in range).
                    await answer(SupplementSheet.doseText(number))
                }
                .partSheetDetents([.medium])
            default:
                EmptyView()
            }
        }
        .refusalAlert(Binding(get: { mode.refusal }, set: { if $0 == nil { send(.dismissed) } }))
    }

    private func send(_ event: FormFieldAsk.Event) {
        mode = FormFieldAsk.transition(mode, event)
    }

    /// A choice: the question and the recorded answer as a menu.
    /// "Not recorded" and "Other (recorded)" show only while they are the answer.
    private func choice(label: String, options: [FormOption], value: String) -> some View {
        let pickable = options.filter { $0.disabled != true }
        // A blank answer an option names ("Not given", US-07 AC1j) shows that name; "Select..." stays the empty prompt.
        let shown = options.first { $0.value == value && (!$0.value.isEmpty || $0.label != "Select...") }?.label ?? "Select..."
        return labelled(label, hint: nil) {
            Menu {
                Picker(label, selection: Binding(get: { value }, set: { picked in
                    guard picked != value, mode == .idle else { return }
                    send(.pick)
                    Task {
                        var refusal: String?
                        if case .refused(let why, _) = await answer(picked) { refusal = why }
                        send(.answered(refusal: refusal))
                    }
                })) {
                    ForEach(pickable, id: \.value) { Text($0.label).tag($0.value) }
                }
            } label: {
                HStack(spacing: 4) {
                    Text(shown).multilineTextAlignment(.trailing)
                    Image(systemName: "chevron.up.chevron.down").font(.caption)
                }
            }
            .disabled(mode == .answering)
            .accessibilityLabel(label)
            .accessibilityValue(shown)
        }
    }

    /// The question on the left, wrapped as long as it needs, the answer on the right, the hint below.
    private func labelled(_ label: String, hint: String?, @ViewBuilder trailing: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    Text(label)
                    Spacer(minLength: 12)
                    trailing()
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(label)
                    trailing()
                }
            }
            if let hint {
                Text(hint).font(.footnote).foregroundStyle(.secondary)
            }
        }
        .contentShape(Rectangle())
    }
}

/// Picks a month for a screening date from the months the engine allows, newest
/// first for a past date and soonest first for a booked one. Clearing is an answer too.
/// A stored date the wheel does not offer (a full day, or a month outside it) shows first and chosen,
/// as the web's select shows it, and Save without a new pick writes nothing (US-06 AC34).
struct MonthPickerSheet: View {
    let title: String
    /// YYYY-MM, oldest first.
    let months: [String]
    /// None before this month (YYYY-MM), when set.
    let min: String?
    /// A booked follow-up, not a past screening.
    let future: Bool
    let current: String
    let save: (String) async -> RecordStore.ApplyResult

    @Environment(\.dismiss) private var dismiss
    @State private var picked = ""
    /// The save (US-25 AC21e): its words show under the fields; Save, Cancel and swipe-down wait while busy.
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)

    var body: some View {
        sheet.pinsRecord()
    }

    private var sheet: some View {
        NavigationStack {
            Form {
                Picker(title, selection: $picked) {
                    ForEach(choices.offered, id: \.self) { Text(DayText.month($0)).tag($0) }
                }
                .pickerStyle(.wheel)
                .labelsHidden()
                if let message = state.message {
                    Text(message).foregroundStyle(.red)
                }
                if !current.isEmpty {
                    Button("Clear this date") { submit("") }.disabled(state.busy)
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(state.busy) }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { if let month = Self.write(picked: picked, stored: current) { submit(month) } else { dismiss() } }.disabled(picked.isEmpty || state.busy) }
            }
            .onAppear { picked = choices.selected }
        }
        .interactiveDismissDisabled(state.busy)
    }

    private var choices: (offered: [String], selected: String) {
        Self.choices(months: months, min: min, future: future, stored: current)
    }

    /// The wheel's months from `min` on, the latest first for a past date and the soonest for a future one, after the
    /// stored value when it is none of them, exactly as stored (health-core screeningMonthChoices, replayed by
    /// MonthPickerSheetTableTests); and the one it starts on: the stored value, else the first.
    static func choices(months: [String], min: String?, future: Bool, stored: String) -> (offered: [String], selected: String) {
        let window = months.filter { $0 >= (min ?? "") }
        let offered = (stored.isEmpty || window.contains(stored) ? [] : [stored]) + (future ? window : window.reversed())
        return (offered, stored.isEmpty ? offered.first ?? "" : stored)
    }

    /// What Save writes: nothing when the pick is the stored value, so a stored date is kept as it is, else the pick.
    static func write(picked: String, stored: String) -> String? {
        picked == stored ? nil : picked
    }

    private func submit(_ month: String) {
        SheetSave.submit($state, dismiss: { dismiss() }) { await save(month) }
    }
}
