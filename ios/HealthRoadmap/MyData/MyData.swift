import Foundation

/// My health's rows and forms (US-25 AC5, US-73), as the engine writes it
/// (`MyData` in packages/health-core/src/record-rows.ts). Values are already in the user's units.
extension MyData {
    typealias Profile = MyDataProfile
    typealias Row = MyDataRow
    typealias Documents = ShelfDocuments
    typealias Document = ShelfDocument
    typealias InputRange = MetricInputRange
    typealias MedicineChoice = RecordMedicineChoice
    typealias MedicineRow = RecordMedicineRow

    /// The answer to "Do you drink alcohol?" (US-60), as the record stores it. Its words are the
    /// engine's (health-core ALCOHOL_OPTIONS, lead M22): `alcoholAnswers` and the card's question.
    enum Alcohol: String, Decodable, Sendable {
        case noDrinking = "none"
        case drinks
    }

    /// A US height, whole feet and inches: generated (HeightFeetInches, Engine/Generated).
    typealias FeetInches = HeightFeetInches

    /// "female" or "male" as the screens write it.
    static func sexLabel(_ sex: String) -> String { sex == "female" ? "Female" : "Male" }

    /// The Vitals row that pairs systolic and diastolic (packages/health-core/src/record-pressure-history.ts).
    static let bloodPressure = "blood_pressure"

    /// The range a value typed for `metric` in `unit` is read against; nil when unknown.
    func inputRange(_ metric: String, _ unit: String) -> InputRange? {
        inputRanges?.value?[metric]?[unit].flatMap { $0.min <= $0.max ? $0 : nil }
    }
}

extension MyDataRow: Identifiable {
    typealias Latest = LatestValue

    /// Distinct for a lab test named like a core metric: "lab:weight" beside "weight".
    var id: String { series.map { "\($0):\(metric)" } ?? metric }
}

/// A malformed document drops only its own row.
extension ShelfDocuments: Decodable {
    var isEmpty: Bool { scans.isEmpty && others.isEmpty }

    private enum CodingKeys: String, CodingKey { case scans, others }

    init(from decoder: Decoder) throws {
        let list = try decoder.container(keyedBy: CodingKeys.self)
        scans = (try? list.decode([Lenient<ShelfDocument>].self, forKey: .scans))?.compactMap(\.value) ?? []
        others = (try? list.decode([Lenient<ShelfDocument>].self, forKey: .others))?.compactMap(\.value) ?? []
    }
}

extension ShelfDocument: Identifiable {
    typealias Original = DocumentFile

    /// The day as the row shows it, kept on one line (at large text "14 / Sep 2026" broke
    /// mid-date), or the web's "Date unknown".
    var dayText: String { day.map { DayText.short($0).replacingOccurrences(of: " ", with: "\u{00A0}") } ?? "Date unknown" }
}

extension MetricInputRange {
    var bounds: ClosedRange<Double> { min...max }

    /// health-core's `rangeFault`, in the engine's words: nil inside the range, or without words.
    func refusal(_ number: Double) -> String? {
        if minExclusive == true ? number <= min : number < min { return below }
        return number > max ? above : nil
    }
}

extension ScreeningHistoryEntry {
    var test: ScreeningTest { ScreeningTest(method: method, date: date, result: result ?? "", id: id) }
}

extension Array where Element == ScreeningHistoryEntry {
    /// The sheet's "Latest test" (the entry the engine marks current; with no mark at all, an older engine, the first)
    /// and its "Past tests" (the others, newest first) (US-77 AC10).
    var latestAndPast: (latest: ScreeningTest?, past: [ScreeningHistoryEntry]) {
        let marked = contains { $0.current != nil }
        let latest = marked ? first { $0.current == true } : first
        return (latest?.test, filter { $0 != latest })
    }
}

