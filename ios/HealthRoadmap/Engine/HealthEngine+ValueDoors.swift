import Foundation

extension HealthEngine {
    enum RemoveValueRequest: Sendable {
        /// `dates` maps each history day to the date its row shows.
        case offer(choicesJson: String, metric: String, series: String?, dates: [String: String])
        case remove(ids: [String], target: String, erase: String, epoch: Int)

        fileprivate struct Wire: Encodable {
            let kind, record, deviceId, now: String
            var choicesJson, metric, series: String?
            var dates: [String: String]?
            var ids: [String]?
            var target, erase: String?
            var epoch: Int?
        }
    }

    /// Stamped on the engine's queue as it answers to order cloud records against session updates.
    /// Nil if the engine has no such door.
    func removeValue(_ request: RemoveValueRequest, record: String, deviceId: String) throws -> (answer: RemoveValueAnswer, order: Int)? {
        let now = Date.now.formatted(Self.iso)
        let wire = switch request {
        case .offer(let choices, let metric, let series, let dates):
            RemoveValueRequest.Wire(kind: "offer", record: record, deviceId: deviceId, now: now, choicesJson: choices, metric: metric, series: series, dates: dates)
        case .remove(let ids, let target, let erase, let epoch):
            RemoveValueRequest.Wire(kind: "remove", record: record, deviceId: deviceId, now: now, ids: ids, target: target, erase: erase, epoch: epoch)
        }
        guard let text = try doorRemoveValueJson(request: String(decoding: JSONEncoder().encode(wire), as: UTF8.self)) else { return nil }
        return (try Self.readRemoveValueJson(text), stamp())
    }

    /// Nil when the number fits its own unit, fits neither, or the engine has no such door.
    func otherUnit(metric: String, typed: String, unit: String) throws -> OtherUnitOffer? {
        try doorOtherUnitJson(metric: metric, typed: TypedNumber.asciiDigits(typed), unit: unit).flatMap(Self.readOtherUnitJson)
    }
}
