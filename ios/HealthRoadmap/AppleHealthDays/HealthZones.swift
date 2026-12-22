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

    /// A span one HealthKit query may read by day: one zone, and days counted from one of its midnights.
    struct Piece: Equatable {
        let from, to: Date
        let zone: TimeZone
        let anchor: Date
    }

    /// `start` to `end`, cut where the zone changed, then as `cut` needs.
    func pieces(from start: Date, to end: Date, phone: TimeZone) -> [Piece] {
        entries.indices.flatMap { index in
            let from = index == 0 ? start : max(start, entries[index].from)
            let to = index + 1 < entries.count ? min(end, entries[index + 1].from) : end
            return Self.cut(from: from, to: to, zone: Self.calendar(entries[index]).timeZone, phone: phone)
        }
    }

    /// HealthKit does not say whose days its interval steps by. In the phone's own zone one query is right either way;
    /// in another, a piece ends wherever either zone's clocks change, so inside it every day is 24 hours in both.
    static func cut(from: Date, to: Date, zone: TimeZone, phone: TimeZone) -> [Piece] {
        guard from < to else { return [] }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        if zone.identifier == phone.identifier { return [Piece(from: from, to: to, zone: zone, anchor: calendar.startOfDay(for: from))] }
        let changes = Set([zone, phone].flatMap { Self.changes($0, from: from, to: to) }).sorted()
        return zip([from] + changes, changes + [to]).map { start, end in
            Piece(from: start, to: end, zone: zone, anchor: firstMidnight(from: start, calendar))
        }
    }

    private static func changes(_ zone: TimeZone, from: Date, to: Date) -> [Date] {
        var changes: [Date] = []
        while let next = zone.nextDaylightSavingTimeTransition(after: changes.last ?? from), next < to { changes.append(next) }
        return changes
    }

    private static func firstMidnight(from start: Date, _ calendar: Calendar) -> Date {
        let day = calendar.startOfDay(for: start)
        return day == start ? day : calendar.date(byAdding: .day, value: 1, to: day).map(calendar.startOfDay) ?? day
    }

    private static func calendar(_ entry: Entry) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: entry.zone) ?? .gmt
        return calendar
    }
}
