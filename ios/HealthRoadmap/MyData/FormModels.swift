import Foundation

extension FormSection: Identifiable {}
extension FormGroup: Identifiable {}

extension FormField {
    static func month(key: String, label: String, value: String, future: Bool, min: String?) -> Self {
        .month(key: key, label: label, value: value, when: future ? "future" : "past", min: min)
    }

    /// Its id in a list: two fields of one kind this build does not know stay apart by place.
    func id(at index: Int) -> String {
        switch self {
        case .measurement(let metric, _, _): "measurement:\(metric)"
        case .unknown(let kind): "other:\(kind):\(index)"
        default: key
        }
    }

    /// The key its answer and the plan's suggestions on it go by: a dated value's metric.
    var key: String {
        switch self {
        case .choice(let key, _, _, _, _), .month(let key, _, _, _, _), .number(let key, _, _, _): key
        case .measurement(let metric, _, _): metric
        case .unknown(let kind): kind
        }
    }
}

extension Array where Element == FormField {
    var identified: [(id: String, field: FormField)] { enumerated().map { ($1.id(at: $0), $1) } }
}

extension SupplementsView {
    typealias Row = SupplementEntry
    typealias Choice = SupplementChoice
}

extension SupplementChoice: Identifiable {
    var id: String { key }
}

extension SupplementEntry: Identifiable {
    var id: String { key }

    /// "Since 6 Nov 2026", or for a stopped one "Stopped 6 Nov 2026" (US-73 AC10b).
    func dayLine(stopped: Bool) -> String {
        guard stopped else { return "Since \(DayText.short(startedDay))" }
        return stoppedDay.map { "Stopped \(DayText.short($0))" } ?? "Stopped"
    }
}

/// Every value recorded for one metric, newest first (US-25 AC9).
extension MetricHistory {
    typealias Row = MetricHistoryRow
    typealias PlanEgfr = HistoryEgfr
    typealias MedicationMarker = HistoryMarker

    /// Skip a malformed marker without losing the chart.
    var medicationMarkers: [MedicationMarker] { markers?.value?.compactMap(\.value) ?? [] }
}

extension MetricHistoryRow: Identifiable {
    var isActive: Bool { status == "active" }
}

extension HistoryMarker: Identifiable {}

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
