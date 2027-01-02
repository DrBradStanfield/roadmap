import SwiftUI

/// The engine saves both halves or neither. A replace must name the rows the user saw.
/// A replace naming rows that moved since is refused.
struct BloodPressureSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let store: RecordStore
    var correcting: MetricHistory.Row?
    /// The screen the sheet was opened on (the tap).
    let seen: RecordStore.Screen
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult

    enum Field { case systolic, diastolic }

    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var systolic = ""
    @State private var diastolic = ""
    @State private var day = Date.now
    /// Asking holds the day's active row IDs for the replace prompt.
    @State private var state: SheetSave.State<[String]> = .editing(message: nil)
    @State private var advance: SystolicAdvance = .idle
    @FocusState private var focus: Field?

    /// The day is fixed while correcting so a typed number never sits beside another day's.
    init(store: RecordStore, correcting: MetricHistory.Row? = nil, seen: RecordStore.Screen, saved: @escaping (RecordStore.ApplyResult) -> RecordStore.ApplyResult) {
        self.store = store
        self.correcting = correcting
        self.seen = seen
        self.saved = saved
        let start = Self.start(correcting)
        _systolic = State(initialValue: start.systolic)
        _diastolic = State(initialValue: start.diastolic)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    let stacked = typeSize.isAccessibilitySize
                    let layout = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12)) : AnyLayout(HStackLayout(alignment: .lastTextBaseline, spacing: 12))
                    layout {
                        half("Systolic", text: $systolic, hint: correcting?.systolic, field: .systolic)
                        if !stacked { Text("/").font(.system(.largeTitle, design: .rounded)).foregroundStyle(.secondary) }
                        half("Diastolic", text: $diastolic, hint: correcting?.diastolic, field: .diastolic)
                        Text("mmHg").font(.title3).foregroundStyle(.secondary)
                    }
                } footer: {
                    if let message {
                        Text(message).foregroundStyle(.red)
                    } else if let correcting {
                        Text(phoneWords.entry.now.filled(["value": correcting.value, "unit": "mmHg"]))
                    }
                }
                if correcting == nil {
                    DatePicker(phoneWords.entry.day, selection: $day, in: ...Date.now, displayedComponents: .date)
                        .onChange(of: day) { SheetSave.send(&state, .wordsStale) }
                }
            }
            .navigationTitle(correcting.map { phoneWords.entry.correct.filled(["day": DayText.short($0.day)]) } ?? "Blood pressure")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(phoneWords.common.cancel) { dismiss() }.disabled(state.busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(phoneWords.common.save) { save(.tapped, replace: correcting != nil, seen: correcting?.pairIds ?? []) }.disabled(pair == nil || state.busy)
                }
            }
            .confirmationDialog("This day already has a blood pressure", isPresented: Binding(get: { state.held != nil }, set: { if !$0 { SheetSave.send(&state, .declined) } }), titleVisibility: .visible, presenting: state.held) { held in
                Button("Replace it") { save(.confirmed(held), replace: true, seen: held) }
            } message: { _ in
                Text("The old value stays in your record, kept as a mistake.")
            }
            .onAppear { focus = .systolic }
            .onChange(of: systolic) { step(.typed(systolic: systolic, diastolic: diastolic)) }
            .task(id: advance) { await run(advance) }
        }
        // As in ValueEntrySheet: closing takes the focus. Save waits for numbers in range.
        .announces(focus == nil ? state.message : message)
        .interactiveDismissDisabled(state.busy)
        .pinsRecord()
    }

    private func half(_ label: String, text: Binding<String>, hint: String?, field: Field) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            TextField(hint ?? "0", text: text)
                .analyticsMasked()
                .keyboardType(.numberPad)
                .typedNumber(text, .pressure, editing: focus == field)
                .font(.system(.largeTitle, design: .rounded).weight(.semibold))
                .monospacedDigit()
                .focused($focus, equals: field)
                .onChange(of: text.wrappedValue) { SheetSave.send(&state, .wordsStale) }
                .accessibilityLabel(label)
        }
    }

    private var boxes: Boxes { Self.boxes(store, systolic: systolic, diastolic: diastolic, opened: correcting, editing: focus) }
    private var message: String? { state.message ?? boxes.line }
    private var pair: (systolic: Double, diastolic: Double)? { boxes.pair }

    /// Each box's input range in mmHg. An older engine may return nil.
    struct Ranges {
        var systolic: MyData.InputRange?
        var diastolic: MyData.InputRange?
    }

    /// A nil pair means Save waits. The line appears under the boxes.
    struct Boxes {
        let pair: (systolic: Double, diastolic: Double)?
        let line: String?
    }

    static func boxes(_ store: RecordStore, systolic: String, diastolic: String, opened: MetricHistory.Row?, editing: Field?) -> Boxes {
        let ranges = Ranges(systolic: store.inputRange(for: "systolic_bp", in: "si"), diastolic: store.inputRange(for: "diastolic_bp", in: "si"))
        return Boxes(pair: pair(systolic: systolic, diastolic: diastolic, opened: opened, ranges: ranges),
                     line: boxError(systolic: systolic, diastolic: diastolic, opened: opened, ranges: ranges, editing: editing))
    }

    static func start(_ correcting: MetricHistory.Row?) -> (systolic: String, diastolic: String) {
        (correcting?.systolic ?? "", correcting?.diastolic ?? "")
    }

    /// Keep the stored value when the typed number matches the display in any spelling.
    /// 128.4 shown as "128" must never be rewritten as 128.
    static func pair(systolic: String, diastolic: String, opened: MetricHistory.Row? = nil, ranges: Ranges = Ranges()) -> (systolic: Double, diastolic: Double)? {
        guard let s = TypedNumber.read(systolic), let d = TypedNumber.read(diastolic),
              ranges.systolic?.refusal(s) == nil, ranges.diastolic?.refusal(d) == nil, !inverted(s, d, opened: opened) else { return nil }
        return sent(s, d, opened: opened)
    }

    private static func sent(_ s: Double, _ d: Double, opened: MetricHistory.Row?) -> (systolic: Double, diastolic: Double) {
        func kept(_ typed: Double, shown: String?, stored: Double?) -> Double {
            guard let stored, let shown, TypedNumber.read(shown) == typed else { return typed }
            return stored
        }
        return (kept(s, shown: opened?.systolic, stored: opened?.systolicValue), kept(d, shown: opened?.diastolic, stored: opened?.diastolicValue))
    }

    private static func inverted(_ s: Double, _ d: Double, opened: MetricHistory.Row?) -> Bool {
        let sent = sent(s, d, opened: opened)
        return s <= d || sent.systolic <= sent.diastolic
    }

    static func boxError(systolic: String, diastolic: String, opened: MetricHistory.Row? = nil, ranges: Ranges, editing: Field?) -> String? {
        let s = TypedNumber.read(systolic), d = TypedNumber.read(diastolic)
        let waits = { (field: Field) in
            editing == field && (field == .systolic
                ? stillSaves(systolic, range: ranges.systolic, other: d, top: true)
                : stillSaves(diastolic, range: ranges.diastolic, other: s, top: false))
        }
        if let words = (waits(.systolic) ? nil : ValueEntrySheet.footer(nil, text: systolic, range: ranges.systolic, editing: false))
            ?? (waits(.diastolic) ? nil : ValueEntrySheet.footer(nil, text: diastolic, range: ranges.diastolic, editing: false)) { return words }
        guard let s, let d, inverted(s, d, opened: opened), !waits(.systolic), !waits(.diastolic) else { return nil }
        return pressureOrder
    }

    static func stillSaves(_ text: String, range: MyData.InputRange?, other: Double?, top: Bool) -> Bool {
        guard let n = TypedNumber.read(text), n > 0 else { return false }
        let (min, max) = range.map { ($0.min, $0.max) } ?? (0, 999)
        var low = n * 10, span = 10.0
        var left = TypedNumber.pressure.whole - TypedNumber.asciiDigits(text).filter { $0.isASCII && $0.isNumber }.count
        while left > 0, low <= max {
            let from = Swift.max(low, min), to = Swift.min(low + span - 1, max)
            if from <= to, other.map({ top ? to > $0 : from < $0 }) ?? true { return true }
            low *= 10
            span *= 10
            left -= 1
        }
        return false
    }

    static let pressureOrder = "The top number (systolic) must be higher than the bottom number (diastolic)."

    private func step(_ event: SystolicAdvance.Event) {
        let next = SystolicAdvance.transition(advance, event)
        advance = next.state
        if next.moves { focus = .diastolic }
    }

    /// A cancelled sleep returns at once. The check keeps a retyped "65"
    /// from ending its new pause early.
    private func run(_ state: SystolicAdvance) async {
        switch state {
        case .idle: return
        case .asking(let s, let d):
            let word = try? await store.engine.bpSysAdvance(systolic: s, diastolic: d)
            if !Task.isCancelled { step(.judged(systolic: s, diastolic: d, word: word)) }
        case .pausing(let s):
            try? await Task.sleep(for: SystolicAdvance.pause)
            if !Task.isCancelled { step(.pauseEnded(systolic: s, focused: focus == .systolic)) }
        }
    }

    static let closes = true
    static func asks(replace: Bool) -> SheetSave.Asks<[String]> { replace ? .never : .findRows }

    private func save(_ claim: SheetSave.Event<[String]>, replace: Bool, seen: [String]) {
        guard let pair, SheetSave.send(&state, claim) else { return }
        let when = correcting?.day ?? DayText.iso(day)
        let edit = RecordEdit.bloodPressure(systolic: pair.systolic, diastolic: pair.diastolic, day: when, replace: replace, seenIds: seen)
        Task {
            let result = saved(await store.apply(edit, as: self.seen))
            SheetSave.send(&state, .landed(result, closes: Self.closes, asks: Self.asks(replace: replace)))
            switch state {
            case .findingRows:
                let rows = await store.chart(for: MyData.bloodPressure)?.history.rows.first { $0.isActive && $0.day == when }?.pairIds
                SheetSave.send(&state, .rowsFound(rows))
            case .done: dismiss()
            default: break
            }
        }
    }
}
