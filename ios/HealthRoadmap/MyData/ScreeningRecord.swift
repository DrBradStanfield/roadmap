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
    /// Every method answer the engine offers, "Not yet started" included: an edit of the latest test offers them all.
    var methodAnswers: [FormOption] { Self.pickable(methodField) }
    /// The results a test can have, once the engine asks for one (after a date is recorded).
    var results: [FormOption]? { resultField.map { Self.pickable($0) } }

    /// The test recorded now, raw values; nil when no test is recorded.
    var current: ScreeningTest? {
        let method = value(methodField), date = value(dateField)
        guard !method.isEmpty, method != Self.notStarted, !date.isEmpty else { return nil }
        return ScreeningTest(method: method, date: date, result: value(resultField))
    }

    /// The row's one line: the test ("FIT test (annual) · Sep 2025 · Normal"), else the first answer given
    /// ("Not yet started", "Never smoked"); nil when nothing is recorded.
    var summary: String? {
        if let current { return line(current, dateFirst: false) }
        return fields.lazy.compactMap { field -> String? in
            let shown = Self.label(field, self.value(field))
            return shown.isEmpty ? nil : shown
        }.first
    }

    /// One test as one line, labels from the engine's options. One-method screenings (lung's CT, DEXA's
    /// scan) leave the method out: it says nothing.
    func line(_ test: ScreeningTest, dateFirst: Bool) -> String {
        let method = methods.count > 1 ? Self.label(methodField, test.method) : ""
        let month = ScreeningRecord.shortMonth(test.date)
        let result = Self.label(resultField, test.result)
        let parts = dateFirst ? [month, method, result] : [method, month, result]
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// The question's label, for the plain rows of the record.
    static func question(_ field: FormField?) -> String {
        switch field {
        case .choice(_, let label, _, _, _), .month(_, let label, _, _, _), .number(_, let label, _, _): label
        case .measurement(_, let label, _): label
        case nil: ""
        }
    }

    /// An answer as its option names it; a month as "Sep 2025"; '' for none.
    static func label(_ field: FormField?, _ value: String) -> String {
        guard !value.isEmpty else { return "" }
        switch field {
        case .choice(_, _, _, let options, _): return options.first { $0.value == value }?.label ?? value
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
        case .choice(_, _, _, _, let value), .month(_, _, let value, _, _), .number(_, _, _, let value): value
        default: ""
        }
    }

    private func field(_ key: String?) -> FormField? {
        guard let key else { return nil }
        return fields.first { $0.key == key }
    }

    private static func pickable(_ field: FormField?) -> [FormOption] {
        guard case .choice(_, _, _, let options, _) = field else { return [] }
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
}

/// How a test is recorded and the tests read back. Today: the engine's form answers, one after another
/// (each through `applyFormEdit` and its clears), and the record holds only the current test. The engine's
/// test history (`recordScreeningTest`, `screeningHistory`) plugs in here when its branch lands.
struct ScreeningTests {
    /// Records a new test for a screening; the record then shows it as current.
    let record: @MainActor (_ screening: ScreeningRecord, _ test: ScreeningTest) async -> RecordStore.ApplyResult
    /// Changes the latest test (`old`) to `new`: a correction of that test, never a second one. With the engine's
    /// history rows, a new row that corrects the old, which turns entered-in-error.
    let correct: @MainActor (_ screening: ScreeningRecord, _ old: ScreeningTest, _ new: ScreeningTest) async -> RecordStore.ApplyResult
    /// The screening's tests, newest first.
    let history: @MainActor (_ screening: ScreeningRecord) -> [ScreeningTest]
    /// Removes a test (`test`); nil where this seam keeps no history.
    var retract: (@MainActor (_ screening: ScreeningRecord, _ test: ScreeningTest) async -> RecordStore.ApplyResult)? = nil

    /// The engine's test history (screening-history.ts): a test is recorded, corrected and retracted as its own row,
    /// and read back newest first. A correction or removal names the entry's id (nil for the derived entry).
    @MainActor static func history(store: RecordStore, saved: @escaping (RecordStore.ApplyResult) -> RecordStore.ApplyResult) -> Self {
        let entries: @MainActor (ScreeningRecord) -> [ScreeningHistoryEntry] = { screening in store.myData?.screeningHistory?.value?[screening.id] ?? [] }
        let entry: @MainActor (ScreeningRecord, ScreeningTest) -> ScreeningHistoryEntry? = { screening, test in entries(screening).first { $0.test == test } }
        let result = { (test: ScreeningTest) in test.result.isEmpty ? nil : test.result }
        return Self(
            record: { screening, test in
                saved(await store.apply(.screeningTest(screening: screening.id, method: test.method, date: test.date, result: result(test))))
            },
            correct: { screening, old, new in
                saved(await store.apply(.screeningTestCorrect(id: entry(screening, old)?.id, screening: screening.id, method: new.method, date: new.date, result: result(new))))
            },
            history: { screening in entries(screening).map(\.test) },
            retract: { screening, test in
                saved(await store.apply(.screeningTestRetract(screening: screening.id, id: entry(screening, test)?.id)))
            })
    }

    /// The form's own answers: the method, the month, then the result, each only where it changes. A refusal
    /// stops there, in the engine's words. A correction is the same answers: the record holds one test. The
    /// history is the current test alone: the record keeps no other.
    @MainActor static func formAnswers(store: RecordStore, saved: @escaping (RecordStore.ApplyResult) -> RecordStore.ApplyResult) -> Self {
        let answers: @MainActor (ScreeningRecord, ScreeningTest) async -> RecordStore.ApplyResult = { screening, test in
            guard let methodKey = screening.methodKey else { return .refused(message: "There is no such screening question.", existingId: nil) }
            var result = RecordStore.ApplyResult.saved()
            for (key, value) in [(methodKey, test.method), (screening.dateKey, test.date), (screening.resultKey, test.result)] {
                // Read again before each answer: the one before may have opened or cleared this question.
                let now = ScreeningRecord.find(screening.id, in: store.myData)
                guard now?.value(now?.fields.first { $0.key == key }) != value else { continue }
                result = saved(await store.apply(.form(.screening(key: key, value: value))))
                if case .refused = result { return result }
            }
            return result
        }
        return Self(record: answers, correct: { screening, _, new in await answers(screening, new) }, history: { screening in
            screening.current.map { [$0] } ?? []
        })
    }
}
