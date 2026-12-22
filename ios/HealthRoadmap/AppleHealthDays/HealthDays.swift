import Foundation

/// One measure of one local day, as apple-health.json holds it (US-81 AC1).
enum HealthDayValue: Codable, Equatable, Sendable {
    case number(Double)
    case sleep(HealthDaySleep)

    init(from decoder: Decoder) throws {
        let json = try decoder.singleValueContainer()
        self = if let number = try? json.decode(Double.self) { .number(number) } else { .sleep(try json.decode(HealthDaySleep.self)) }
    }

    func encode(to encoder: Encoder) throws {
        var json = encoder.singleValueContainer()
        switch self {
        case .number(let number): try json.encode(number)
        case .sleep(let sleep): try json.encode(sleep)
        }
    }
}

/// Minutes, with the night's start and end.
struct HealthDaySleep: Codable, Equatable, Sendable {
    let asleep: Int
    let inBed, core, deep, rem, awake: Int?
    let start, end: String

    init(_ night: SleepNight, zones: HealthZones) {
        func minutes(_ time: TimeInterval?) -> Int? { time.flatMap { $0 > 0 ? Int(($0 / 60).rounded()) : nil } }
        asleep = minutes(night.asleep) ?? 0
        inBed = minutes(night.inBed)
        core = minutes(night.stages[.core])
        deep = minutes(night.stages[.deep])
        rem = minutes(night.stages[.rem])
        awake = minutes(night.stages[.awake])
        func instant(_ date: Date) -> String {
            date.formatted(Date.ISO8601FormatStyle(timeZoneSeparator: .colon, timeZone: zones.calendar(at: date).timeZone))
        }
        start = instant(night.start)
        end = instant(night.end)
    }
}

/// What the cloud file was last given: the days, and where each measure's HealthKit changes were read to.
struct SavedDays: Codable, Equatable, Sendable {
    static let current = 1
    var version = current
    var anchors: [LiveMetric: Data] = [:]
    var days: [LiveMetric: [String: HealthDayValue]] = [:]

    mutating func take(_ reads: [HealthDaysRead]) {
        for read in reads {
            anchors[read.metric] = read.anchor
            days[read.metric] = read.sawDeletion ? read.days : (days[read.metric] ?? [:]).merging(read.days) { $1 }
        }
    }
}

/// One measure's days: all of them after a deletion, else those that may have changed. A read that failed has none.
struct HealthDaysRead: Equatable, Sendable {
    let metric: LiveMetric
    let days: [String: HealthDayValue]
    /// HealthKit reported deleted samples since the last save.
    let sawDeletion: Bool
    let anchor: Data?
}

/// The readings one save sends.
struct HealthDaysChange: Encodable, Equatable, Sendable {
    struct Deleted: Encodable, Equatable, Sendable {
        let day: String
        let measure: LiveMetric
    }

    private(set) var days: [String: [LiveMetric: HealthDayValue]] = [:]
    private(set) var deleted: [Deleted] = []
    var isEmpty: Bool { days.isEmpty && deleted.isEmpty }

    init(_ reads: [HealthDaysRead], since saved: SavedDays) {
        for read in reads {
            let before = saved.days[read.metric] ?? [:]
            for (day, value) in read.days where before[day] != value { days[day, default: [:]][read.metric] = value }
            guard read.sawDeletion else { continue }
            deleted += before.keys.filter { read.days[$0] == nil }.sorted().map { Deleted(day: $0, measure: read.metric) }
        }
    }
}

enum HealthDays {
    static func key(_ day: Date, zone: TimeZone) -> String {
        day.formatted(Date.ISO8601FormatStyle(timeZone: zone).year().month().day())
    }

    /// Every measure that could be read, each finished. Throws only when the read was called off.
    @concurrent
    static func read(_ store: any LiveHealthStore, _ history: LiveHistory, since saved: SavedDays, now: Date, zones: HealthZones, phone: TimeZone) async throws -> [HealthDaysRead] {
        var reads: [HealthDaysRead] = []
        for metric in LiveMetric.allCases {
            do {
                reads.append(try await read(metric, store, history, since: saved, now: now, zones: zones, phone: phone))
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                continue
            }
        }
        return reads
    }