extension MyData {
    /// A medicine sheet's status, as the engine names it.
    enum MedicineStatus: String, Decodable, Sendable, CaseIterable {
        case notTaking, taking, notTolerated

        /// The status picker's words (Brad 2026-12-09).
        var label: String {
            switch self {
            case .notTaking: "Not taking"
            case .taking: "Taking"
            case .notTolerated: "Not tolerated"
            }
        }
    }

    /// The medicine rows for one topic.
    func medicineRows(_ topic: String) -> [MedicineRow] { (medicines?.value ?? []).filter { $0.topic == topic } }
}

extension RecordMedicineChoice: Identifiable {
    var id: String { value }
}

extension RecordMedicineRow: Identifiable {
    var id: String { key }
}

/// One change the My health tab asks for (`Edit` in ios/engine/my-data.ts).
/// Numbers are in the user's units; the engine stores SI.
enum RecordEdit: Encodable, Equatable {
    case profile(sex: String? = nil, birthYear: Int? = nil, birthMonth: Int? = nil, height: Double? = nil)
    /// A US height, whole feet and 0 to 11 inches; the engine converts it (AC17).
    case feetInches(feet: Int, inches: Int)
    /// Both halves for one day, or neither; `replace` corrects what the day holds and names
    /// the active rows the user saw (`seenIds`), so a change from elsewhere refuses it (AC17).
    case bloodPressure(systolic: Double, diastolic: Double, day: String, replace: Bool, seenIds: [String] = [])
    case units(String)
    /// "Do you drink alcohol?" (US-60); nil is "Not answered", which clears it.
    case alcohol(MyData.Alcohol?)
    /// Lp(a)'s unit, written to the record as the web's three-unit control writes it (US-05 AC2).
    case lpaUnit(String)
    /// A new value for a day, YYYY-MM-DD.
    case add(metric: String, value: Double, day: String)
    /// Replaces the value in row `id`: a FHIR correction, never a removal. A lab value's too,
    /// in the unit its row is stored in (US-25 AC25).
    case correct(id: String, value: Double)
    /// A lab value's correction (US-25 AC25): the engine's `correct`, in the unit its row is stored
    /// in, so the record's units never refuse it (review R7).
    case labCorrect(id: String, value: Double)
    /// A new value for a lab test the record holds, by its series key, in the unit the sheet showed,
    /// on a day, YYYY-MM-DD: health-core's lab add, the web's too (US-25 AC25).
    case labAdd(series: String, value: Double, day: String, unit: String)
    /// A value for any blood test by name (US-73 AC8), the add sheet's: the engine finds a core or
    /// catalogue test by the name or keeps a new one in `unit`, as the web's general add does.
    case labAddName(name: String, value: Double, day: String, unit: String)
    /// Readings from Apple Health; the engine decides what lands (US-25 AC13).
    case appleHealth([HealthSample])
    /// Lab results from Health Records, as they came; the engine decides what lands (US-72).
    case healthRecords([HealthRecord])
    /// A medication, screening or supplement answer (FormModels.swift).
    case form(FormEdit)
    /// A screening test recorded, corrected (nil id for a derived entry) or retracted (health-core screening-history.ts).
    case screeningTest(screening: String, method: String, date: String, result: String?)
    case screeningTestCorrect(id: String?, screening: String, method: String, date: String, result: String?)
    case screeningTestRetract(screening: String, id: String?)
    /// A chat reply's edits (US-67): the server's proposals as received, never read here, and
    /// the phone's local day. The engine parses, converts and writes `part` of them. `seen`:
    /// the review preview's own token, passed back on Save as it came (nil: none).
    case chatEdits(part: ChatEditPart, edits: OpaqueJSON, today: String, seen: OpaqueJSON? = nil)
    /// An edit the engine made itself (a chat medication change's Undo), passed back as it came.
    case engineEdit(OpaqueJSON)

