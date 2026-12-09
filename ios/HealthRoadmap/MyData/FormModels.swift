import Foundation

/// The medication and screening questions, as the engine describes them
/// (US-25 AC8). Each one is health-core's (`medication-form.ts`, `input-form.ts`), the web form's own,
/// so the words, options and hints are never typed in Swift. The app renders
/// a section, sends back the answer, and the engine decides what is written.
struct FormSection: Decodable, Identifiable, Equatable {
    let id: String
    let title: String
    /// The lead paragraph: the web form's description under the card's title.
    let intro: String
    let groups: [FormGroup]
}

/// A block of questions under one heading (Colorectal, Lung…); untitled for a single drug.
struct FormGroup: Decodable, Identifiable, Equatable {
    let id: String
    let title: String
    /// Guidance lines, such as the age notes on screening.
    let notes: [String]
    let fields: [FormField]
}

struct FormOption: Decodable, Hashable {
    let value: String
    let label: String
    /// Shown only while it is the recorded value ("Not recorded", "Other (recorded)"); never pickable.
    let disabled: Bool?
}

/// One question. The engine's `kind` picks the control.
enum FormField: Decodable, Identifiable, Equatable {
    case choice(key: String, label: String, hint: String?, options: [FormOption], value: String)
    /// A month, YYYY-MM, past or future; never before `min` when set (US-07 AC1j: colorectal's follow-up date).
    case month(key: String, label: String, value: String, future: Bool, min: String?)
    case number(key: String, label: String, hint: String?, value: String)
    /// A dated value kept as a core lab value (PSA).
    case measurement(metric: String, label: String, hint: String?)

    var id: String {
        switch self {
        case .choice(let key, _, _, _, _), .month(let key, _, _, _, _), .number(let key, _, _, _): key
        case .measurement(let metric, _, _): "measurement:\(metric)"
        }
    }

    /// The key its answer and the plan's suggestions on it go by: a dated value's metric.
    var key: String {
        switch self {
        case .choice(let key, _, _, _, _), .month(let key, _, _, _, _), .number(let key, _, _, _): key
        case .measurement(let metric, _, _): metric
        }
    }

    private enum Key: String, CodingKey { case kind, key, label, hint, options, value, when, min, metric }

    init(from decoder: Decoder) throws {
        let json = try decoder.container(keyedBy: Key.self)
        let label = try json.decode(String.self, forKey: .label)
        let hint = try json.decodeIfPresent(String.self, forKey: .hint)
        switch try json.decode(String.self, forKey: .kind) {
        case "choice":
            self = .choice(key: try json.decode(String.self, forKey: .key), label: label, hint: hint,
                           options: try json.decode([FormOption].self, forKey: .options), value: try json.decode(String.self, forKey: .value))
        case "month":
            self = .month(key: try json.decode(String.self, forKey: .key), label: label,
                          value: try json.decode(String.self, forKey: .value), future: try json.decode(String.self, forKey: .when) == "future",
                          min: try json.decodeIfPresent(String.self, forKey: .min))
        case "number":
            self = .number(key: try json.decode(String.self, forKey: .key), label: label, hint: hint, value: try json.decode(String.self, forKey: .value))
        default:
            self = .measurement(metric: try json.decode(String.self, forKey: .metric), label: label, hint: hint)
        }
    }
}

/// The supplements card (the web's renderSupplements).
struct SupplementsView: Decodable, Equatable {
    struct Row: Decodable, Identifiable, Equatable {
        let key: String
        let name: String
        let dose: Double?
        let unit: String?
        /// YYYY-MM-DD, the phone's own day
        let startedDay: String
        /// A stopped one's latest stop, YYYY-MM-DD; nil from an engine before it (US-73 AC10b).
        var stoppedDay: String?
        var id: String { key }

        /// "Since 6 Nov 2026", or for a stopped one "Stopped 6 Nov 2026" (US-73 AC10b).
        func dayLine(stopped: Bool) -> String {
            guard stopped else { return "Since \(DayText.short(startedDay))" }
            return stoppedDay.map { "Stopped \(DayText.short($0))" } ?? "Stopped"
        }
    }

    /// One the user could add: featured ones are the web's quick-add chips, starred in the add sheet.
    struct Choice: Decodable, Identifiable, Equatable {
        let key: String
        let name: String
        let featured: Bool
        let dose: Double?
        let unit: String?
        var id: String { key }
    }

    let active: [Row]
    let stopped: [Row]
    let choices: [Choice]
    /// The dose units a row offers.
    let units: [String]
    /// Names whose add would change nothing, each an active supplement's (health-core takenSupplementNames,
    /// US-06 AC29): the add sheet hides Add for them. Nil from an engine before it: Add shows as before.
    var takenNames: [String]?
}

/// The months a screening date may name, YYYY-MM, oldest first.
struct ScreeningMonths: Decodable, Equatable {
    let past: [String]
    let future: [String]
}

/// A blood test the add sheet's search finds (US-73 AC8, health-core labSearch): `kind` is
/// "core" or "catalogue"; `units` every unit it takes, the one it is stored in first.
struct LabSearchMatch: Decodable, Equatable {
    let name: String
    let key: String
    let kind: String
    let units: [String]
}