    private static func read(_ metric: LiveMetric, _ store: any LiveHealthStore, _ history: LiveHistory, since saved: SavedDays, now: Date, zones: HealthZones, phone: TimeZone) async throws -> HealthDaysRead {
        let before = saved.anchors[metric]
        // The anchor comes before the days, so a sample that lands between the two is read again next time.
        var change = try await store.changes(metric, after: before, from: before == nil ? now.addingTimeInterval(-3600) : nil)
        var (added, sawDeletion) = (change.added, before != nil && !change.deleted.isEmpty)
        while change.more, let next = change.anchor {
            change = try await store.changes(metric, after: next, from: nil)
            added += change.added
            sawDeletion = sawDeletion || !change.deleted.isEmpty
        }
        let days: [String: HealthDayValue] = if metric == .sleep {
            nights(try await history.refreshSleep(store), now: now, zones: zones)
        } else if before == nil || sawDeletion {
            try await wholeHistory(metric, store, now: now, zones: zones, phone: phone)
        } else if let first = added.min() {
            try await recent(metric, store, since: first, now: now, zones: zones, phone: phone)
        } else {
            [:]
        }
        return HealthDaysRead(metric: metric, days: days, sawDeletion: sawDeletion, anchor: change.anchor)
    }

    private static func wholeHistory(_ metric: LiveMetric, _ store: any LiveHealthStore, now: Date, zones: HealthZones, phone: TimeZone) async throws -> [String: HealthDayValue] {
        guard let first = try await store.earliest(metric) else { return [:] }
        return try await days(metric, store, from: max(first, LiveHistory.floor), to: now, zones: zones, phone: phone)
    }

    /// The days from two before `first`, read from three days earlier still: after a flight west the same date comes
    /// round again, so the earliest date read may be only part of itself and is left out.
    private static func recent(_ metric: LiveMetric, _ store: any LiveHealthStore, since first: Date, now: Date, zones: HealthZones, phone: TimeZone) async throws -> [String: HealthDayValue] {
        let day: TimeInterval = 86_400
        let oldest = zones.key(max(first, LiveHistory.floor).addingTimeInterval(-2 * day))
        let from = max(first.addingTimeInterval(-5 * day), LiveHistory.floor)
        return try await days(metric, store, from: from, to: now, zones: zones, phone: phone).filter { $0.key >= oldest }
    }

    /// A date read in two pieces adds its steps, and takes the mean of its two averages.
    private static func days(_ metric: LiveMetric, _ store: any LiveHealthStore, from start: Date, to end: Date, zones: HealthZones, phone: TimeZone) async throws -> [String: HealthDayValue] {
        var parts: [String: [Double]] = [:]
        for piece in zones.pieces(from: start, to: end, phone: phone) {
            for point in try await store.days(metric, from: piece.from, to: piece.to, anchor: piece.anchor) {
                guard let value = point.value else { continue }
                parts[key(max(point.start, piece.from), zone: piece.zone), default: []].append(value)
            }
        }
        return parts.mapValues { values in
            let total = values.reduce(0, +)
            return .number(metric.aggregation == .sum ? total.rounded() : total / Double(values.count))
        }
    }

    private static func nights(_ segments: [SleepSegment], now: Date, zones: HealthZones) -> [String: HealthDayValue] {
        var nights: [String: (day: Date, segments: [SleepSegment])] = [:]
        for segment in segments where segment.end > segment.start {
            let calendar = zones.calendar(at: segment.start)
            let day = LiveMaths.nightDay(of: segment, calendar: calendar)
            // A nap after 6 pm belongs to tomorrow's night, which waits for its own day.
            guard day <= now else { continue }
            nights[key(day, zone: calendar.timeZone), default: (day, [])].segments.append(segment)
        }
        return nights.compactMapValues { day, segments in
            let night = LiveMaths.night(day, of: segments)
            return night.hasSleep ? .sleep(HealthDaySleep(night, zones: zones)) : nil
        }
    }
}