    /// Which part of a chat reply's edits an edit writes (US-67 AC3).
    enum ChatEditPart: String {
        /// Saved at once, with Undo, as on the web.
        case medications
        /// Values, height and sex: saved only on Save.
        case review
    }

    /// A new birth year. A stored month that would then be in the future moves back to the
    /// latest one in the same edit, as onboarding's wheel does (US-54 AC5b, review R4).
    static func birthYear(_ year: Int, storedMonth: Int?, now: Date) -> RecordEdit {
        let latest = DayText.latestBirthMonth(year: year, now: now)
        guard let storedMonth, storedMonth > latest else { return .profile(birthYear: year) }
        return .profile(birthYear: year, birthMonth: latest)
    }

    /// The wire edit (Engine/Generated/EngineContract.swift), generated from ios/engine/contract.ts.
    func encode(to encoder: Encoder) throws {
        switch self {
        // The engine's own edit is its JSON exactly, passed back as it came.
        case .engineEdit(let edit): try edit.encode(to: encoder)
        case .profile(let sex, let birthYear, let birthMonth, let height):
            try EngineEdit.profile(sex: sex, birthYear: birthYear.map(Double.init), birthMonth: birthMonth.map(Double.init), height: height).encode(to: encoder)
        case .feetInches(let feet, let inches):
            try EngineEdit.profile(heightFeet: Double(feet), heightInches: Double(inches)).encode(to: encoder)
        case .bloodPressure(let systolic, let diastolic, let day, let replace, let seenIds):
            try EngineEdit.bloodPressure(systolic: systolic, diastolic: diastolic, day: day, replace: replace, seenIds: replace ? seenIds : nil).encode(to: encoder)
        case .units(let unitSystem): try EngineEdit.units(unitSystem: unitSystem).encode(to: encoder)
        case .alcohol(let answer): try EngineEdit.alcohol(alcohol: answer?.rawValue).encode(to: encoder)
        case .lpaUnit(let unit): try EngineEdit.lpaUnit(unit: unit).encode(to: encoder)
        case .add(let metric, let value, let day): try EngineEdit.add(metric: metric, value: value, day: day).encode(to: encoder)
        case .correct(let id, let value), .labCorrect(let id, let value): try EngineEdit.correct(id: id, value: value).encode(to: encoder)
        case .labAdd(let series, let value, let day, let unit): try EngineEdit.labAdd(series: series, value: value, day: day, unit: unit).encode(to: encoder)
        // The engine's labAddName. The one place that builds it.
        case .labAddName(let name, let value, let day, let unit): try EngineEdit.labAddName(name: name, value: value, unit: unit, day: day).encode(to: encoder)
        case .appleHealth(let samples): try EngineEdit.appleHealth(samples: samples).encode(to: encoder)
        case .healthRecords(let records): try EngineEdit.healthRecords(records: records).encode(to: encoder)
        case .form(let edit): try edit.wire.encode(to: encoder)
        case .screeningTest(let screening, let method, let date, let result):
            try EngineEdit.screeningTest(screening: screening, method: method, date: date, result: result).encode(to: encoder)
        case .screeningTestCorrect(let id, let screening, let method, let date, let result):
            try EngineEdit.screeningTestCorrect(id: id, screening: screening, method: method, date: date, result: result).encode(to: encoder)
        case .screeningTestRetract(let screening, let id):
            try EngineEdit.screeningTestRetract(screening: screening, id: id).encode(to: encoder)
        case .chatEdits(let part, let edits, let today, let seen):
            try EngineEdit.chatEdits(part: part.rawValue, edits: edits, today: today, seen: seen).encode(to: encoder)
        }
    }
}

extension HeightFeetInches {
    /// "5 ft 10 in": what VoiceOver says for a US height the screen prints as 5'10" (US-25 AC45).
    var text: String { "\(feet) ft \(inches) in" }
}

// EditOutcome, the engine's answer to an edit, is generated (Engine/Generated/EngineContract.swift).
