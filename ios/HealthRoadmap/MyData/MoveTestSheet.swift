import SwiftUI

struct MoveTestSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    enum Finished: Equatable {
        case moved(day: String, words: String)
        // The test changed underneath. Nothing moved.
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

    init(model: MoveTestModel, title: String, finished: @escaping (Finished) -> Void) {
        (self.title, self.finished) = (title, finished)
        _model = State(initialValue: model)
        _day = State(initialValue: DayText.noon(model.key?.ask.to ?? model.source) ?? .now)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    DatePicker(title, selection: Binding(get: { day }, set: { day = $0; model.pick(DayText.iso($0)) }),
                               in: ...Date.now, displayedComponents: .date)
                        .datePickerStyle(.compact)
                        .labelsHidden()
                        .disabled(!model.canPick)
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
                // Custom principal item so iOS does not truncate the title on small phones.
                ToolbarItem(placement: .principal) {
                    Text(title).font(.headline).multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.8)
                        .accessibilityAddTraits(.isHeader)
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button(phoneWords.common.cancel) { if model.cancel() { dismiss() } }.disabled(model.saving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Move") { move() }.disabled(!model.canMove)
                }
            }
        }
        .announces(model.failure)
        .interactiveDismissDisabled(model.saving)
        .pinsRecord()
        .task(id: model.key) { await model.refresh() }
        .onChange(of: model.flow) { if case .closed = model.flow { dismiss() } }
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

    private func move() {
        guard let (task, words) = model.press() else { return }
        Task {
            switch await task.value {
            case .ok: finished(.moved(day: words.day, words: words.success))
            case .changed(let message): finished(.changed(message))
            case .failed: break
            }
        }
    }

    nonisolated static func focusAfterMove(to day: String, in history: MetricHistory?) -> String? {
        history?.rows.first { $0.isActive && $0.day == day }?.id
    }
}

@MainActor
@Observable
final class MoveTestModel {
    struct Key: Equatable {
        let opened: Int
        let ask: RecordStore.MoveAsk
    }

    let store: RecordStore
    /// Source test date (YYYY-MM-DD).
    let source: String
    // The screen the sheet opened on. Never move into a record that replaced it after a switch or erase.
    let seen: RecordStore.Screen
    private(set) var flow = MoveTestFlow.unasked
    private var read: (key: Key, answer: MoveTestAnswer)?
    // Moving rows and clashes, by id and words, at the last answer or Move.
    private var answeredAgainst: [String]?

    init(store: RecordStore, source: String, seen: RecordStore.Screen) {
        (self.store, self.source, self.seen) = (store, source, seen)
    }

    var key: Key? {
        switch flow {
        case .open(let opened, let from, let to, _, _), .saving(let opened, let from, let to, _):
            Key(opened: opened, ask: .init(from: from, to: to, revision: store.revision, shown: store.screen))
        case .unasked, .closed: nil
        }
    }

    var shown: MoveTestAnswer? { read.flatMap { $0.key == key ? $0.answer : nil } }

    var answers: [String: MoveTestFlow.Keep] {
        switch flow {
        case .open(_, _, _, let answers, _), .saving(_, _, _, let answers): answers
        case .unasked, .closed: [:]
        }
    }

    var saving: Bool { if case .saving = flow { true } else { false } }

    var failure: String? {
        guard case .open(_, _, _, _, let failure?) = flow else { return nil }
        if case .invalid(_, let message) = failure { return message }
        return MoveTestFlow.couldNotSave
    }

    var screenMoved: Bool { !store.shows(seen) }

    var canMove: Bool {
        guard !screenMoved, case .open(_, _, _, let answers, _) = flow, case .preview(_, _, _, _, _, let clashes, _)? = shown else { return false }
        return clashes.allSatisfy { answers[$0.heldId] != nil }
    }

    /// Picking a day mid-save would reopen the panel under the write.
    var canPick: Bool { !saving }

    func pick(_ day: String) { send(.pick(from: source, to: day)) }
    func answer(_ heldId: String, _ keep: MoveTestFlow.Keep) {
        send(.answer(heldId: heldId, keep: keep))
        answeredAgainst = shown.map(Self.asked)
    }

    @discardableResult
    func cancel() -> Bool {
        send(.close)
        return !saving
    }

    func refresh() async {
        guard let key else { return }
        guard let answer = await store.movePreview(key.ask), key == self.key else { return }
        read = (key, answer)
        reconcile()
    }

    // After a refresh or failed write, discard choices made against different values.
    private func reconcile() {
        guard case .open(_, let from, let to, let answers, _) = flow, !answers.isEmpty, let current = shown,
              Self.asked(current) != answeredAgainst else { return }
        send(.close)
        send(.pick(from: from, to: to))
        answeredAgainst = nil
        if let key { read = (key, current) }
    }

    private static func asked(_ answer: MoveTestAnswer) -> [String] {
        guard case .preview(_, _, _, let rows, _, let clashes, _) = answer else { return [] }
        return rows.map { "\($0.id) \($0.text)" } + clashes.map { "\($0.heldId) \($0.held) \($0.moving)" }
    }

    // Claim the tap before starting the write so a second tap cannot move the test again.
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
