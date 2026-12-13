import XCTest
@testable import HealthRoadmap

/// Leads H113, H130 (US-25 AC11g, AC71): the landed record's eraseEpoch, kept apart from its drawing.
/// Every row of `LandedErase.landed`, then the store's two landings that set no epoch: a record that
/// lands with a problem, and one that cannot be read.
@MainActor
final class LandedEraseTests: XCTestCase {
    func testTheLandedEpochTable() {
        let rows: [(old: Int?, drawn: Int?, told: Int?, sameErase: Bool, want: Int?, why: String)] = [
            // A drawing's epoch wins, then the epoch the caller was told, whatever was held.
            (4, 7, nil, true, 7, "drawn, the same erase"),
            (4, 7, nil, false, 7, "drawn, another erase"),
            (nil, 7, nil, false, 7, "drawn, nothing held"),
            (4, 7, 9, false, 7, "the drawing over the told epoch"),
            (4, nil, 9, false, 9, "told, another erase: a cloud view's eraseEpoch"),
            (4, nil, 9, true, 9, "told, the same erase"),
            (nil, nil, 9, false, 9, "told, nothing held"),
            // No drawing, told nothing: the epoch carries over only on the same cloud erase identity.
            (4, nil, nil, true, 4, "the same identity keeps its epoch"),
            (4, nil, nil, false, nil, "another identity, or the phone's file (nil never matches nil)"),
            (nil, nil, nil, true, nil, "the same identity, no epoch held"),
            (nil, nil, nil, false, nil, "nothing known"),
            // A redraw of the record held: the drawing's epoch, else the one held.
            (4, 5, nil, true, 5, "redrawn: the drawing's epoch"),
            (nil, 5, nil, true, 5, "redrawn: the epoch is known now"),
            (4, nil, nil, true, 4, "redrawn, a drawing with no epoch: the one held stays"),
        ]
        for row in rows {
            XCTAssertEqual(LandedErase.landed(row.old, drawn: row.drawn, told: row.told, sameErase: row.sameErase), row.want, row.why)
        }
    }

    private func folder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "Landed Erase \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// A phone's file that loads with a problem (here, one that is not a record) lands at no epoch: the
    /// store's mark, its screen and `readable` never report the epoch of the file drawn before it.
    func testAPhoneFileWithAProblemLandsAtNoEpoch() async throws {
        let folder = try folder()
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = try RecordStore(folder: folder, engine: try HealthEngine(), deviceId: "test")
        XCTAssertEqual(store.landedEpoch, 0, "a new phone file, drawn")
        XCTAssertEqual(store.mark.epoch, 0)

        try Data("null".utf8).write(to: folder.appending(path: "health-roadmap.json"))
        await store.showPhone().value

        XCTAssertNotNil(store.problem, "the phone's file is not a record")
        XCTAssertNil(store.landedEpoch)
        XCTAssertNil(store.mark.epoch)
        XCTAssertNil(store.screen.epoch)
        XCTAssertNil(store.readable?.eraseEpoch)
    }

    /// A phone's file that cannot be read at all (its folder is gone: `phoneUnreadable`) lands at no epoch.
    func testAnUnreadablePhoneFileLandsAtNoEpoch() async throws {
        let folder = try folder()
        let store = try RecordStore(folder: folder, engine: try HealthEngine(), deviceId: "test")
        XCTAssertEqual(store.landedEpoch, 0)

        try FileManager.default.removeItem(at: folder)
        await store.showPhone().value

        XCTAssertNotNil(store.problem, "the phone's file could not be read")
        XCTAssertEqual(store.hold, .unreadable(kept: false))
        XCTAssertNil(store.landedEpoch)
        XCTAssertNil(store.mark.epoch)
        XCTAssertNil(store.screen.epoch)
    }
}
