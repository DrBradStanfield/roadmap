import SwiftUI

/// Recording a new screening test: the method, the month, then the result, each with the engine's own
/// question and options (`ScreeningRecord`, the engine's `screeningResults`), held in this sheet and written
/// once on Save through `ScreeningTests.record` (US-77 AC10): a cancel leaves the record as it was. One step
/// shows at a time, the answers above it kept in view and open to change. An edit offers the methods a test can
/// name; "Remove this test" is how a test is taken back.
struct RecordScreeningTestView: View {
    let store: RecordStore
    let screeningId: String
    let tests: ScreeningTests
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    /// The latest test, when this edits it: the steps open filled in, and Save corrects that test.
    var editing: ScreeningTest?

    @Environment(\.dismiss) private var dismiss
    @State private var entry: TestEntry?
    /// "Remove this test" asked: its confirmation, shown or not. The removal itself is a step of `entry`.
    @State private var confirmingRemove = false

    /// The screening as the engine's form shows it now: a step may open its next question.
    private var screening: ScreeningRecord? { ScreeningRecord.find(screeningId, in: store.myData) }
    private var months: [String] { (store.myData?.months.past ?? []).reversed() }

    var body: some View {
        Form {
            if let screening, let entry {
                steps(screening, entry)
            }
            // A quiet removal inside Edit, behind the standard confirmation (draft wording for Brad).
            if let editing, let retract = tests.retract, let screening {
                Section {
                    Button("Remove this test", role: .destructive) { confirmingRemove = true }
                        .disabled(entry?.busy == true)
                }
                .confirmationDialog("Remove this test?", isPresented: $confirmingRemove, titleVisibility: .visible) {
                    Button("Remove", role: .destructive) { remove { await retract(screening, editing) } }
                }
            }
        }
        .navigationTitle(editing == nil ? ScreeningText.recordNew : ScreeningText.editTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { save() }.disabled(entry?.canSave != true)
            }
        }
        .interactiveDismissDisabled(entry?.busy == true)
        .navigationBarBackButtonHidden(entry?.busy == true)
        .onAppear {
            guard entry == nil, let screening else { return }
            entry = editing.map(TestEntry.editing) ?? TestEntry.start(methods: screening.methods.map(\.value), month: months.first ?? "")
        }
        .onChange(of: entry?.step) { _, step in if step == .done { dismiss() } }
    }

    /// The results a test can have: the engine's list for this screening, else the form's question once it asks.
    private func results(_ screening: ScreeningRecord) -> [FormOption]? {
        store.myData?.screeningResults?.value?[screening.id] ?? screening.results
    }

    @ViewBuilder
    private func steps(_ screening: ScreeningRecord, _ entry: TestEntry) -> some View {
        if screening.methods.count > 1 {
            Section(ScreeningRecord.question(screening.methodField)) {
                options(screening.methods, picked: entry.draft.method) { send(.method($0)) }
                    .disabled(entry.busy)
            }
        }
        if entry.shown != .method {
            Section(screening.dateField.map(ScreeningRecord.question) ?? ScreeningText.when) {
                Picker(ScreeningText.when, selection: Binding(get: { entry.draft.month }, set: { send(.month($0)) })) {
                    ForEach(months, id: \.self) { Text(DayText.month($0)).tag($0) }
                }
                .pickerStyle(.wheel)
                .labelsHidden()
                .disabled(entry.busy)
                if entry.shown == .month {
                    Button { send(.monthDone) } label: { Text(ScreeningText.next).frame(maxWidth: .infinity) }
                        .disabled(entry.busy)
                        .buttonStyle(.borderedProminent)
                        .controlSize(.large)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                }
            }
        }
        if entry.shown == .result, let results = results(screening) {
            Section(screening.resultQuestion(store.myData?.screeningResultQuestions?.value)) {
                options(results, picked: entry.draft.result) { send(.result($0)) }
                    .disabled(entry.busy)
            }
        }
        if let message = entry.message {
            Section { Text(message).foregroundStyle(.red) }
        }
    }

    /// The options as a list, a tick on the one picked; each a full-width row.
    private func options(_ options: [FormOption], picked: String, pick: @escaping (String) -> Void) -> some View {
        ForEach(options, id: \.value) { option in
            Button { pick(option.value) } label: {
                HStack {
                    Text(option.label).foregroundStyle(Color.primary)
                    Spacer()
                    if option.value == picked { Image(systemName: "checkmark").foregroundStyle(Color.accentColor).fontWeight(.semibold) }
                }
                .frame(minHeight: 32)
                .contentShape(Rectangle())
            }
            .accessibilityAddTraits(option.value == picked ? .isSelected : [])
        }
    }

    private func send(_ event: TestEntry.Event) {
        guard let entry else { return }
        self.entry = TestEntry.transition(entry, event)
    }

    private func save() {
        guard let screening, let before = entry else { return }
        send(.save)
        guard entry?.step == .saving, before.step == .result else { return }
        let test = before.test
        Task {
            if let editing {
                send(.landed(await tests.correct(screening, editing, test)))
            } else {
                send(.landed(await tests.record(screening, test)))
            }
        }
    }

    /// Remove runs only from a step that is not busy, one action at a time; a saved removal ends the flow.
    private func remove(_ retract: @escaping () async -> RecordStore.ApplyResult) {
        guard entry?.busy == false else { return }
        send(.remove)
        guard case .removing? = entry?.step else { return }
        Task { send(.removed(await retract())) }
    }
}

