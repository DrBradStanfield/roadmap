import Foundation

extension HealthEngine {
    struct MoveTestRequest: Encodable, Equatable, Sendable {
        enum Kind: String, Encodable, Sendable { case eligible, preview, move }
        let kind: Kind
        /// The record on screen. A cloud move uses the open session's record.
        let record: String
        let deviceId: String
        let now: String
        /// Use the per-test units, record units and Lp(a) unit the screen showed.
        let choicesJson: String
        let units: String
        let lpaUnit: String
        var from: String?
        var to: String?
        /// Moving row ids from the preview, and each clash's answer keyed by the held row's id.
        var expectedIds: [String]?
        var keep: [String: String]?
        var target: String?
        var erase: String?
        var epoch: Int?
    }

    /// Stamped on the engine's queue as it answers to order cloud records against session updates.
    /// Nil if the engine has no move-test door.
    func moveTest(_ request: MoveTestRequest) throws -> (answer: MoveTestAnswer, order: Int)? {
        let json = String(decoding: try JSONEncoder().encode(request), as: UTF8.self)
        guard let text = try doorMoveTestJson(request: json) else { return nil }
        return (try Self.readMoveTestJson(text), stamp())
    }
}
