import Foundation

/// My health's rows and forms (US-25 AC5, US-73), as the engine writes it
/// (`MyData` in ios/engine/my-data.ts). Values are already in the user's units.
struct MyData: Decodable {
    struct Profile: Decodable {
        /// "male" or "female"
        let sex: String?
        let birthYear: Int?
        let birthMonth: Int?
        /// Height in the user's units, formatted by the engine.
        let height: String?
        let heightUnit: String
        /// A US height in feet and inches, by health-core's `cmToFeetInches`; nil in metric (AC17).
        let feetInches: FeetInches?
        /// The height as the web prints it, 5'10" or 178 cm (health-core formatHeightDisplay, US-25 AC45);
        /// nil with no height or from an engine before it.
        var heightText: String? = nil
        /// "Do you drink alcohol?" (US-60); nil when not answered, from an older engine, or
        /// unreadable. Read leniently, so a value this app does not know never hides My health.
        var alcohol: Lenient<Alcohol>? = nil
    }

    /// The answer to "Do you drink alcohol?" (US-60), as the record stores it.
    enum Alcohol: String, Decodable, Sendable, CaseIterable {
        case noDrinking = "none"
        case drinks

        var label: String { self == .noDrinking ? "I don't drink" : "I drink" }
    }

    /// A US height, whole feet and inches: generated (HeightFeetInches, Engine/Generated).
    typealias FeetInches = HeightFeetInches

    /// "female" or "male" as the screens write it.
    static func sexLabel(_ sex: String) -> String { sex == "female" ? "Female" : "Male" }

    /// The Vitals row that pairs systolic and diastolic (ios/engine/blood-pressure.ts).
    static let bloodPressure = "blood_pressure"

    /// One metric's row: the current value, if there is one, plain: no grade or target (the record profile, US-77).
    struct Row: Decodable, Identifiable, Hashable {
        struct Latest: Decodable, Hashable {
            /// The row id a correction names.
            let id: String
            let value: String
            /// YYYY-MM-DD
            let day: String
        }

        let metric: String
        let label: String
        let unit: String
        let latest: Latest?
        /// The newest days' values, oldest first, in the user's units (AC17d); nil from an older engine.
        let trend: [Double]?
        /// Whether this test has its own Metric/US choice (AC17e); nil from an older engine.
        let switchable: Bool?
        /// The line the value is read against: a core row's reference range or target, as the web prints it
        /// ("Normal <39", US-77 AC7), or a lab test's printed range ("Ref 3.5–5.0"); nil when there is none.
        var target: String? = nil
        /// The value before the latest, in the same units, shown in brackets (US-62 AC8); nil
        /// with one reading, or from an older engine.
        var previous: String? = nil

        /// "lab" on a lab test's row (US-25 AC25): its page, history and adds are the lab test's,
        /// whatever its name ("Weight" filed as a lab test is no core weight). Nil on a core row.
        var series: String? = nil

        /// Distinct for a lab test named like a core metric: "lab:weight" beside "weight".
        var id: String { series.map { "\($0):\(metric)" } ?? metric }
    }

