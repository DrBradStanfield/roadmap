import CryptoKit
import XCTest
@testable import HealthRoadmap

final class HealthSyncTableTests: XCTestCase {
    private typealias Sync = AppleHealthSync
    private typealias Row = [String: Any]
    private typealias Fields = TableFields
    private typealias Unknown = TableFields.Unknown
    private let portedCases = 140
    /// Check the port against each changed case before updating this pin.
    static let tableSHA256 = "f3674bebfca54322501d19c1b5b35314d12d59ee5d3784fc13ae4fe595992c96"

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "health-sync-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the port against each changed case, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    private func outcome(_ value: Any) throws -> Sync.Outcome {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "notYet": return try row.done(.notYet)
        case "upToDate": return try row.done(.upToDate(row.date("at")))
        case "notAllowed": return try row.done(.notAllowed)
        case "waitingForUnlock": return try row.done(.waitingForUnlock)
        case "failed": return try row.done(.failed(row.get("message")))
        case let kind: throw Unknown.name("outcome \(kind)")
        }
    }

    private func state(_ value: Any) throws -> Sync.Run {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "unavailable": return try row.done(.unavailable)
        case "disconnected": return try row.done(.disconnected)
        case "idle": return try row.done(.idle(outcome(row.get("outcome"))))
        case "running": return try row.done(.running(queued: row.get("queued")))
        case "stopping": return try row.done(.stopping)
        case let kind: throw Unknown.name("state \(kind)")
        }
    }

    private func end(_ value: Any) throws -> Sync.PassEnd {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "done": return try row.done(.done(outcome(row.get("outcome"))))
        case "moved": return try row.done(.moved)
        case "locked": return try row.done(.locked)
        case "failed": return try row.done(.failed(row.get("message")))
        case let kind: throw Unknown.name("end \(kind)")
        }
    }

    private func event(_ value: Any) throws -> Sync.RunEvent {
        let row = try Fields(value)
        switch try row.get("type", as: String.self) {
        case "trigger": return try row.done(.trigger(connected: row.get("connected")))
        case "passEnded": return try row.done(.passEnded(end(row.get("end"))))
        case "gateClosed": return try row.done(.gateClosed)
        case "disconnect": return try row.done(.disconnect(wasConnected: row.get("wasConnected")))
        case "connectFailed": return try row.done(.connectFailed(row.get("message")))
        case let type: throw Unknown.name("event \(type)")
        }
    }

    private func effect(_ value: Any) throws -> Sync.RunEffect {
        let row = try Fields(value)
        switch try row.get("type", as: String.self) {
        case "pass": return try row.done(.pass)
        case "wait": return try row.done(.wait)
        case "release": return try row.done(.release)
        case let type: throw Unknown.name("effect \(type)")
        }
    }

    private func erase(_ value: Any) throws -> EraseSeen {
        let row = try Fields(value)
        return try row.done(EraseSeen(epoch: row.get("epoch"), source: row.get("source")))
    }

    private func gate(_ name: String) throws -> EraseGate {
        switch name {
        case "keep": return .keep
        case "disconnect": return .disconnect
        case "adopt": return .adopt
        default: throw Unknown.name("gate \(name)")
        }
    }

    private func owed(_ value: Any) throws -> Owed {
        let row = try Fields(value)
        let result = try row.done(Owed(ids: row.get("ids"), failedPays: row.get("failedPays")))
        XCTAssertEqual(result.failedPays, try row.get("failedPays"))
        return result
    }

    func testEveryCaseOfTheSharedTable_US72_AC23() throws {
        let table = try table()
        let cases = try XCTUnwrap(table["cases"] as? [Row])
        let states = try XCTUnwrap(table["states"] as? Row).mapValues(state)
        let events = try XCTUnwrap(table["events"] as? Row).mapValues(event)
        XCTAssertEqual(cases.count, states.count * events.count)
        XCTAssertEqual(cases.count, portedCases)
        XCTAssertEqual(Set(cases.map { "\($0["state"] ?? "")+\($0["event"] ?? "")" }).count, cases.count)
        for value in cases {
            let row = try Fields(value)
            let from = try row.get("state", as: String.self), on = try row.get("event", as: String.self), name = "\(from) + \(on)"
            let (next, action) = Sync.Run.transition(try XCTUnwrap(states[from], name), try XCTUnwrap(events[on], name))
            XCTAssertEqual(next, try state(row.get("next")), name)
            XCTAssertEqual(action.map { [$0] } ?? [], try row.get("effects", as: [Any].self).map(effect), name)
            XCTAssertEqual(next.passing, try row.get("passing"), name)
            try row.done(())
        }

        let gates = try XCTUnwrap(table["gates"] as? [Row])
        XCTAssertEqual(gates.count, 18)
        for value in gates {
            let row = try Fields(value)
            let record = try erase(row.get("record"))
            let decision = try EraseGate.decide(connected: row.get("connected"), seen: row.orNull("seen", erase),
                                                recordErase: record.epoch, recordSource: record.source)
            XCTAssertEqual(decision, try gate(row.get("decision")))
            try row.done(())
        }

        let lists = try XCTUnwrap(table["owed"] as? [Row])
        XCTAssertEqual(lists.count, 63)
        for value in lists {
            let row = try Fields(value)
            let from = try owed(row.get("from")), batch = try row.get("batch", as: [String: Int64].self)
            XCTAssertEqual(from.showsFooter, try row.get("footer"))
            XCTAssertEqual(from.owingWritten(batch), try owed(row.get("written")))
            XCTAssertEqual(from.paying(batch), try owed(row.get("paid")))
            let saves = try row.get("saves", as: [Row].self)
            XCTAssertEqual(saves.count, batch.count)
            for save in saves {
                let fields = try Fields(save)
                let next = try from.owing(fields.get("version"), for: fields.get("id"))
                XCTAssertEqual(next, try owed(fields.get("next")))
                try fields.done(())
            }
            try row.done(())
        }
    }
}
