import SwiftUI

/// "Change this test's date" (US-04 AC11): moves a saved blood test, every value drawn that day, to the
/// day it was really drawn, as the web's MoveTestPanel.tsx does. Changing the day only asks for a
/// preview; nothing is written until Move. Every word on it is the engine's (`moveTestJson`) or the web's
/// own: the preview's question, its rows as plain text with no grade, target or colour, the report
/// notice, each clash's heading and its two choices with none chosen, Move and Cancel.
struct MoveTestSheet: View {
    /// How a move that closed the sheet ended, for the page beneath.
    enum Finished: Equatable {
        /// Moved: the day it moved to and the words that say so ("Moved to 21 Feb '24.").
        case moved(day: String, words: String)
        /// The test changed underneath: nothing moved, in the web's words.
        case changed(String)
    }

    let title: String
    let finished: (Finished) -> Void
    @State private var model: MoveTestModel
    @State private var day: Date
    @Environment(\.dismiss) private var dismiss

    init(store: RecordStore, day source: String, title: String, seen: RecordStore.Screen, finished: @escaping (Finished) -> Void) {
        self.init(model: MoveTestModel(store: store, source: source, seen: seen), title: title, finished: finished)
    }

    /// The date starts on the day picked, else the test's own day.
    init(model: MoveTestModel, title: String, finished: @escaping (Finished) -> Void) {
        (self.title, self.finished) = (title, finished)
        _model = State(initialValue: model)
        _day = State(initialValue: DayText.noon(model.key?.ask.to ?? model.source) ?? .now)
    }

