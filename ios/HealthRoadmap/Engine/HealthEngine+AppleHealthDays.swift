import Foundation

/// The optional door `appleHealthDaysJson` (ios/engine/apple-health-days.ts, US-81): the person's own
/// apple-health.json in the open cloud.
protocol HealthDaysDoor: Sendable {
    /// Nil from an engine without the door.
    func healthDays(_ request: HealthDaysRequest) async throws -> AppleHealthDaysAnswer?
}

extension HealthEngine: HealthDaysDoor {
    func healthDays(_ request: HealthDaysRequest) async throws -> AppleHealthDaysAnswer? {
        guard let text = try await doorAppleHealthDaysJson(request: Self.json(request)) else { return nil }
        return try Self.readAppleHealthDaysJson(text)
    }

    /// Years of days take a while to encode: off the main thread and off the engine's queue.
    @concurrent
    private nonisolated static func json(_ request: HealthDaysRequest) async throws -> String {
        String(decoding: try JSONEncoder().encode(request), as: UTF8.self)
    }
}

enum HealthDaysRequest: Encodable, Equatable, Sendable {
    case status(erase: String)
    case turnOn(erase: String)
    case takeOver(erase: String, today: String)
    case save(erase: String, now: Date, HealthDaysChange)
    case turnOff(erase: String)
    case erase

    private enum Key: String, CodingKey { case kind, erase, today, now, readings }

    func encode(to encoder: Encoder) throws {
        var json = encoder.container(keyedBy: Key.self)
        func put(_ kind: String, _ erase: String?) throws {
            try json.encode(kind, forKey: .kind)
            try json.encodeIfPresent(erase, forKey: .erase)
        }
        switch self {
        case .status(let erase): try put("status", erase)
        case .turnOn(let erase): try put("turnOn", erase)
        case .takeOver(let erase, let today):
            try put("takeOver", erase)
            try json.encode(today, forKey: .today)
        case .save(let erase, let now, let change):
            try put("save", erase)
            try json.encode(now.formatted(HealthEngine.iso), forKey: .now)
            try json.encode(change, forKey: .readings)
        case .turnOff(let erase): try put("turnOff", erase)
        case .erase: try put("erase", nil)
        }
    }
}
