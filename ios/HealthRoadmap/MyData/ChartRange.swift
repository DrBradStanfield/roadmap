import Foundation

/// Days are midnight UTC of the record's YYYY-MM-DD (`DayText.date`).
enum ChartRange: String, CaseIterable, Identifiable {
    // Keep narrowest first so opening(for:) picks the shortest range that fits.
    case week = "W", month = "M", sixMonths = "6M", year = "Y"

    var id: String { rawValue }

    var spoken: String {
        switch self {
        case .week: "Week"
        case .month: "Month"
        case .sixMonths: "Six months"
        case .year: "Year"
        }
    }

    /// Every range ends on the newest value.
    func start(ending last: Date) -> Date {
        let (unit, value): (Calendar.Component, Int) = switch self {
        case .week: (.day, -6)
        case .month: (.month, -1)
        case .sixMonths: (.month, -6)
        case .year: (.year, -1)
        }
        return DayText.utc.date(byAdding: unit, value: value, to: last) ?? last
    }

    static func opening(for days: [Date]) -> ChartRange {
        guard let first = days.min(), let last = days.max() else { return .year }
        return allCases.first { $0.start(ending: last) <= first } ?? .year
    }

    /// Near either visible edge, hide only the clipped label. The tick and grid line still draw.
    static func labels(_ date: Date, from start: Date, length: TimeInterval) -> Bool {
        let margin = length * 0.06
        return date >= start.addingTimeInterval(margin) && date <= start.addingTimeInterval(length - margin)
    }

    static func nearest<Item>(to date: Date, in items: [Item], by key: KeyPath<Item, Date>) -> Item? {
        items.min { abs($0[keyPath: key].timeIntervalSince(date)) < abs($1[keyPath: key].timeIntervalSince(date)) }
    }
}
