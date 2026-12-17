import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-16 AC2f, US-25 AC16d (untangle move 3): the phone's erase transition, `DataEraser.transition`,
/// answers every row of the web's erase table it has a twin for
/// (packages/health-core/src/__fixtures__/erase-machine-cases.json, generated from health-core's
/// erase-machine.ts `transition` by erase-machine-cases.test.ts and copied here by
/// ios/scripts/build-engine.mjs). The two machines own different things, so only part of the table
/// compares: the phone's owns the erase and the life of its words; the web's owns the erase and
/// which erase the screen shows.
///
/// Replayed, by one rule: every row whose event is `own-start`, `own-end` or `own-failed` (75 of 315),
/// from all 15 states. Each state is read by its `phase` alone: `idle` is `.idle`, `erasing` is
/// `.erasing`. The answer is read the same way: `erasing` is `.erasing`; `idle` with a `say-outcome`
/// is `.done` with the event's outcome, whose words must be the ones said; `idle` without one is `.idle`.
/// Each landed end runs again as `.notSent`, and each `erasing` row again from `.erasingClosed`
/// (expecting `.erasingClosed` or `.held`): native variants, not more table rows.
///
/// Not compared, even in those rows: every other field of the web's state (`read`, `shown`,
/// `shownBy`, `heard`, `reads`, `said`, `counted`, `pending`, `refused`) and every effect but
/// `say-outcome` (`forget`, `clear-drafts`, `read`, `reread-refused`). Eleven of the 75 rows also
/// ask the web for a re-read; the phone has no such effect here.
///
/// Outside the phone's machine (240 rows), and where the phone does that work instead:
/// - `loaded` (30): RecordStore.open awaits the first phone read; CloudSync opens the cloud.
/// - `arrived` (60), `read` (60): CloudSync's session news reaches `RecordStore.showCloud`
///   (RecordStore+Source.swift), which lands the record and counts erasures (`RecordStore.land`);
///   RootView.recordChanged waits while `DataEraser.holdsRemoteErases`.
/// - `committed` (30): no React commit; RecordStore counts an erase as it lands, RootView draws it.
/// - `refused` (30), a refused save: `RecordStore.applyInTurn` checks the captured Screen and
///   refuses a stale save; its callers say so.
/// - `read-failed` (30): `RecordStore.problem` and CloudSync's failures; no read ids.
/// And the phone's own phases and events the table has no twin for (`confirmingLocal`, `asks`,
/// `confirmed`, `settingsClosed`, `seen`, `.done` and `.held` as inputs): DataEraserTests'
/// testThePhaseTable_US25_AC16d.
@MainActor
final class EraseMachineTableTests: XCTestCase {
    private typealias Row = [String: Any]
    /// SHA-256 of the table file's bytes this replay was checked against. After a changed table,
    /// check the replay rule against each changed row, then update this pin.
    static let tableSHA256 = "bd75e3027bd77854eb88365333e19ade9843ed69825a9b78d088fa43d5ab5c60"
    private let tableCases = 315
    /// Rows replayed; a table that drops or adds coverage fails here.
    private let replayedCases = 75
    private static let replayed: Set<String> = ["own-start", "own-end", "own-failed"]
    private static let elsewhere: Set<String> = ["loaded", "arrived", "read", "committed", "refused", "read-failed"]

    private enum Unknown: Error { case name(String) }

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "erase-machine-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the replay against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    /// A web state's phase; `closed` reads `erasing` as the sheet-closed variant.
    private func phase(_ state: Any?, closed: Bool) throws -> DataEraser.Phase {
        let state = try XCTUnwrap(state as? Row, "a state")
        switch state["phase"] as? String {
        case "idle": return .idle
        case "erasing": return closed ? .erasingClosed : .erasing
        case let phase: throw Unknown.name("phase \(phase ?? "nil")")
        }
    }

    private func event(_ event: Row, notSent: Bool) throws -> DataEraser.Event {
        let message = { try XCTUnwrap(event["message"] as? String, "message") }
        switch event["type"] as? String {
        case "own-start": return .started
        case "own-end": return .finished(notSent ? .notSent(try message()) : .erased(try message()))
        case "own-failed": return .finished(.refused(try message()))
        case let type: throw Unknown.name("event \(type ?? "nil")")
        }
    }

    /// The phone's answer the web's row implies: its next phase, and the outcome it said.
    private func expected(_ row: Row, on: DataEraser.Event, closed: Bool) throws -> DataEraser.Phase {
        let effects = try XCTUnwrap(row["effects"] as? [Row], "effects")
        let said = effects.filter { $0["type"] as? String == "say-outcome" }
        let next = try phase(row["next"], closed: closed)
        guard next == .idle, !said.isEmpty else {
            XCTAssertTrue(said.isEmpty, "only an ended erase says its outcome")
            return next
        }
        guard case .finished(let outcome) = on, said.count == 1 else { throw Unknown.name("an outcome said with no end") }
        XCTAssertEqual(said[0]["message"] as? String, outcome.words, "the words said are the event's")
        return closed ? .held(outcome) : .done(outcome)
    }

    func testOwnEraseLifecycle_US16_AC2f_US25_AC16d() throws {
        let table = try table()
        let cases = try XCTUnwrap(table["cases"] as? [Row])
        let states = try XCTUnwrap(table["states"] as? Row), events = try XCTUnwrap(table["events"] as? Row)
        XCTAssertEqual(cases.count, states.count * events.count, "the table is the whole state-by-event grid")
        XCTAssertEqual(Set(cases.map { "\($0["state"] ?? "")+\($0["event"] ?? "")" }).count, tableCases, "every pair once")

        var compared = 0, skipped = 0, runs = 0
        for row in cases {
            let name = try XCTUnwrap(row["event"] as? String, "event name")
            let event = try XCTUnwrap(events[name] as? Row, "event \(name)")
            let type = try XCTUnwrap(event["type"] as? String, "event type")
            if Self.elsewhere.contains(type) { skipped += 1; continue }
            guard Self.replayed.contains(type) else { throw Unknown.name("event type \(type)") }
            compared += 1
            let from = row["state"] as? String ?? "?"
            let active = try phase(states[from], closed: false) == .erasing
            for closed in active ? [false, true] : [false] {
                for notSent in type == "own-end" ? [false, true] : [false] {
                    let start = try phase(states[from], closed: closed), on = try self.event(event, notSent: notSent)
                    XCTAssertEqual(DataEraser.transition(start, on), try expected(row, on: on, closed: closed),
                                   "\(from) + \(name) (closed: \(closed), notSent: \(notSent))")
                    runs += 1
                }
            }
        }
        XCTAssertEqual(compared, replayedCases, "the table changed: check the replay rule, then update replayedCases")
        XCTAssertEqual(skipped, tableCases - replayedCases, "the rows outside the phone's machine")
        // 75 rows; 30 active rows twice (open, closed); 45 own-end rows twice (erased, notSent), 18 of them active.
        XCTAssertEqual(runs, 75 + 30 + 45 + 18, "each row with its native variants")
    }
}
