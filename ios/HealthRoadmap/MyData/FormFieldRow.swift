import SwiftUI

struct FormFieldRow: View {
    @Environment(\.phoneWords) private var phoneWords
    let field: FormField
    let months: ScreeningMonths
    /// An empty string clears the answer.
    let answer: (String) async -> RecordStore.ApplyResult
    /// The test the question is about. Another one closes an open menu, so the person sees it first.
    var about: ScreeningSeen?
    var measurement: MyData.Row?
    var openMeasurement: () -> Void = {}

    @State private var mode: FormFieldAsk = .idle

    var body: some View {
        Group {
            switch field {
            case .choice(_, let label, let options, let value):
                choice(label: label, options: options, value: value)
            case .month(_, let label, let value, _, _):
                Button { send(.ask(.month)) } label: {
                    labelled(label, hint: nil) {
                        Text(value.isEmpty ? phoneWords.common.add : DayText.month(value))
                            .foregroundStyle(value.isEmpty ? Color.accentColor : .primary)
                    }
                }
                .tint(.primary)
            case .number(_, let label, let hint, let value):
                Button { send(.ask(.number)) } label: {
                    labelled(label, hint: hint) {
                        Text(value.isEmpty ? phoneWords.common.add : value)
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
                            Text(phoneWords.common.add).foregroundStyle(Color.accentColor)
                        }
                    }
                }
                .tint(.primary)
            }
        }
        // An answer sheet saves, so closing it also asks for a due backup offer.
        .sheet(item: Binding(get: { mode.sheet }, set: { if $0 == nil { send(.closed) } }), closeAsksOffer: true) { asking in
            switch (asking, field) {
            case (.month, .month(_, let label, let value, let when, let min)):
                let future = when == "future"
                MonthPickerSheet(title: label, months: future ? months.future : months.past, min: min,
                                 future: future, current: value, save: answer)
                    .partSheetDetents([.medium])
            case (.number, .number(_, let label, _, let value)):
                ValueEntrySheet(title: label, unit: "", current: value.isEmpty ? nil : value, asksForDay: false) { number, _ in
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

    private func choice(label: String, options: [FormOption], value: String) -> some View {
        let pickable = options.filter { $0.disabled != true }
        // A named blank answer such as "Not given" differs from the empty prompt "Select...".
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
            .id(about)
            .disabled(mode == .answering)
            .accessibilityLabel(label)
            .accessibilityValue(shown)
        }
    }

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

/// Keep a stored day or out-of-range month exactly as stored.
/// Save without a new pick writes nothing.
struct MonthPickerSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let title: String
    /// YYYY-MM, oldest first.
    let months: [String]
    /// None before this month (YYYY-MM), when set.
    let min: String?
    /// A booked follow-up.
    let future: Bool
    let current: String
    let save: (String) async -> RecordStore.ApplyResult

    @Environment(\.dismiss) private var dismiss
    @State private var picked = ""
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
                ToolbarItem(placement: .cancellationAction) { Button(phoneWords.common.cancel) { dismiss() }.disabled(state.busy) }
                ToolbarItem(placement: .confirmationAction) { Button(phoneWords.common.save) { if let month = Self.write(picked: picked, stored: current) { submit(month) } else { dismiss() } }.disabled(picked.isEmpty || state.busy) }
            }
            .onAppear { picked = choices.selected }
        }
        .announces(state.message)
        .interactiveDismissDisabled(state.busy)
    }

    private var choices: (offered: [String], selected: String) {
        Self.choices(months: months, min: min, future: future, stored: current)
    }

    static func choices(months: [String], min: String?, future: Bool, stored: String) -> (offered: [String], selected: String) {
        let window = months.filter { $0 >= (min ?? "") }
        let offered = (stored.isEmpty || window.contains(stored) ? [] : [stored]) + (future ? window : window.reversed())
        return (offered, stored.isEmpty ? offered.first ?? "" : stored)
    }

    static func write(picked: String, stored: String) -> String? {
        picked == stored ? nil : picked
    }

    private func submit(_ month: String) {
        SheetSave.submit($state, dismiss: { dismiss() }) { await save(month) }
    }
}
