import Foundation

extension FormSection: Identifiable {}
extension FormGroup: Identifiable {}

extension FormField {
    static func month(key: String, label: String, value: String, future: Bool, min: String?) -> Self {
        .month(key: key, label: label, value: value, when: future ? "future" : "past", min: min)
    }

    /// Two unknown fields of one kind stay apart by position.
    func id(at index: Int) -> String {
        switch self {
        case .measurement(let metric, _): "measurement:\(metric)"
        case .unknown(let kind): "other:\(kind):\(index)"
        default: key
        }
    }

    /// The key for the answer and the plan's suggestions.
    var key: String {
        switch self {
        case .choice(let key, _, _, _), .month(let key, _, _, _, _), .number(let key, _, _, _): key
        case .measurement(let metric, _): metric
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

    func dayLine(stopped: Bool) -> String {
        guard stopped else { return "Since \(DayText.short(startedDay))" }
        return stoppedDay.map { "Stopped \(DayText.short($0))" } ?? "Stopped"
    }
}

/// Values for one metric, newest first.
extension MetricHistory {
    typealias Row = MetricHistoryRow
    typealias MedicationMarker = HistoryMarker

    var medicationMarkers: [MedicationMarker] { markers?.value?.compactMap(\.value) ?? [] }
}

extension MetricHistoryRow: Identifiable {
    var isActive: Bool { status == "active" }
}

extension HistoryMarker: Identifiable {}

enum FormEdit: Equatable {
    case medicationField(field: String, value: String)
    /// The class key and status (notTaking, taking or notTolerated).
    /// When taking, supply the medicine and dose in mg or nil for "not sure".
    case medicine(key: String, status: String, drug: String?, dose: Double?)
    /// '' clears the answer.
    /// `seen` is the test drawn beside the question.
    case screening(key: String, value: String, seen: ScreeningSeen? = nil)
    /// `stopped` is a soft stop, never a removal.
    case supplement(key: String, name: String, dose: Double?, unit: String?, stopped: Bool)
    case customSupplement(name: String)

    var wire: EngineEdit {
        switch self {
        case .medicationField(let field, let value): .medicationField(field: field, value: value)
        case .medicine(let key, let status, let drug, let dose): .medicine(key: key, status: status, drug: drug, dose: dose)
        case .screening(let key, let value, let seen): .screening(key: key, value: value, seen: seen)
        case .supplement(let key, let name, let dose, let unit, let stopped):
            .supplement(supplementKey: key, supplementName: name, doseValue: dose, doseUnit: unit, status: stopped ? "stopped" : "active")
        case .customSupplement(let name): .customSupplement(name: name)
        }
    }
}
