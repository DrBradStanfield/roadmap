import Foundation

/// One screening as My health draws it: an engine form group (`recordScreeningForms`) read as a test record
/// (method, month, result) plus its other questions. The engine decides which groups and questions show, by
/// age and sex; this only sorts the fields it sends. Every word is the engine's but the info question
/// (`ScreeningInfo`) and the sheet's few labels.
struct ScreeningRecord: Identifiable, Equatable {
    /// The engine's group id: colorectal, breast, cervical, lung, prostate, endometrial or dexa.
    let id: String
    let title: String
    let notes: [String]
    let fields: [FormField]

    /// The method question's key for a screening that records a test; nil for one that records none
    /// (prostate and endometrial record a discussion). The keys are the screening table's
    /// (screening-rules.ts `choice.key`); the date and result follow its `<id>_last_date`, `<id>_result`.
    static let methodKeys = [
        "colorectal": "colorectal_method", "breast": "breast_frequency", "cervical": "cervical_method",
        "lung": "lung_screening", "dexa": "dexa_screening",
    ]
    /// The method answer that records no test yet (the table's `notStarted` for every row above).
    static let notStarted = "not_yet_started"

    init(group: FormGroup, title: String? = nil) {
        id = group.id
        self.title = title ?? group.title
        notes = group.notes
        fields = group.fields
    }

    var methodKey: String? { Self.methodKeys[id] }
    var dateKey: String { "\(id)_last_date" }
    var resultKey: String { "\(id)_result" }

    var methodField: FormField? { field(methodKey) }
    var dateField: FormField? { field(dateKey) }
    var resultField: FormField? { field(resultKey) }

    /// The questions beside the test: smoking history, a follow-up, the prostate discussion and its PSA.
    var otherFields: [FormField] {
        let test: Set<String?> = [methodKey, dateKey, resultKey]
        return fields.filter { !test.contains($0.key) }
    }

    /// A new test can be recorded: the engine's form asks this screening's method now.
    var recordsTests: Bool { methodField != nil }

    /// The methods a new test can name, as the engine offers them; "Not yet started" is no test.
    var methods: [FormOption] { Self.pickable(methodField).filter { $0.value != Self.notStarted } }
    /// The results a test can have, once the engine asks for one (after a date is recorded).
    var results: [FormOption]? { resultField.map { Self.pickable($0) } }

    /// The results the sheet's result step offers: the engine's list for this screening, else the form's question's
    /// once it asks (US-77 AC26).
    func resultOptions(_ engine: [String: [FormOption]]?) -> [FormOption]? {
        engine?[id] ?? results
    }

    /// The result step's heading: the form's question once it asks, else the engine's words for it.
    func resultQuestion(_ engine: [String: String]?) -> String {
        resultField.map { Self.question($0) } ?? engine?[id] ?? ""
    }

    /// The sheet's latest test, past tests and the questions beside them, from the engine's history. An empty or absent
    /// history, or one without the marks, falls back to the form's answers.
    func sheet(_ history: [ScreeningHistoryEntry]?) -> (latest: ScreeningTest?, past: [ScreeningHistoryEntry], others: [FormField]) {
        guard let history, !history.isEmpty else {
            let latest = formTest
            return (latest, [], latest == nil ? fields : otherFields)
        }
        let (latest, past) = history.latestAndPast
        // Before the mark, the first test headed the list and the form decided which questions stayed.
        let current = history.allSatisfy { $0.current == nil } ? formTest : latest
        return (latest, past, current == nil ? fields : otherFields)
    }

    /// The current test as one line, for a Latest test whose date the form no longer asks (cervical at 66, colorectal at
    /// 80), so there are no answers to show; nil while the form asks it (US-77 AC10).
    func latestLine(_ history: [ScreeningHistoryEntry]?) -> String? {
        guard dateField == nil else { return nil }
        return history?.first { $0.current == true }.map { line($0, dateFirst: true) }
    }

    private var formTest: ScreeningTest? {
        let method = value(methodField), date = value(dateField)
        guard !method.isEmpty, method != Self.notStarted, !date.isEmpty else { return nil }
        return ScreeningTest(method: method, date: date, result: value(resultField))
    }

    /// The row's one line: the current test as the engine's `history` marks it ("FIT test (annual) · Sep 2025 ·
    /// Normal"), else the first answer given ("Not yet started", "Never smoked"); nil when nothing is recorded.
    func summary(_ history: [ScreeningHistoryEntry]) -> String? {
        if let current = history.first(where: { $0.current == true }) { return line(current, dateFirst: false) }
        return fields.lazy.compactMap { field -> String? in
            let shown = Self.label(field, self.value(field))
            return shown.isEmpty ? nil : shown
        }.first
    }