/// Every value recorded for one metric, newest first (US-25 AC9).
struct MetricHistory: Decodable, Equatable {
    struct Row: Decodable, Identifiable, Equatable {
        let id: String
        let value: String
        /// YYYY-MM-DD
        let day: String
        /// "active" or "entered-in-error"
        let status: String
        /// The value the plan uses now.
        let current: Bool
        /// This row corrected an earlier one.
        let correction: Bool
        /// A blood pressure's halves; nil for a missing half or another metric (AC17).
        var systolic: String? = nil
        var diastolic: String? = nil
        /// A blood pressure's half printed as a limit, as read ("< 125"), drawn hollow and off its
        /// line (US-12 AC20a, #922); nil for an exact half, or from an older engine.
        var systolicLimit: String? = nil
        var diastolicLimit: String? = nil
        /// A blood pressure's halves as stored, unrounded ("128" may be 128.4), which a correction
        /// sends for a half left as shown (US-03 AC14); nil for a missing half, or from an older engine.
        var systolicValue: Double? = nil
        var diastolicValue: Double? = nil
        /// A blood pressure's active row ids, sent back with a replace (AC17).
        var pairIds: [String]? = nil
        /// A lab result printed as a limit (US-12 AC20): its bound in the page's unit, where the
        /// chart plots it hollow, out of the line; `value` reads "< 2.0". Nil otherwise, or from an older engine.
        var bound: Double? = nil
        /// The plan's word on a current limit it cannot grade, shown instead of "Used in your plan".
        var note: String? = nil
        /// A lab test's row: the unit it was reported in, as displayed (US-25 AC25); nil otherwise.
        var unit: String? = nil
        /// A lab test's exact value, unrounded, for the chart (`value` is for reading); nil otherwise.
        var number: Double? = nil
        /// An eGFR series row's: "lab" or "calculated" (US-73 AC7); nil elsewhere, or from an older engine.
        var source: String? = nil

        var isActive: Bool { status == "active" }
    }

    let metric: String
    let label: String
    let unit: String
    let rows: [Row]
    /// A lab test reported in more than one unit: why the page draws no chart, in the web's words
    /// (US-21 AC3a); nil otherwise, or from an older engine.
    var unitsNote: String? = nil
    /// A worked-out series' target, as a row prints it: waist-to-height's "Normal <0.5" (US-73 AC7).
    var target: String? = nil
    /// The eGFR series only: the day and source ("lab" or "calculated") of the eGFR the plan
    /// uses now, a lab limit included; nil when the plan has none, or from an older engine.
    var plan: PlanEgfr? = nil
    /// The waist-to-height series only: its row's trend, oldest first, in the web's window (US-62 AC43).
    var trend: [Double]? = nil

    struct PlanEgfr: Decodable, Equatable {
        let day: String
        let source: String
    }
    /// The plan set the current value aside (outside the range it accepts), so it does not use it.
    let excluded: Bool
    /// The recorded medication changes this metric's chart marks, health-core's
    /// `medicationAnnotations` served by the engine (US-25 AC9b), read leniently so a bad
    /// over-the-air engine never blanks the page: missing (an older engine) or not a list
    /// reads as none, and a malformed marker is left out.
    private let markers: Lenient<[Lenient<MedicationMarker>]>?

    var medicationMarkers: [MedicationMarker] { markers?.value?.compactMap(\.value) ?? [] }

    struct MedicationMarker: Decodable, Identifiable, Equatable {
        let id: String
        /// YYYY-MM-DD, the phone's own day of the recorded change.
        let day: String
        /// "Recorded start: Atorvastatin 20mg"
        let label: String
    }
}

/// An answer to a form question, or a supplement change (`FormEdit` and the
/// supplement edit in ios/engine/my-data.ts).
enum FormEdit: Equatable {
    case medicationField(field: String, value: String)
    /// A medicine sheet's answer (Brad 2026-12-09): the class key, notTaking | taking | notTolerated, the medicine
    /// when taking, and the dose in mg or nil for "not sure".
    case medicine(key: String, status: String, drug: String?, dose: Double?)
    /// '' clears the answer.
    case screening(key: String, value: String)
    /// A supplement's current state; `stopped` is the soft stop, never a removal.
    case supplement(key: String, name: String, dose: Double?, unit: String?, stopped: Bool)
    /// A supplement typed by name; the engine makes its key.
    case customSupplement(name: String)

    /// The wire edit (Engine/Generated/EngineContract.swift), generated from ios/engine/contract.ts.
    var wire: EngineEdit {
        switch self {
        case .medicationField(let field, let value): .medicationField(field: field, value: value)
        case .medicine(let key, let status, let drug, let dose): .medicine(key: key, status: status, drug: drug, dose: dose)
        case .screening(let key, let value): .screening(key: key, value: value)
        case .supplement(let key, let name, let dose, let unit, let stopped):
            .supplement(supplementKey: key, supplementName: name, doseValue: dose, doseUnit: unit, status: stopped ? "stopped" : "active")
        case .customSupplement(let name): .customSupplement(name: name)
        }
    }
}