    var body: some View {
        NavigationStack {
            Form {
                // One compact row, as the entry sheets' day (ValueEntrySheet): the preview and any clash stay on screen.
                Section {
                    DatePicker(title, selection: Binding(get: { day }, set: { day = $0; model.pick(DayText.iso($0)) }),
                               in: ...Date.now, displayedComponents: .date)
                        .datePickerStyle(.compact)
                        .labelsHidden()
                        .disabled(!model.canPick)  // a new day mid-save would reopen the panel under the write
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .environment(\.calendar, DayText.gregorian)
                }
                preview
                if let failure = model.failure {
                    Section { Text(failure).foregroundStyle(.red) }
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // The title in full on a small phone: the bar would cut it to "Change this test'…".
                ToolbarItem(placement: .principal) {
                    Text(title).font(.headline).multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.8)
                        .accessibilityAddTraits(.isHeader)
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { if model.cancel() { dismiss() } }.disabled(model.saving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Move") { move() }.disabled(!model.canMove)
                }
            }
        }
        .interactiveDismissDisabled(model.saving)
        .pinsRecord()
        // A new day, a record change or a units change asks again; an answer for an older ask is dropped.
        .task(id: model.key) { await model.refresh() }
        .onChange(of: model.flow) { if case .closed = model.flow { dismiss() } }
        // Connected, disconnected or switched since the sheet opened: nothing can move into the record shown
        // now, so the sheet closes with the web's words for a changed test, as a `changed` landing does.
        .onChange(of: model.screenMoved && !model.saving, initial: true) { _, moved in
            guard moved else { return }
            finished(.changed(MoveTestFlow.changedWords))
            dismiss()
        }
    }

    @ViewBuilder private var preview: some View {
        switch model.shown {
        case .preview(_, _, let question, let rows, let report, let clashes, _):
            Section {
                Text(question)
                ForEach(rows, id: \.id) { Text($0.text) }
                if let report { Text(report).foregroundStyle(.secondary) }
            }
            ForEach(clashes, id: \.heldId) { clash in
                Section {
                    choice(clash, .held, clash.held)
                    choice(clash, .moving, clash.moving)
                } header: {
                    Text(clash.heading).textCase(nil)
                }
            }
        case .invalid(_, let message), .changed(let message):
            Section { Text(message) }
        default:
            EmptyView()
        }
    }

    /// One of a clash's two answers; neither is chosen until the person picks one.
    private func choice(_ clash: MoveTestClash, _ keep: MoveTestFlow.Keep, _ words: String) -> some View {
        let chosen = model.answers[clash.heldId] == keep
        return Button { model.answer(clash.heldId, keep) } label: {
            HStack(spacing: 12) {
                Image(systemName: chosen ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(chosen ? AnyShapeStyle(.tint) : AnyShapeStyle(Color(.secondaryLabel)))
                    .imageScale(.large)
                    .accessibilityHidden(true)
                Text(words).foregroundStyle(Color.primary)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .disabled(model.saving)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }

    /// Move claims the tap now (a second tap finds it saving); the page hears how it ended.
    private func move() {
        guard let (task, words) = model.press() else { return }
        Task {
            switch await task.value {
            case .ok: finished(.moved(day: words.day, words: words.success))
            case .changed(let message): finished(.changed(message))
            case .failed: break  // the sheet stays open with the failure, Move and Cancel back
            }
        }
    }

    /// The row VoiceOver lands on once the sheet closes on a move: the active result now on the new
    /// day, moved or kept, as `MetricDetailView.focusAfterCorrection` does for a correction.
    nonisolated static func focusAfterMove(to day: String, in history: MetricHistory?) -> String? {
        history?.rows.first { $0.isActive && $0.day == day }?.id
    }
}

/// The sheet's state: the flow, its one mode (MoveTestFlow), and the preview read for it, kept with the
/// ask it answers so a late answer for another day, record or units is never shown.
@MainActor
@Observable
final class MoveTestModel {
    /// What a preview was asked for: the panel and its day, on the record revision and screen it read.
    struct Key: Equatable {
        let opened: Int
        let ask: RecordStore.MoveAsk
    }

    let store: RecordStore
    /// The day the test is on now, YYYY-MM-DD.
    let source: String
    /// The screen the sheet opened on: a move is refused once an erase or a switch of record replaced it.
    let seen: RecordStore.Screen
    private(set) var flow = MoveTestFlow.unasked
    private var read: (key: Key, answer: MoveTestAnswer)?
    /// What the answers were given against: the preview on screen at the last answer or Move (`asked`).
    /// Data, not a mode: `reconcile` compares the preview shown now with it.
    private var answeredAgainst: [String]?

    init(store: RecordStore, source: String, seen: RecordStore.Screen) {
        (self.store, self.source, self.seen) = (store, source, seen)
    }

    /// The ask the panel open now needs answered, on the record and units shown now.
    var key: Key? {
        switch flow {
        case .open(let opened, let from, let to, _, _), .saving(let opened, let from, let to, _):
            Key(opened: opened, ask: .init(from: from, to: to, revision: store.revision, shown: store.screen))
        case .unasked, .closed: nil
        }
    }

    /// The preview for the ask open now; nil while it is read.
    var shown: MoveTestAnswer? { read.flatMap { $0.key == key ? $0.answer : nil } }

    var answers: [String: MoveTestFlow.Keep] {
        switch flow {
        case .open(_, _, _, let answers, _), .saving(_, _, _, let answers): answers
        case .unasked, .closed: [:]
        }
    }

    var saving: Bool { if case .saving = flow { true } else { false } }

    /// Why the last Move did not move: the engine's refusal in its words, else the web's save failure.
    var failure: String? {
        guard case .open(_, _, _, _, let failure?) = flow else { return nil }
        if case .invalid(_, let message) = failure { return message }
        return MoveTestFlow.couldNotSave
    }

    /// The store no longer shows the screen the sheet opened on (a connect, a disconnect, a switch or an erase).
    var screenMoved: Bool { !store.shows(seen) }

    /// Move waits for the screen the sheet opened on, the preview of the day shown and an answer to every clash it names.
    var canMove: Bool {
        guard !screenMoved, case .open(_, _, _, let answers, _) = flow, case .preview(_, _, _, _, _, let clashes, _)? = shown else { return false }
        return clashes.allSatisfy { answers[$0.heldId] != nil }
    }

    /// A day can be picked unless a write is running: a pick then would reopen the panel under it.
    var canPick: Bool { !saving }

    func pick(_ day: String) { send(.pick(from: source, to: day)) }
    func answer(_ heldId: String, _ keep: MoveTestFlow.Keep) {
        send(.answer(heldId: heldId, keep: keep))
        answeredAgainst = shown.map(Self.asked)
    }

    /// Cancel: true when the sheet closes now. A sheet with no day picked yet is `unasked`, which the
    /// shared transition leaves as it is, so the sheet closes whenever no write is running.
    @discardableResult
    func cancel() -> Bool {
        send(.close)
        return !saving
    }

    /// Reads the preview for the ask open now; it lands only if that is still the ask.
    func refresh() async {
        guard let key else { return }
        guard let answer = await store.movePreview(key.ask), key == self.key else { return }
        read = (key, answer)
        reconcile()
    }

    /// Answers given against other values than the preview shown now (a value corrected on another device,
    /// seen on a refresh or once a failed write reopens the panel) are cleared through the shared transition's
    /// own events: close, then the same day picked again (a fresh panel). The failure words go with them.
    private func reconcile() {
        guard case .open(_, let from, let to, let answers, _) = flow, !answers.isEmpty, let current = shown,
              Self.asked(current) != answeredAgainst else { return }
        send(.close)
        send(.pick(from: from, to: to))
        answeredAgainst = nil
        if let key { read = (key, current) }
    }

    /// What a person answers against: each moving row and each clash, by id and words.
    private static func asked(_ answer: MoveTestAnswer) -> [String] {
        guard case .preview(_, _, _, let rows, _, let clashes, _) = answer else { return [] }
        return rows.map { "\($0.id) \($0.text)" } + clashes.map { "\($0.heldId) \($0.held) \($0.moving)" }
    }

    /// Claims the move in this tap and starts the write: the rows the preview named and exactly the
    /// answers to its clashes. Nil when Move is not offered, a second tap included.
    func press() -> (Task<MoveTestFlow.Landing, Never>, (day: String, success: String))? {
        guard canMove, let key, case .preview(_, _, _, let rows, _, let clashes, let success)? = shown else { return nil }
        guard case .open(let opened, _, _, let answers, _) = flow, let pressed = shown else { return nil }
        answeredAgainst = Self.asked(pressed)
        send(.press)
        let keep = Dictionary(uniqueKeysWithValues: clashes.compactMap { clash in answers[clash.heldId].map { (clash.heldId, $0) } })
        let (store, seen) = (store, seen)
        let task = Task { @MainActor in
            let landing = await store.moveTest(key.ask, rows: rows.map(\.id), keep: keep, as: seen)
            self.send(.landed(opened: opened, landing))
            self.reconcile()
            return landing
        }
        return (task, (key.ask.to, success))
    }

    private func send(_ event: MoveTestFlow.Event) {
        flow = MoveTestFlow.transition(flow, event)
    }
}
