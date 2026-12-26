import Foundation

/// Values are already in the user's units.
extension MyData {
    typealias Profile = MyDataProfile
    typealias Row = MyDataRow
    typealias Documents = ShelfDocuments
    typealias Document = ShelfDocument
    typealias InputRange = MetricInputRange
    typealias MedicineChoice = RecordMedicineChoice
    typealias MedicineRow = RecordMedicineRow

    enum Alcohol: String, Decodable, Sendable {
        case noDrinking = "none"
        case drinks
    }

    typealias FeetInches = HeightFeetInches

    static func sexLabel(_ sex: String) -> String { sex == "female" ? "Female" : "Male" }

    static let bloodPressure = "blood_pressure"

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

    var dayText: String { day.map { DayText.short($0).replacingOccurrences(of: " ", with: "\u{00A0}") } ?? "Date unknown" }
}

extension MetricInputRange {
    var bounds: ClosedRange<Double> { min...max }

    func refusal(_ number: Double) -> String? {
        if minExclusive == true ? number <= min : number < min { return below }
        return number > max ? above : nil
    }
}

extension ScreeningHistoryEntry {
    var test: ScreeningTest { ScreeningTest(method: method, date: date, result: result ?? "", id: id) }
}

extension Array where Element == ScreeningHistoryEntry {
    /// Entries must arrive newest first. With no current mark at all, the first entry is latest.
    var latestAndPast: (latest: ScreeningTest?, past: [ScreeningHistoryEntry]) {
        let marked = contains { $0.current != nil }
        let latest = marked ? first { $0.current == true } : first
        return (latest?.test, filter { $0 != latest })
    }
}

extension MyData {
    enum MedicineStatus: String, Decodable, Sendable, CaseIterable {
        case notTaking, taking, notTolerated

        var label: String {
            switch self {
            case .notTaking: "Not taking"
            case .taking: "Taking"
            case .notTolerated: "Not tolerated"
            }
        }
    }

    func medicineRows(_ topic: String) -> [MedicineRow] { (medicines?.value ?? []).filter { $0.topic == topic } }
}

extension RecordMedicineChoice: Identifiable {
    var id: String { value }
}

extension RecordMedicineRow: Identifiable {
    var id: String { key }
}

/// Numbers are in the user's units. The engine stores SI.
enum RecordEdit: Encodable, Equatable {
    case profile(sex: String? = nil, birthYear: Int? = nil, birthMonth: Int? = nil, height: Double? = nil)
    /// Whole feet and 0 to 11 inches.
    case feetInches(feet: Int, inches: Int)
    /// Both halves for one day, or neither. For replacement, pass the active rows
    /// the user saw in `seenIds` so a change from elsewhere refuses it.
    case bloodPressure(systolic: Double, diastolic: Double, day: String, replace: Bool, seenIds: [String] = [])
    case units(String)
    /// Nil means “Not answered” and clears it.
    case alcohol(MyData.Alcohol?)
    case lpaUnit(String)
    /// The day is YYYY-MM-DD.
    case add(metric: String, value: Double, day: String)
    /// A FHIR correction, never a removal. Use the stored unit for a lab value.
    case correct(id: String, value: Double)
    /// Use the unit the row is stored in.
    case labCorrect(id: String, value: Double)
    /// Use the unit the sheet showed and a YYYY-MM-DD day.
    case labAdd(series: String, value: Double, day: String, unit: String)
    case labAddName(name: String, value: Double, day: String, unit: String)
    case appleHealth([HealthSample])
    /// Pass Health Records lab results as they came.
    case healthRecords([HealthRecord])
    case form(FormEdit)
    case screeningTest(screening: String, method: String, date: String, result: String?)
    /// A nil id means a derived entry.
    case screeningTestCorrect(id: String?, screening: String, method: String, date: String, result: String?)
    case screeningTestRetract(screening: String, id: String?)
    /// Pass the server's proposals as received and the phone's local day.
    /// On Save, pass back the preview's own `seen` token unchanged (nil if none).
    case chatEdits(part: ChatEditPart, edits: OpaqueJSON, today: String, seen: OpaqueJSON? = nil)
    /// Pass the engine's own edit back as it came.
    case engineEdit(OpaqueJSON)

    enum ChatEditPart: String {
        /// Saved at once, with Undo.
        case medications
        /// Values, height and sex are saved only on Save.
        case review
    }

    static func birthYear(_ year: Int, storedMonth: Int?, now: Date) -> RecordEdit {
        let latest = DayText.latestBirthMonth(year: year, now: now)
        guard let storedMonth, storedMonth > latest, storedMonth <= 12 else { return .profile(birthYear: year) }
        return .profile(birthYear: year, birthMonth: latest)
    }

    func encode(to encoder: Encoder) throws {
        switch self {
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
    var text: String { "\(feet) ft \(inches) in" }
}

