import XCTest
@testable import HealthRoadmap

@MainActor
final class LandedEraseTests: XCTestCase {
    func testTheLandedEpochTable() {
        let rows: [(old: Int?, drawn: Int?, told: Int?, sameErase: Bool, want: Int?, why: String)] = [
            (4, 7, nil, true, 7, "drawn, the same erase"),
            (4, 7, nil, false, 7, "drawn, another erase"),
            (nil, 7, nil, false, 7, "drawn, nothing held"),
            (4, 7, 9, false, 7, "the drawing over the told epoch"),
            (4, nil, 9, false, 9, "told, another erase: a cloud view's eraseEpoch"),
            (4, nil, 9, true, 9, "told, the same erase"),
            (nil, nil, 9, false, 9, "told, nothing held"),
            (4, nil, nil, true, 4, "the same identity keeps its epoch"),
            (4, nil, nil, false, nil, "another identity, or the phone's file (nil never matches nil)"),
            (nil, nil, nil, true, nil, "the same identity, no epoch held"),
            (nil, nil, nil, false, nil, "nothing known"),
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
