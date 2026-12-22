import Foundation

/// The time zones this phone was in, and since when (US-81 AC1): a sample's day is set by the zone then in force, so
/// travel never moves a saved day. No health value.
struct HealthZones: Codable, Equatable, Sendable {
    private struct Entry: Codable, Equatable, Sendable {
        let from: Date
        let zone: String
    }

    /// Never empty. The first entry also covers all time before it.
    private var entries: [Entry]

    init(_ zone: TimeZone, at instant: Date) {
        entries = [Entry(from: instant, zone: zone.identifier)]
    }

    mutating func note(_ zone: TimeZone, at instant: Date) {
        guard let last = entries.last, last.zone != zone.identifier else { return }
        entries.append(Entry(from: max(instant, last.from), zone: zone.identifier))
    }

    func calendar(at instant: Date) -> Calendar {
        Self.calendar(entries.last { $0.from <= instant } ?? entries[0])
    }

    func key(_ instant: Date) -> String {
        HealthDays.key(instant, zone: calendar(at: instant).timeZone)
    }

    /// `start` to `end`, cut where the zone changed.
    func stretches(from start: Date, to end: Date) -> [(from: Date, to: Date, calendar: Calendar)] {
        entries.indices.compactMap { index in
            let from = index == 0 ? start : max(start, entries[index].from)
            let to = index + 1 < entries.count ? min(end, entries[index + 1].from) : end
            return from < to ? (from, to, Self.calendar(entries[index])) : nil
        }
    }

    private static func calendar(_ entry: Entry) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: entry.zone) ?? .gmt
        return calendar
    }
}
