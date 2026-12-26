import SwiftUI

/// Write the whole test only on Save. Cancel leaves the record as it was.
struct RecordScreeningTestView: View {
    let store: RecordStore
    let screeningId: String
    let tests: ScreeningTests
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    /// Save corrects the latest test when editing.
    var editing: ScreeningTest?

    @Environment(\.dismiss) private var dismiss
    @State private var entry: TestEntry?
    @State private var confirmingRemove = false

    private var screening: ScreeningRecord? { ScreeningRecord.find(screeningId, in: store.myData) }
    private var months: [String] { (store.myData?.months.past ?? []).reversed() }

    var body: some View {
        ScrollViewReader { proxy in
            form.onChange(of: entry?.step) { _, step in
                if step == .month { withAnimation { proxy.scrollTo(ScreeningText.next, anchor: .bottom) } }
            }
        }
        // Pinned here, not on the screening sheet, which stays open between saves.
        .pinsRecord()
    }

    private var form: some View {
        Form {
            if let screening, let entry {
                steps(screening, entry)
            }
            if let editing, let screening {
                Section {
                    Button("Remove this test", role: .destructive) { confirmingRemove = true }
                        .disabled(entry?.busy == true)
                }
                .confirmationDialog("Remove this test?", isPresented: $confirmingRemove, titleVisibility: .visible) {
                    Button("Remove", role: .destructive) { remove { await tests.retract(screening, editing) } }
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
        .announces(entry?.message)
        .interactiveDismissDisabled(entry?.busy == true)
        .navigationBarBackButtonHidden(entry?.busy == true)
        .onAppear {
            guard entry == nil, let screening else { return }
            entry = editing.map(TestEntry.editing) ?? TestEntry.start(methods: screening.methods.map(\.value), month: months.first ?? "")
        }
        .onChange(of: entry?.step) { _, step in if step == .done { dismiss() } }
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
            Section(ScreeningText.when) {
                if entry.shown == .month {
                    Picker(ScreeningText.when, selection: Binding(get: { entry.draft.month }, set: { send(.month($0)) })) {
                        ForEach(months, id: \.self) { Text(DayText.month($0)).tag($0) }
                    }
                    .pickerStyle(.wheel)
                    .labelsHidden()
                    .disabled(entry.busy)
                    Button { send(.monthDone) } label: { Text(ScreeningText.next).frame(maxWidth: .infinity) }
                        .disabled(entry.busy)
                        .buttonStyle(.borderedProminent)
                        .controlSize(.large)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets())
                        .id(ScreeningText.next)
                } else {
                    Button { send(.monthAgain) } label: {
                        Text(DayText.month(entry.draft.month)).frame(maxWidth: .infinity, minHeight: 32, alignment: .leading).contentShape(Rectangle())
                    }
                    .tint(.primary)
                    .disabled(entry.busy)
                    .accessibilityHint("Changes the month")
                }
            }
        }
        if entry.shown == .result, let results = screening.resultOptions(store.myData?.screeningResults?.value) {
            Section(screening.resultQuestion(store.myData?.screeningResultQuestions?.value)) {
                options(results, picked: entry.draft.result) { send(.result($0)) }
                    .disabled(entry.busy)
            }
        }
        if let message = entry.message {
            Section { Text(message).foregroundStyle(.red) }
        }
    }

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

    private func remove(_ retract: @escaping () async -> RecordStore.ApplyResult) {
        guard entry?.busy == false else { return }
        send(.remove)
        guard case .removing? = entry?.step else { return }
        Task { send(.removed(await retract())) }
    }
}

struct TestDraft: Equatable {
    var method: String
    var month: String
    var result: String
}

/// Change this state only through `transition`.
struct TestEntry: Equatable {
    /// A refused removal returns to the step where Remove was pressed.
    indirect enum Step: Equatable { case method, month, result, saving, removing(from: Step), done }
    enum Event: Equatable {
        case method(String), month(String), monthDone, monthAgain, result(String), save, remove
        case landed(RecordStore.ApplyResult), removed(RecordStore.ApplyResult)
    }

    var step: Step
    var draft: TestDraft
    var message: String?

    /// Nothing else runs on the test while a save or removal is in flight.
    var busy: Bool { step != shown }
    var shown: Step {
        switch step {
        case .saving: .result
        case .removing(let from): from
        default: step
        }
    }
    var canSave: Bool { step == .result && !draft.result.isEmpty }
    var test: ScreeningTest { ScreeningTest(method: draft.method, date: draft.month, result: draft.result) }

    static func start(methods: [String], month: String) -> Self {
        methods.count == 1 ? Self(step: .month, draft: TestDraft(method: methods[0], month: month, result: ""))
            : Self(step: .method, draft: TestDraft(method: "", month: month, result: ""))
    }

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
            next.draft = TestDraft(method: method, month: s.draft.month, result: "")
            next.step = .month
            next.message = nil
        case (_, .month(let month)):
            next.draft.month = month
            next.message = nil
        case (.month, .monthDone):
            guard !s.draft.method.isEmpty, !s.draft.month.isEmpty else { return s }
            next.step = .result
        case (.result, .monthAgain):
            next.step = .month
            next.message = nil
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

enum ScreeningText {
    static let recordNew = "Add a test"
    static let edit = "Edit"
    static let editTitle = "Edit test"
    static let pastTests = "Past tests"
    static let latest = "Latest test"
    static let next = "Next"
    static let when = "When was the test?"
}
