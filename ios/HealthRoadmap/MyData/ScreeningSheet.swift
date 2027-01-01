import SwiftUI

struct ScreeningSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let store: RecordStore
    let screeningId: String
    let tests: ScreeningTests
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    /// The plan's cards for this screening from `HealthPage.screenings`.
    let suggestions: [Suggestion]
    let openPSA: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var route: TestRoute?
    // The screening's library page. Without it there is no question row.
    @State private var guide: LibraryLink?

    private enum TestRoute: Hashable {
        case new
        case edit(ScreeningTest)
    }

    var body: some View {
        NavigationStack {
            Group {
                if let data = store.myData, let screening = ScreeningRecord.find(screeningId, in: data) {
                    ScrollViewReader { proxy in
                        list(screening, data: data)
                            .onChange(of: data.screeningHistory?.value?[screening.id]) {
                                if route != nil { proxy.scrollTo(suggestions.first?.id, anchor: .top) }
                            }
                    }
                } else {
                    Color.clear.onAppear { dismiss() }
                }
            }
            .firmTopEdge()
            .doneToolbar(dismiss)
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
            let history = data.screeningHistory?.value?[screening.id]
            let (latest, past, followup, others) = screening.sheet(history)
            if let current = latest {
                Section(phoneWords.screening.latest) {
                    if let line = screening.latestLine(history) {
                        Text(line)
                    } else {
                        plain(screening.methodField, current.method, shown: screening.methods.count > 1)
                        plain(screening.dateField, current.date)
                        plain(screening.resultField, current.result)
                    }
                    questions(followup, of: screening, data: data)
                    Button { route = .edit(current) } label: {
                        Label(phoneWords.screening.edit, systemImage: "pencil").frame(minHeight: 34, alignment: .leading)
                    }
                }
            }
            if screening.recordsTests {
                Section {
                    Button(phoneWords.screening.addTest) { route = .new }
                        .buttonStyle(.accent)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            if !past.isEmpty {
                Section(phoneWords.screening.past) {
                    ForEach(past, id: \.self) { test in
                        Button { route = .edit(test.test) } label: {
                            Text(screening.line(test, dateFirst: true)).frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
                        }
                        .tint(.primary)
                        .accessibilityHint("Edits this test")
                    }
                }
            }
            if !others.isEmpty || !screening.notes.isEmpty {
                Section {
                    ForEach(screening.notes, id: \.self) { note in
                        Label(note, systemImage: "info.circle").font(.footnote).foregroundStyle(.secondary)
                    }
                    questions(others, of: screening, data: data)
                }
            }
            if let link = ScreeningInfo.link(screening.id, about: guide) {
                Section {
                    NavigationLink {
                        ScreeningInfoCard(engine: store.engine, screening: screening.id, page: link.page, views: store.screeningViews)
                    } label: {
                        Text(link.question)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .task(id: screening.id) { guide = try? await store.engine.aboutPage(for: screening.id) }
        .navigationTitle(screening.title)
    }

    private func questions(_ fields: [FormField], of screening: ScreeningRecord, data: MyData) -> some View {
        ForEach(fields.identified, id: \.id) { _, field in
            FormFieldRow(field: field, months: data.months,
                         answer: { value in saved(await store.apply(screening.answer(field, value))) },
                         // The test's own questions keep their menu when their answer changes the test.
                         about: screening.followupFields.contains(field) || screening.otherFields.contains(field) ? screening.seen : nil,
                         measurement: field.key == data.psa.metric ? data.psa : nil,
                         openMeasurement: { dismiss(); openPSA() })
            if field.key == data.psa.metric, let due = data.testDates?["psa"] {
                Text(due).font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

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

struct ScreeningPlanLine: View {
    let suggestion: Suggestion
    // Show the title and whole description instead of the due line or title alone.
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

    static func line(_ suggestion: Suggestion) -> String {
        suggestion.id.hasSuffix("-overdue") || suggestion.id.hasSuffix("-upcoming") ? suggestion.description : suggestion.title
    }
}

private extension FormField {
    var isMonth: Bool { if case .month = self { true } else { false } }
}
