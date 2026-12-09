import SwiftUI

/// Recording a new screening test: the method, the month, then the result, each with the engine's own
/// question and options (`ScreeningRecord`), saved together through `ScreeningTests.record` at the end.
/// One step shows at a time, the answers above it kept in view and open to change.
struct RecordScreeningTestView: View {
    let store: RecordStore
    let screeningId: String
    let tests: ScreeningTests
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    /// The latest test, when this edits it: the steps open filled in, and Save corrects that test.
    var editing: ScreeningTest?

    @Environment(\.dismiss) private var dismiss
    @State private var entry: TestEntry?
    /// "Remove this test" asked (its confirmation), and a removal's refusal in the engine's words.
    @State private var confirmingRemove = false
    @State private var removeRefusal: String?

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
                    Button("Remove", role: .destructive) {
                        Task {
                            if case .refused(let message, _) = await retract(screening, editing) { removeRefusal = message } else { dismiss() }
                        }
                    }
                }
            }
        }
        .refusalAlert($removeRefusal)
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

    /// The methods offered: a new test names one; an edit may also say "Not yet started", as the form does.
    private func methods(_ screening: ScreeningRecord) -> [FormOption] {
        editing == nil ? screening.methods : screening.methodAnswers
    }

    @ViewBuilder
    private func steps(_ screening: ScreeningRecord, _ entry: TestEntry) -> some View {
        if methods(screening).count > 1 {
            Section(ScreeningRecord.question(screening.methodField)) {
                options(methods(screening), picked: entry.draft.method) { send(.method($0)) }
            }
        }
        if entry.step != .method, !entry.noTest {
            Section(screening.dateField.map(ScreeningRecord.question) ?? ScreeningText.when) {
                Picker(ScreeningText.when, selection: Binding(get: { entry.draft.month }, set: { send(.month($0)) })) {
                    ForEach(months, id: \.self) { Text(DayText.month($0)).tag($0) }
                }
                .pickerStyle(.wheel)
                .labelsHidden()
                .disabled(entry.busy)
                if entry.step == .month {
                    Button { next(screening) } label: { Text(ScreeningText.next).frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.large)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                }
            }
        }
        if entry.step == .preparing {
            Section { ProgressView().frame(maxWidth: .infinity) }
        }
        if entry.step == .result || entry.step == .saving, !entry.noTest, let results = screening.results {
            Section(ScreeningRecord.question(screening.resultField)) {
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

    /// After the month: straight to the result where the engine already asks one; else the method and month
    /// are answered first (each through applyFormEdit), so the engine opens its result question.
    private func next(_ screening: ScreeningRecord) {
        send(.monthDone(resultsAsked: screening.results != nil))
        guard entry?.step == .preparing, let draft = entry?.draft else { return }
        Task {
            // The form's own answers, never the test record: this is not the test yet, only its first two answers.
            let prepare = ScreeningTests.formAnswers(store: store, saved: saved)
            let result = await prepare.record(screening, ScreeningTest(method: draft.method, date: draft.month, result: ""))
            send(.landed(result))
        }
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
    enum Step: Equatable { case method, month, preparing, result, saving, done }
    enum Event: Equatable {
        case method(String), month(String), monthDone(resultsAsked: Bool), result(String), save
        case landed(RecordStore.ApplyResult)
    }

    var step: Step
    var draft: TestDraft
    var message: String?

    var busy: Bool { step == .preparing || step == .saving }
    /// "Not yet started": no month or result to ask.
    var noTest: Bool { draft.method == ScreeningRecord.notStarted }
    /// At the last step with a result picked, or with no test to record.
    var canSave: Bool { step == .result && (noTest || !draft.result.isEmpty) }
    /// What Save sends: no month or result with "Not yet started".
    var test: ScreeningTest {
        noTest ? ScreeningTest(method: draft.method, date: "", result: "") : ScreeningTest(method: draft.method, date: draft.month, result: draft.result)
    }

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
        case (.preparing, _), (.done, _): // busy or closed: only a landing counts
            guard s.step == .preparing, case .landed(let result) = event else { return s }
            if case .refused(let words, _) = result { next.step = .month; next.message = words } else { next.step = .result; next.message = nil }
        case (.saving, .landed(let result)):
            if case .refused(let words, _) = result { next.step = .result; next.message = words } else { next.step = .done }
        case (.saving, _):
            return s
        case (_, .method(let method)):
            // A changed method asks the month and the result again; "Not yet started" asks neither.
            next.draft = TestDraft(method: method, month: s.draft.month, result: "")
            next.step = method == ScreeningRecord.notStarted ? .result : .month
            next.message = nil
        case (_, .month(let month)):
            next.draft.month = month
            next.message = nil
        case (.month, .monthDone(let asked)):
            guard !s.draft.method.isEmpty, !s.draft.month.isEmpty else { return s }
            next.step = asked ? .result : .preparing
        case (.result, .result(let result)):
            next.draft.result = result
            next.message = nil
        case (.result, .save):
            guard s.canSave else { return s }
            next.step = .saving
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
