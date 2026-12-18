import Foundation

/// The optional door `moveTestJson` (ios/engine/move-test-door.ts, US-04 AC10, AC11): which rows can
/// move, a preview of the whole test, and the move itself, with the web's rules and words. Only text
/// crosses here; RecordStore+MoveTest.swift decides what is asked and what is shown.
extension HealthEngine {
    /// One ask, as the door's request schema reads it: a field left nil is left out.
    struct MoveTestRequest: Encodable, Equatable, Sendable {
        enum Kind: String, Encodable, Sendable { case eligible, preview, move }
        let kind: Kind
        /// The record on screen. A cloud move ignores it and uses the open session's.
        let record: String
        let deviceId: String
        let now: String
        /// The per-test units, Lp(a)'s unit and the record's units the screen showed.
        let choicesJson: String
        let units: String
        let lpaUnit: String
        var from: String?
        var to: String?
        /// The moving rows the preview named, and each clash's answer by the held row's id.
        var expectedIds: [String]?
        var keep: [String: String]?
        var target: String?
        var erase: String?
        var epoch: Int?
    }

    /// The door's answer and the engine's stamp, taken on its queue as it answers (`stamp`), so a cloud
    /// record it hands over is ordered against the session's news. Nil from an engine without the door.
    func moveTest(_ request: MoveTestRequest) throws -> (answer: MoveTestAnswer, order: Int)? {
        let json = String(decoding: try JSONEncoder().encode(request), as: UTF8.self)
        guard let text = try doorMoveTestJson(request: json) else { return nil }
        return (try Self.readMoveTestJson(text), stamp())
    }
}