    /// One test as one line: the engine's method and result labels, the month in the phone's language as the
    /// other dated rows show it (US-77 AC23). One-method screenings (lung's CT, DEXA's scan) leave the method out:
    /// it says nothing.
    func line(_ test: ScreeningHistoryEntry, dateFirst: Bool) -> String {
        let method = methods.count > 1 ? test.methodLabel : ""
        let month = ScreeningRecord.shortMonth(test.date)
        let result = test.resultLabel ?? ""
        let parts = dateFirst ? [month, method, result] : [method, month, result]
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// The question's label, for the plain rows of the record.
    static func question(_ field: FormField?) -> String {
        switch field {
        case .choice(_, let label, _, _), .month(_, let label, _, _, _), .number(_, let label, _, _): label
        case .measurement(_, let label): label
        case .unknown, nil: ""
        }
    }

    /// An answer as its option names it; a month as "Sep 2025"; '' for none.
    static func label(_ field: FormField?, _ value: String) -> String {
        guard !value.isEmpty else { return "" }
        switch field {
        case .choice(_, _, let options, _): return options.first { $0.value == value }?.label ?? value
        case .month: return shortMonth(value)
        default: return value
        }
    }

    /// "Sep 2025" from YYYY-MM, in the phone's language; the text as given if it is not a month.
    static func shortMonth(_ month: String) -> String {
        let parts = month.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 2, let date = Calendar(identifier: .gregorian).date(from: DateComponents(timeZone: .gmt, year: parts[0], month: parts[1], day: 15))
        else { return month }
        return date.formatted(Date.FormatStyle(timeZone: .gmt).month(.abbreviated).year())
    }

    func value(_ field: FormField?) -> String {
        switch field {
        case .choice(_, _, _, let value), .month(_, _, let value, _, _), .number(_, _, _, let value): value
        default: ""
        }
    }

    private func field(_ key: String?) -> FormField? {
        guard let key else { return nil }
        return fields.first { $0.key == key }
    }

    private static func pickable(_ field: FormField?) -> [FormOption] {
        guard case .choice(_, _, let options, _) = field else { return [] }
        return options.filter { !$0.value.isEmpty && $0.disabled != true }
    }
}

extension ScreeningRecord {
    /// The screenings the engine's forms show, in its order: the cancer groups, then bone density, each list
    /// a section of its own. Bone density's one group is untitled; it takes its section's title.
    static func sections(_ forms: [FormSection]) -> [(section: FormSection, records: [ScreeningRecord])] {
        forms.map { section in
            (section, section.groups.map { group in
                ScreeningRecord(group: group, title: group.title.isEmpty ? sentenceCase(section.title) : nil)
            })
        }
    }

    /// The screening `id` as the engine's forms show it now; nil when it no longer shows.
    static func find(_ id: String, in data: MyData?) -> ScreeningRecord? {
        sections(data?.screenings ?? []).flatMap(\.records).first { $0.id == id }
    }

    /// "Bone Density" as "Bone density", as the other rows read.
    private static func sentenceCase(_ title: String) -> String {
        guard let first = title.first else { return title }
        return String(first) + title.dropFirst().lowercased()
    }
}

/// One screening test, raw values as the record stores them: a method, a month (YYYY-MM) and a result ('' for none).
struct ScreeningTest: Hashable, Sendable {
    let method: String
    let date: String
    let result: String
    /// The engine's history row this test is; nil for a new test and for the derived entry (the answers no row
    /// holds). Edit and Remove name it, so two rows alike in every value stay two tests (US-77 AC22).
    var id: String? = nil
}

/// How a test is recorded, corrected and removed: the engine's test history
/// (`history(store:saved:)`, screening-history.ts).
struct ScreeningTests {
    /// Records a new test for a screening; the record then shows it as current.
    let record: @MainActor (_ screening: ScreeningRecord, _ test: ScreeningTest) async -> RecordStore.ApplyResult
    /// Changes a test (`old`) to `new`: a correction of that test, never a second one; a new row that corrects the
    /// old, which turns entered-in-error.
    let correct: @MainActor (_ screening: ScreeningRecord, _ old: ScreeningTest, _ new: ScreeningTest) async -> RecordStore.ApplyResult
    /// Removes a test (`test`).
    let retract: @MainActor (_ screening: ScreeningRecord, _ test: ScreeningTest) async -> RecordStore.ApplyResult

    /// The engine's test history (screening-history.ts): a test is recorded, corrected and retracted as its own row.
    /// A correction or removal names the id the test carries (nil for the derived entry).
    @MainActor static func history(store: RecordStore, saved: @escaping (RecordStore.ApplyResult) -> RecordStore.ApplyResult) -> Self {
        let result = { (test: ScreeningTest) in test.result.isEmpty ? nil : test.result }
        return Self(
            record: { screening, test in
                saved(await store.apply(.screeningTest(screening: screening.id, method: test.method, date: test.date, result: result(test))))
            },
            correct: { screening, old, new in
                saved(await store.apply(.screeningTestCorrect(id: old.id, screening: screening.id, method: new.method, date: new.date, result: result(new))))
            },
            retract: { screening, test in
                saved(await store.apply(.screeningTestRetract(screening: screening.id, id: test.id)))
            })
    }
}
