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

    init(_ night: SleepNight, zone: TimeZone) {
        func minutes(_ time: TimeInterval?) -> Int? { time.flatMap { $0 > 0 ? Int(($0 / 60).rounded()) : nil } }
        asleep = minutes(night.asleep) ?? 0
        inBed = minutes(night.inBed)
        core = minutes(night.stages[.core])
        deep = minutes(night.stages[.deep])
        rem = minutes(night.stages[.rem])
        awake = minutes(night.stages[.awake])
        let instant = Date.ISO8601FormatStyle(timeZoneSeparator: .colon, timeZone: zone)
        start = night.start.formatted(instant)
        end = night.end.formatted(instant)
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

/// One measure read whole. A read that failed has none.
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
    static func read(_ store: any LiveHealthStore, _ history: LiveHistory, since saved: SavedDays, now: Date, calendar: Calendar) async throws -> [HealthDaysRead] {
        var reads: [HealthDaysRead] = []
        for metric in LiveMetric.allCases {
            do {
                reads.append(try await read(metric, store, history, after: saved.anchors[metric], now: now, calendar: calendar))
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                continue
            }
        }
        return reads
    }

    private static func read(_ metric: LiveMetric, _ store: any LiveHealthStore, _ history: LiveHistory, after saved: Data?, now: Date, calendar: Calendar) async throws -> HealthDaysRead {
        // The anchor comes before the days, so a sample that lands between the two is read again next time.
        var change = try await store.changes(metric, after: saved, from: saved == nil ? now.addingTimeInterval(-3600) : nil)
        var sawDeletion = saved != nil && !change.deleted.isEmpty
        while change.more, let next = change.anchor {
            change = try await store.changes(metric, after: next, from: nil)
            sawDeletion = sawDeletion || !change.deleted.isEmpty
        }
        return HealthDaysRead(metric: metric, days: try await days(metric, store, history, now: now, calendar: calendar), sawDeletion: sawDeletion, anchor: change.anchor)
    }

    private static func days(_ metric: LiveMetric, _ store: any LiveHealthStore, _ history: LiveHistory, now: Date, calendar: Calendar) async throws -> [String: HealthDayValue] {
        let zone = calendar.timeZone
        var days: [String: HealthDayValue] = [:]
        if metric == .sleep {
            // A nap after 6 pm belongs to tomorrow's night, which waits for its own day.
            for night in try await history.refreshNights(store, now: now, calendar: calendar) where night.hasSleep && night.day <= now {
                days[key(night.day, zone: zone)] = .sleep(HealthDaySleep(night, zone: zone))
            }
        } else {
            for point in try await history.refreshDays(store, metric, now: now, calendar: calendar) where point.start <= now {
                guard let value = point.value else { continue }
                days[key(point.start, zone: zone)] = .number(metric == .steps ? value.rounded() : value)
            }
        }
        return days
    }
}
