import SwiftUI

/// One screening's sheet, the same shape for every screening: the plan's line on it, the test recorded now,
/// a button to record a new one, the tests kept, the screening's other questions as the engine's form asks
/// them, then a question that opens its information card. It reads the record live, so a save shows at once.
struct ScreeningSheet: View {
    let store: RecordStore
    let screeningId: String
    let tests: ScreeningTests
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    /// The plan's cards on this screening (`HealthPage.screenings`).
    let suggestions: [Suggestion]
    /// Opens the PSA's page or entry; the sheet closes first.
    let openPSA: () -> Void

    @Environment(\.dismiss) private var dismiss
    /// The test steps pushed: a new test, or an edit of the latest.
    @State private var route: TestRoute?

    private enum TestRoute: Hashable {
        case new
        case edit(ScreeningTest)
    }

    var body: some View {
        NavigationStack {
            Group {
                if let data = store.myData, let screening = ScreeningRecord.find(screeningId, in: data) {
                    list(screening, data: data)
                } else {
                    // The screening no longer shows (the record changed under the sheet).
                    Color.clear.onAppear { dismiss() }
                }
            }
            .firmTopEdge()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .navigationDestination(item: $route) { route in
                switch route {
                case .new: RecordScreeningTestView(store: store, screeningId: screeningId, tests: tests, saved: saved)
                case .edit(let test): RecordScreeningTestView(store: store, screeningId: screeningId, tests: tests, saved: saved, editing: test)
                }
            }
        }
    }

    private func list(_ screening: ScreeningRecord, data: MyData) -> some View {
        List {
            if !suggestions.isEmpty {
                Section {
                    ForEach(suggestions) { ScreeningPlanLine(suggestion: $0, full: true) }
                }
            }
            // The latest test is the record's current test, the one the plan uses (the engine marks it), not the newest
            // month; with no history, the record's current answers. Past tests are the others, newest first.
            let history = tests.history(screening)
            let (latest, past) = tests.latestAndPast?(screening) ?? (history.first, Array(history.dropFirst()))
            if let current = latest ?? (history.isEmpty ? screening.current : nil) {
                Section(ScreeningText.latest) {
                    plain(screening.methodField, current.method, shown: screening.methods.count > 1)
                    plain(screening.dateField, current.date)
                    plain(screening.resultField, current.result)
                    Button { route = .edit(current) } label: {
                        Label(ScreeningText.edit, systemImage: "pencil").frame(minHeight: 34, alignment: .leading)
                    }
                }
            }
            if screening.recordsTests {
                Section {
                    Button { route = .new } label: {
                        Label(ScreeningText.recordNew, systemImage: "plus.circle.fill")
                            .font(.body.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 34)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            // The other tests: the latest sits under "Latest test" above (Brad 2026-12-09). Each opens Edit.
            if !past.isEmpty {
                Section(ScreeningText.pastTests) {
                    ForEach(past, id: \.self) { test in
                        Button { route = .edit(test) } label: {
                            Text(screening.line(test, dateFirst: true)).frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
                        }
                        .tint(.primary)
                        .accessibilityHint("Edits this test")
                    }
                }
            }
            // Every other question the engine's form asks, as on main: with no test recorded, the method
            // ("Not yet started" too), its date and result as well; with one, those sit in the latest test.
            let others = screening.current == nil ? screening.fields : screening.otherFields
            if !others.isEmpty || !screening.notes.isEmpty {
                Section {
                    ForEach(screening.notes, id: \.self) { note in
                        Label(note, systemImage: "info.circle").font(.footnote).foregroundStyle(.secondary)
                    }
                    ForEach(others) { field in
                        FormFieldRow(field: field, months: data.months,
                                     answer: { value in saved(await store.apply(.form(.screening(key: field.key, value: value)))) },
                                     measurement: field.key == data.psa.metric ? data.psa : nil,
                                     openMeasurement: { dismiss(); openPSA() })
                    }
                }
            }
            if let question = ScreeningInfo.question(screening.id) {
                Section {
                    NavigationLink {
                        ScreeningInfoCard(engine: store.engine, screening: screening.id, views: store.screeningViews)
                    } label: {
                        QuestionRowLabel(text: question, tint: HealthTopic.screening.title.tint, chevron: false)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(screening.title)
    }

    /// One recorded answer in a plain row: the engine's question, then the answer as its option names it.
    @ViewBuilder
    private func plain(_ field: FormField?, _ value: String, shown: Bool = true) -> some View {
        if shown, let field, !value.isEmpty {
            LabeledContent(ScreeningRecord.question(field)) {
                Text(field.isMonth ? DayText.month(value) : ScreeningRecord.label(field, value))
                    .foregroundStyle(.primary)
            }
        }
    }
}

/// The plan's card on a screening, quietly: its due line, or its title, with the authority it follows. `full`
/// gives the title and the whole description, as the sheet shows them.
struct ScreeningPlanLine: View {
    let suggestion: Suggestion
    var full = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if full {
                Text(suggestion.title).font(.subheadline.weight(.semibold))
                Text(suggestion.description).font(.subheadline).foregroundStyle(.secondary)
                if let authority = suggestion.authority {
                    Text(authority).font(.caption).foregroundStyle(.secondary)
                }
            } else {
                Text(Self.line(suggestion) + (suggestion.authority.map { " · \($0)" } ?? ""))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    /// A due card's description ("Next screening due Sep 2026."); any other card's title.
    static func line(_ suggestion: Suggestion) -> String {
        suggestion.id.hasSuffix("-overdue") || suggestion.id.hasSuffix("-upcoming") ? suggestion.description : suggestion.title
    }
}

private extension FormField {
    var isMonth: Bool { if case .month = self { true } else { false } }
}
