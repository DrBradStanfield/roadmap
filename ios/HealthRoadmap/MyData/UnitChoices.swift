import Foundation

// Per-test units apply to display and typed values. Never write these preferences to the record.
// Clear them when the master Metric/US switch changes.
struct UnitChoices: Equatable {
    private var byMetric: [String: String] = [:] {
        didSet { json = Self.encode(byMetric) }
    }
    private(set) var json = "{}"

    var isEmpty: Bool { byMetric.isEmpty }

    func system(for metric: String, record: String) -> String { byMetric[metric] ?? record }

    func setting(_ metric: String, to system: String?) -> UnitChoices {
        var next = self
        next.byMetric[metric] = system
        return next
    }

    private static func encode(_ byMetric: [String: String]) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: byMetric, options: .sortedKeys)) ?? Data("{}".utf8), as: UTF8.self)
    }

    private static let key = "unitChoices.v1"

    // Keep unknown metric keys. The engine decides which tests switch.
    static func saved(_ defaults: UserDefaults = .app) -> UnitChoices {
        var choices = UnitChoices()
        choices.byMetric = (defaults.dictionary(forKey: key) ?? [:]).compactMapValues { $0 as? String }
            .filter { ["si", "conventional"].contains($0.value) }
        return choices
    }

    func save(_ defaults: UserDefaults = .app) {
        if byMetric.isEmpty { defaults.removeObject(forKey: Self.key) } else { defaults.set(byMetric, forKey: Self.key) }
    }
}