    /// "si" (metric) or "conventional" (US)
    let unitSystem: String
    /// Lp(a)'s unit, "nmol/L", "mg/dL" or "mg/L": the record's choice, as the web's control
    /// (US-05 AC2); nil from an older engine.
    let lpaUnit: String?
    /// The record's erase count; nil from an engine older than US-54 AC7.
    let eraseEpoch: Int?
    /// US-65: how many entries the engine could not read and kept unchanged, as one line;
    /// nil when there are none, or from an older engine.
    var unreadableNote: String? = nil
    let profile: Profile
    let vitals: [Row]
    let bloodTests: [Row]
    // US-25 AC8: health-core's form questions (FormModels.swift).
    let psa: Row
    /// The lab tests beyond the core ones, one row per series, as the web's Blood tests rows list
    /// them (US-62 AC8): `metric` is the series key; nil from an older engine.
    var labTests: [Row]? = nil
    let medications: [FormSection]
    /// The record's medicines as class rows, one sheet each (health-core record-medicine-rows.ts, Brad 2026-12-09);
    /// nil from an older engine. Read leniently: rows Swift cannot read show none, never a blank My health.
    var medicines: Lenient<[MedicineRow]>? = nil
    /// The eGFR row as main draws it under creatinine: the engine's newest eGFR, lab or calculated, plain; nil without
    /// one, or from an older engine. Read leniently.
    var egfr: Lenient<EgfrRow>? = nil
    /// Each screening's tests, newest first (health-core screening-history.ts); nil from an older engine. Read leniently.
    var screeningHistory: Lenient<[String: [ScreeningHistoryEntry]]>? = nil
    /// Each screening's result answers (health-core screening-rules.ts), so a new test is written once, on Save. Read leniently.
    var screeningResults: Lenient<[String: [FormOption]]>? = nil
    /// Each result question's words (health-core input-form.ts), the result step's heading before the form asks it. Read leniently.
    var screeningResultQuestions: Lenient<[String: String]>? = nil
    let screenings: [FormSection]
    /// Why there are no screening questions; nil when there are.
    let screeningNote: String?
    let supplements: SupplementsView
    let months: ScreeningMonths
    /// The VO2 max bands' row for the person's sex and age today (US-56 AC8); nil from an older
    /// engine, without sex or birth year, or outside 20 to 89. Read leniently.
    let vo2Bands: Lenient<Vo2MaxBands>?
    /// Each metric's input range by unit ("si", "conventional", Lp(a)'s own), what a typed
    /// "1,234" is read against (US-02 AC7); nil from an older engine. Read leniently.
    let inputRanges: Lenient<[String: [String: InputRange]]>?
    /// The letters and scan results listed at the foot of My health (US-73 AC12); nil from an
    /// older engine, which lists none. Read leniently, so a bad list never blanks My health.
    var documents: Lenient<Documents>? = nil

    /// The engine's `documentShelf` (ios/engine/documents.ts): scan results, then letters and
    /// every other document, each newest first; never a lab report's archive row.
    /// Read row by row: a row this app cannot read drops only itself (review R1).
    struct Documents: Decodable, Sendable {
        let scans: [Document]
        let others: [Document]
        var isEmpty: Bool { scans.isEmpty && others.isEmpty }

        private enum CodingKeys: String, CodingKey { case scans, others }

        init(from decoder: Decoder) throws {
            let list = try decoder.container(keyedBy: CodingKeys.self)
            scans = (try? list.decode([Lenient<Document>].self, forKey: .scans))?.compactMap(\.value) ?? []
            others = (try? list.decode([Lenient<Document>].self, forKey: .others))?.compactMap(\.value) ?? []
        }
    }

    struct Document: Decodable, Sendable, Identifiable, Hashable {
        struct Original: Decodable, Sendable, Hashable {
            /// The file's name in the cloud, "2026-09-14 Cardiology follow-up.pdf".
            let name: String
            let mimeType: String
            /// The name Quick Look may open it under, or nil when it may not open: health-core's
            /// one rule (file-kinds.ts originalPreview, US-14 AC14). Nil from an older engine too.
            var previewName: String? = nil
        }

        let id: String
        let title: String
        /// "Clinic Letter", as the web's badge says it.
        let typeLabel: String
        /// YYYY-MM-DD; nil when the document gave none.
        let day: String?
        /// The extracted markdown.
        let content: String
        /// That markdown as the engine's blocks (US-14 AC17); nil from an older engine.
        var blocks: SentBlocks? = nil
        let sourceFileName: String?
        /// The original in the person's cloud; nil for a text-only row.
        let original: Original?

        /// The day as the row shows it, kept on one line (at large text "14 / Sep 2026" broke
        /// mid-date), or the web's "Date unknown".
        var dayText: String { day.map { DayText.short($0).replacingOccurrences(of: " ", with: "\u{00A0}") } ?? "Date unknown" }
    }

    struct InputRange: Decodable, Sendable {
        let min: Double
        let max: Double
        /// The bottom itself is refused ("Must be above 0 mmol/L").
        var minExclusive: Bool? = nil
        /// The engine's words for a typed number past the top or the bottom (US-02 AC19); nil
        /// where it refuses none there, or from an older engine.
        var above: String? = nil
        var below: String? = nil

        var bounds: ClosedRange<Double> { min...max }

        /// health-core's `rangeFault`, in the engine's words: nil inside the range, or without words.
        func refusal(_ number: Double) -> String? {
            if minExclusive == true ? number <= min : number < min { return below }
            return number > max ? above : nil
        }
    }

