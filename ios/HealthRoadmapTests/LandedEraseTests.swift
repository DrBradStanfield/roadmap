import XCTest
@testable import HealthRoadmap

/// Leads H113, H130 (US-25 AC11g): `LandedErase`, the landed record's erase and eraseEpoch kept apart
/// from its drawing. Every cell of its pure transition, then the one store rule outside it: a record
/// that lands with a problem lands at no epoch.
@MainActor
final class LandedEraseTests: XCTestCase {
    typealias Landed = LandedErase

    func testTheTransitionTable() {
        let states: [Landed] = [.none, .at(erase: "x", epoch: 4), .at(erase: nil, epoch: 4), .unknown(erase: "x"), .unknown(erase: nil)]
        // A drawing's epoch wins, then the epoch the caller was told, from any state.
        for state in states {
            XCTAssertEqual(Landed.transition(state, .shown(erase: "y", drawn: 7, told: nil)), .at(erase: "y", epoch: 7), "drawn, from \(state)")
            XCTAssertEqual(Landed.transition(state, .shown(erase: "y", drawn: 7, told: 9)), .at(erase: "y", epoch: 7), "the drawing over the told epoch, from \(state)")
            XCTAssertEqual(Landed.transition(state, .shown(erase: "y", drawn: nil, told: 9)), .at(erase: "y", epoch: 9), "told, from \(state)")
            XCTAssertEqual(Landed.transition(state, .shown(erase: nil, drawn: 7, told: nil)), .at(erase: nil, epoch: 7), "the phone's file drawn, from \(state)")
            XCTAssertEqual(Landed.transition(state, .unreadable), Landed.none, "unreadable, from \(state)")
        }
        let rows: [(from: Landed, event: Landed.Event, to: Landed, why: String)] = [
            // No drawing, told nothing: the epoch carries over only on the same cloud erase identity.
            (.at(erase: "x", epoch: 4), .shown(erase: "x", drawn: nil, told: nil), .at(erase: "x", epoch: 4), "the same identity keeps its epoch"),
            (.at(erase: nil, epoch: 4), .shown(erase: nil, drawn: nil, told: nil), .unknown(erase: nil), "the phone's file has no identity: nil never matches nil"),
            (.at(erase: "x", epoch: 4), .shown(erase: "y", drawn: nil, told: nil), .unknown(erase: "y"), "another identity"),
            (.at(erase: nil, epoch: 4), .shown(erase: "y", drawn: nil, told: nil), .unknown(erase: "y"), "from the phone's file to a cloud identity"),
            (.at(erase: "x", epoch: 4), .shown(erase: nil, drawn: nil, told: nil), .unknown(erase: nil), "from a cloud identity to the phone's file"),
            (.unknown(erase: "x"), .shown(erase: "x", drawn: nil, told: nil), .unknown(erase: "x"), "still unknown on the same identity"),
            (.unknown(erase: "x"), .shown(erase: "y", drawn: nil, told: nil), .unknown(erase: "y"), "unknown, another identity"),
            (.none, .shown(erase: "x", drawn: nil, told: nil), .unknown(erase: "x"), "nothing landed before"),
            // A redraw of the record held.
            (.at(erase: "x", epoch: 4), .redrawn(epoch: 5), .at(erase: "x", epoch: 5), "redrawn: the drawing's epoch"),
            (.unknown(erase: "x"), .redrawn(epoch: 5), .at(erase: "x", epoch: 5), "redrawn: the epoch is known now"),
            (.unknown(erase: nil), .redrawn(epoch: 5), .at(erase: nil, epoch: 5), "redrawn on the phone's file"),
            (.none, .redrawn(epoch: 5), .none, "nothing held: redraw never draws then"),
            (.at(erase: "x", epoch: 4), .redrawn(epoch: nil), .at(erase: "x", epoch: 4), "a drawing with no epoch changes nothing"),
            (.unknown(erase: "x"), .redrawn(epoch: nil), .unknown(erase: "x"), "a drawing with no epoch changes nothing, unknown"),
            (.none, .redrawn(epoch: nil), .none, "nothing held, no epoch"),
        ]
        for row in rows { XCTAssertEqual(Landed.transition(row.from, row.event), row.to, row.why) }
    }

    func testTheEpochIsKnownOnlyAtAnEpoch() {
        XCTAssertEqual(Landed.at(erase: "x", epoch: 3).epoch, 3)
        XCTAssertEqual(Landed.at(erase: nil, epoch: 0).epoch, 0)
        XCTAssertNil(Landed.unknown(erase: "x").epoch)
        XCTAssertNil(Landed.none.epoch)
    }

    /// A phone's file that loads with a problem (here, one that is not a record) lands at no epoch: the
    /// store's mark, its screen and `readable` never report the epoch of the file drawn before it.
    func testAPhoneFileWithAProblemLandsAtNoEpoch() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "Landed Erase \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = try RecordStore(folder: folder, engine: try HealthEngine(), deviceId: "test")
        XCTAssertEqual(store.landed, .at(erase: nil, epoch: 0), "a new phone file, drawn")
        XCTAssertEqual(store.mark.epoch, 0)

        try Data("null".utf8).write(to: folder.appending(path: "health-roadmap.json"))
        await store.showPhone().value

        XCTAssertNotNil(store.problem, "the phone's file is not a record")
        XCTAssertEqual(store.landed, LandedErase.none)
        XCTAssertNil(store.mark.epoch)
        XCTAssertNil(store.screen.epoch)
        XCTAssertNil(store.readable?.eraseEpoch)
    }
}