/// The new test's answers so far.
struct TestDraft: Equatable {
    var method: String
    var month: String
    var result: String
}

/// The new test's one named state: the step it is at, the answers it carries, and the engine's words after a
/// refusal. Changed only by `transition`.
struct TestEntry: Equatable {
    /// `removing` carries the step Remove was pressed from: a refusal returns there.
    indirect enum Step: Equatable { case method, month, result, saving, removing(from: Step), done }
    enum Event: Equatable {
        case method(String), month(String), monthDone, result(String), save, remove
        case landed(RecordStore.ApplyResult), removed(RecordStore.ApplyResult)
    }

    var step: Step
    var draft: TestDraft
    var message: String?

    /// A save or a removal in flight: nothing else runs on the test until it lands.
    var busy: Bool { step != shown }
    /// The step on screen: a save or a removal in flight keeps showing the step it began from.
    var shown: Step {
        switch step {
        case .saving: .result
        case .removing(let from): from
        default: step
        }
    }
    /// At the last step with a result picked.
    var canSave: Bool { step == .result && !draft.result.isEmpty }
    /// What Save sends: the whole test, written once.
    var test: ScreeningTest { ScreeningTest(method: draft.method, date: draft.month, result: draft.result) }

    /// A one-method screening (lung's CT, DEXA's scan) starts at the month, its method taken.
    static func start(methods: [String], month: String) -> Self {
        methods.count == 1 ? Self(step: .month, draft: TestDraft(method: methods[0], month: month, result: ""))
            : Self(step: .method, draft: TestDraft(method: "", month: month, result: ""))
    }

    /// An edit of the latest test: every step open, its answers filled in.
    static func editing(_ test: ScreeningTest) -> Self {
        Self(step: .result, draft: TestDraft(method: test.method, month: test.date, result: test.result))
    }

    static func transition(_ s: Self, _ event: Event) -> Self {
        var next = s
        switch (s.step, event) {
        case (.done, _):
            return s
        case (.saving, .landed(let result)), (.removing, .removed(let result)):
            if case .refused(let words, _) = result { next.step = s.shown; next.message = words } else { next.step = .done }
        case (.saving, _), (.removing, _):
            return s
        case (_, .remove):
            next.step = .removing(from: s.step)
            next.message = nil
        case (_, .method(let method)):
            // A changed method asks the month and the result again.
            next.draft = TestDraft(method: method, month: s.draft.month, result: "")
            next.step = .month
            next.message = nil
        case (_, .month(let month)):
            next.draft.month = month
            next.message = nil
        case (.month, .monthDone):
            guard !s.draft.method.isEmpty, !s.draft.month.isEmpty else { return s }
            next.step = .result
        case (.result, .result(let result)):
            next.draft.result = result
            next.message = nil
        case (.result, .save):
            guard s.canSave else { return s }
            next.step = .saving
            next.message = nil
        default:
            return s
        }
        return next
    }
}

/// The screening sheet's own words, each one constant. Brad approved "Add a test", "Latest test", "Past tests" and
/// "When was the test?" (9 Dec); "Next", "Edit" and "Edit test" are drafts.
enum ScreeningText {
    static let recordNew = "Add a test"
    static let edit = "Edit"
    static let editTitle = "Edit test"
    static let pastTests = "Past tests"
    static let latest = "Latest test"
    static let next = "Next"
    /// The month's question where the engine's form has not asked it yet.
    static let when = "When was the test?"
}