    /// The range a value typed for `metric` in `unit` is read against; nil when unknown.
    func inputRange(_ metric: String, _ unit: String) -> InputRange? {
        inputRanges?.value?[metric]?[unit].flatMap { $0.min <= $0.max ? $0 : nil }
    }
}

/// The eGFR row's data (my-data-forms.ts EgfrRow): a plain number, its source ("lab" or "calculated"), no stage word.
struct EgfrRow: Decodable, Hashable, Sendable {
    let value: String
    let unit: String
    let day: String
    let source: String
    let previous: String?
    let trend: [Double]
}

/// One screening test as the engine's history gives it; `derived` is the record's current answers no history row holds.
struct ScreeningHistoryEntry: Decodable, Hashable, Sendable {
    let id: String?
    let method: String
    let methodLabel: String
    let date: String
    let dateLabel: String
    let result: String?
    let resultLabel: String?
    let derived: Bool
    /// True on the record's current test, the one the plan uses; nil from an engine before the mark.
    var current: Bool? = nil

    var test: ScreeningTest { ScreeningTest(method: method, date: date, result: result ?? "") }
}

extension Array where Element == ScreeningHistoryEntry {
    /// The sheet's "Latest test" (the entry the engine marks current; with no mark at all, an older engine, the first)
    /// and its "Past tests" (the others, newest first) (US-77 AC10).
    var latestAndPast: (latest: ScreeningTest?, past: [ScreeningTest]) {
        let marked = contains { $0.current != nil }
        let latest = marked ? first { $0.current == true } : first
        return (latest?.test, filter { $0 != latest }.map(\.test))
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

    /// One medicine a class can hold: its stored value, its name as the repo lists it, its doses in mg.
    struct MedicineChoice: Decodable, Hashable, Sendable, Identifiable {
        let value: String
        let label: String
        let doses: [Double]
        var id: String { value }
    }

    /// One medicine class row (record-medicine-rows.ts MedicineRow).
    struct MedicineRow: Decodable, Hashable, Sendable, Identifiable {
        let key: String
        /// "cholesterol" or "weight".
        let topic: String
        let label: String
        let status: MedicineStatus?
        /// What the row shows at its end; nil reads "Add".
        let summary: String?
        let drug: String?
        let dose: Double?
        let choices: [MedicineChoice]
        /// Whether a typed ("Other") dose can be saved.
        let typedDose: Bool
        var id: String { key }
    }

    /// The medicine rows for one topic.
    func medicineRows(_ topic: String) -> [MedicineRow] { (medicines?.value ?? []).filter { $0.topic == topic } }
}

/// The guides by key, read leniently (US-58 AC3): a malformed guide is left out, and a
/// malformed map reads as none, so a bad over-the-air guide never blanks My health.
struct MetricGuides: Decodable {
    private let byKey: [String: MetricGuide]

    init(_ byKey: [String: MetricGuide]) { self.byKey = byKey }

    init(from decoder: Decoder) throws {
        guard let json = try? decoder.container(keyedBy: AnyKey.self) else { byKey = [:]; return }
        var read: [String: MetricGuide] = [:]
        for key in json.allKeys {
            if let guide = try? json.decode(MetricGuide.self, forKey: key) { read[key.stringValue] = guide }
        }
        byKey = read
    }

    subscript(key: String) -> MetricGuide? { byKey[key] }
    var keys: Set<String> { Set(byKey.keys) }

    private struct AnyKey: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init?(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { nil }
    }
}

/// One "about this measure" guide (US-58): health-core's METRIC_GUIDES, served by the engine,
/// so the words are never typed in Swift.
struct MetricGuide: Decodable {
    struct HowTo: Decodable {
        /// "How to measure", "How to prepare" or "How it works and side effects".
        let heading: String
        let points: [String]
    }

    let title: String
    let whatItIs: String
    let whyItMatters: String
    let howTo: HowTo
    /// evidence.ts's own references, each a DOI or stable URL.
    let sources: [Suggestion.Reference]

    /// A source's link: https only (US-58 AC4); any other scheme shows as plain text.
    static func link(_ source: Suggestion.Reference) -> URL? {
        source.url.scheme?.lowercased() == "https" ? source.url : nil
    }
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
