import Foundation

struct ScreeningRecord: Identifiable, Equatable {
    let id: String
    let title: String
    let notes: [String]
    let fields: [FormField]

    /// Match screening-rules.ts choice.key. Prostate and endometrial discussions have no test key.
    static let methodKeys = [
        "colorectal": "colorectal_method", "breast": "breast_frequency", "cervical": "cervical_method",
        "lung": "lung_screening", "dexa": "dexa_screening",
    ]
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

    var followupFields: [FormField] { fields.filter { $0.key.hasPrefix("\(id)_followup_") } }

    var otherFields: [FormField] {
        let test: Set<String?> = [methodKey, dateKey, resultKey]
        let followup = followupFields
        return fields.filter { !test.contains($0.key) && !followup.contains($0) }
    }

    /// Send the test on screen, so the engine can refuse an answer meant for another one.
    func answer(_ field: FormField, _ value: String) -> RecordEdit { .form(.screening(key: field.key, value: value, seen: seen)) }

    var seen: ScreeningSeen? {
        methodKey == nil ? nil : ScreeningSeen(method: value(methodField), date: value(dateField), result: value(resultField))
    }

    var recordsTests: Bool { methodField != nil }

    var methods: [FormOption] { Self.pickable(methodField).filter { $0.value != Self.notStarted } }
    var results: [FormOption]? { resultField.map { Self.pickable($0) } }

    func resultOptions(_ engine: [String: [FormOption]]?) -> [FormOption]? {
        engine?[id] ?? results
    }

    func resultQuestion(_ engine: [String: String]?) -> String {
        resultField.map { Self.question($0) } ?? engine?[id] ?? ""
    }

    func sheet(_ history: [ScreeningHistoryEntry]?) -> (latest: ScreeningTest?, past: [ScreeningHistoryEntry], followup: [FormField], others: [FormField]) {
        guard let history, !history.isEmpty else {
            let latest = formTest
            return latest == nil ? (nil, [], [], fields) : (latest, [], followupFields, otherFields)
        }
        let (latest, past) = history.latestAndPast
        // Without current marks, the form decides which questions stay.
        let current = history.allSatisfy { $0.current == nil } ? formTest : latest
        return current == nil ? (latest, past, [], fields) : (latest, past, followupFields, otherFields)
    }

    func latestLine(_ history: [ScreeningHistoryEntry]?) -> String? {
        guard dateField == nil else { return nil }
        return history?.first { $0.current == true }.map { line($0, dateFirst: true) }
    }

    private var formTest: ScreeningTest? {
        let method = value(methodField), date = value(dateField)
        guard !method.isEmpty, method != Self.notStarted, !date.isEmpty else { return nil }
        return ScreeningTest(method: method, date: date, result: value(resultField))
    }

    func summary(_ history: [ScreeningHistoryEntry]) -> String? {
        if let current = history.first(where: { $0.current == true }) {
            return [line(current, dateFirst: false), followupAnswer(to: current)].compactMap { $0 }.joined(separator: " · ")
        }
        return fields.lazy.compactMap { field -> String? in
            let shown = Self.label(field, self.value(field))
            return shown.isEmpty ? nil : shown
        }.first
    }

    // An answer can outlive its test, so only one dated from the test's month on is about it.
    private func followupAnswer(to test: ScreeningHistoryEntry) -> String? {
        guard let field = field("\(id)_followup_status") else { return nil }
        let status = value(field), dated = value(self.field("\(id)_followup_date"))
        guard !status.isEmpty, !dated.isEmpty, dated >= test.date.prefix(7) else { return nil }
        let name = Self.lowercasedFirst(Self.question(field).replacing(/\ status$/, with: ""))
        return name + " " + Self.lowercasedFirst(Self.label(field, status))
    }

    private static func lowercasedFirst(_ text: String) -> String { text.prefix(1).lowercased() + text.dropFirst() }

    func line(_ test: ScreeningHistoryEntry, dateFirst: Bool) -> String {
        let method = methods.count > 1 ? test.methodLabel : ""
        let month = ScreeningRecord.shortMonth(test.date)
        let result = test.resultLabel ?? ""
        let parts = dateFirst ? [month, method, result] : [method, month, result]
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    static func question(_ field: FormField?) -> String {
        switch field {
        case .choice(_, let label, _, _), .month(_, let label, _, _, _), .number(_, let label, _, _): label
        case .measurement(_, let label): label
        case .unknown, nil: ""
        }
    }

    static func label(_ field: FormField?, _ value: String) -> String {
        guard !value.isEmpty else { return "" }
        switch field {
        case .choice(_, _, let options, _): return options.first { $0.value == value }?.label ?? value
        case .month: return shortMonth(value)
        default: return value
        }
    }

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
    static func sections(_ forms: [FormSection]) -> [(section: FormSection, records: [ScreeningRecord])] {
        forms.map { section in
            (section, section.groups.map { group in
                ScreeningRecord(group: group, title: group.title.isEmpty ? sentenceCase(section.title) : nil)
            })
        }
    }

    static func find(_ id: String, in data: MyData?) -> ScreeningRecord? {
        sections(data?.screenings ?? []).flatMap(\.records).first { $0.id == id }
    }

    private static func sentenceCase(_ title: String) -> String {
        guard let first = title.first else { return title }
        return String(first) + title.dropFirst().lowercased()
    }
}

struct ScreeningTest: Hashable, Sendable {
    let method: String
    /// YYYY-MM.
    let date: String
    /// Empty string for none.
    let result: String
    /// Nil for a new test or a derived entry. Keep the row id for edits and removals
    /// so two tests with identical values stay distinct.
    var id: String? = nil
}

struct ScreeningTests {
    let record: @MainActor (_ screening: ScreeningRecord, _ test: ScreeningTest) async -> RecordStore.ApplyResult
    let correct: @MainActor (_ screening: ScreeningRecord, _ old: ScreeningTest, _ new: ScreeningTest) async -> RecordStore.ApplyResult
    let retract: @MainActor (_ screening: ScreeningRecord, _ test: ScreeningTest) async -> RecordStore.ApplyResult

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
