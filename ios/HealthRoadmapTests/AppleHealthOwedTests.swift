import XCTest
@testable import HealthRoadmap

@MainActor
final class AppleHealthOwedTests: XCTestCase {
    private var folder: URL!
    private var suite: String!
    private var defaults: UserDefaults!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Apple Health Owed \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        suite = "AppleHealthOwedTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        defaults.removePersistentDomain(forName: suite)
    }

    private var memory: HealthSyncMemory { HealthSyncMemory(defaults: defaults) }

    func testEachPayOutcomeByStartingCount_US72_AC16() {
        let two: [String: Int64] = ["a": 1, "b": 1]
        for start in 0...2 {
            let owed = Owed(ids: two, failedPays: start)
            XCTAssertEqual(owed.failedPays, start)
            XCTAssertEqual(owed.paying(two), Owed(), "all leave, from \(start)")
            XCTAssertEqual(owed.paying(["a": 1]), Owed(ids: ["b": 1], failedPays: 0), "some leave, from \(start)")
            XCTAssertEqual(owed.paying([:]), Owed(ids: two, failedPays: start + 1), "none leave, from \(start)")
            XCTAssertEqual(owed.paying(["a": 0]), Owed(ids: two, failedPays: start + 1), "a newer version saved meanwhile stays: none leave, from \(start)")
            let nothing = Owed(ids: [:], failedPays: start)
            XCTAssertEqual(nothing.failedPays, 0, "nothing owed is 0, from \(start)")
            XCTAssertEqual(nothing.paying([:]), Owed(), "nothing owed stays 0, from \(start)")
        }
    }

    // Only a save already in flight can land late. Its newer version stays owed.
    func testAReVersionedPayCountsAsFailedAndTheNextPayClearsIt_US72_AC16() {
        let refusedOnce = Owed(ids: ["a": 1], failedPays: 1)
        let reVersioned = refusedOnce.owing(2, for: "a").paying(["a": 1])
        XCTAssertEqual(reVersioned, Owed(ids: ["a": 2], failedPays: 2))
        XCTAssertTrue(reVersioned.showsFooter, "shown until the next pay")
        XCTAssertEqual(reVersioned.paying(["a": 2]), Owed(), "the next pay clears it")
    }

    func testANewEraseResetsTheCountAndASaveKeepsIt_US72_AC16() {
        let stuck = Owed(ids: ["a": 1], failedPays: 2)
        XCTAssertEqual(stuck.owingWritten(["a": 3, "b": 1]), Owed(ids: ["a": 3, "b": 1], failedPays: 0))
        XCTAssertEqual(stuck.owingWritten([:]), Owed(ids: ["a": 1], failedPays: 0), "an erase with nothing new written resets too")
        XCTAssertEqual(stuck.owing(3, for: "c"), Owed(ids: ["a": 1, "c": 3], failedPays: 2))
        XCTAssertEqual(stuck.owing(0, for: "a"), stuck, "the newer version is kept")

        let memory = memory
        memory.owe(1, for: "a")
        memory.paid([:])
        memory.paid([:])
        XCTAssertEqual(memory.owed, Owed(ids: ["a": 1], failedPays: 2))
        memory.owe(2, for: "b")
        XCTAssertEqual(memory.owed.failedPays, 2, "owe keeps the count")
        memory.setWritten(4, for: "c")
        memory.oweWritten()
        XCTAssertEqual(memory.owed, Owed(ids: ["a": 1, "b": 2, "c": 4], failedPays: 0))
        memory.paid(["a": 1, "b": 2, "c": 4])
        XCTAssertNil(defaults.object(forKey: "appleHealth.owed"), "the last id gone removes the key")
    }

    func testTheFooterShowsFromTheSecondFailedPayWhileAnythingIsOwed_US72_AC16() {
        let table: [(Owed, Bool)] = [
            (Owed(), false),
            (Owed(ids: [:], failedPays: 5), false),
            (Owed(ids: ["a": 1], failedPays: 0), false),
            (Owed(ids: ["a": 1], failedPays: 1), false),
            (Owed(ids: ["a": 1], failedPays: 2), true),
            (Owed(ids: ["a": 1, "b": 2], failedPays: 7), true),
        ]
        for (owed, shows) in table { XCTAssertEqual(owed.showsFooter, shows, "\(owed)") }
    }

    func testTheFooterLineAppearsAtTheSecondFailureAndGoesWhenPaid_US72_AC16() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let health = FakeHealthStore()
        memory.owe(1, for: "a")
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)
        XCTAssertFalse(sync.owedFooter)

        health.deleteRefusal = CocoaError(.fileWriteNoPermission)
        await sync.foreground()
        XCTAssertEqual(health.deleteAttempts, 1)
        XCTAssertFalse(sync.owedFooter, "one failed pay says nothing")
        await sync.foreground()
        XCTAssertEqual(health.deleteAttempts, 2)
        XCTAssertTrue(sync.owedFooter, "the second in a row shows the line")
        XCTAssertTrue(AppleHealthSync(store: store, engine: engine, client: health, memory: memory).owedFooter, "a relaunch still shows it")

        health.deleteRefusal = nil
        await sync.foreground()
        XCTAssertTrue(memory.owed.ids.isEmpty)
        XCTAssertFalse(sync.owedFooter, "nothing owed: the line goes")

        XCTAssertFalse(EraseText.healthOwed.contains(where: \.isNumber), "no count, no reading")
    }

    func testTheFooterFlagFollowsEveryWriterOfOwed_US72_AC16() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let health = FakeHealthStore()
        let memory = memory
        memory.owe(1, for: "a")
        memory.paid([:])
        memory.paid([:])
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)
        func pinned(_ step: String, shows: Bool, line: UInt = #line) {
            XCTAssertEqual(sync.owedFooter, memory.owed.showsFooter, step, line: line)
            XCTAssertEqual(sync.owedFooter, shows, step, line: line)
        }
        pinned("init from a stored value", shows: true)

        memory.owe(3, for: "b")
        pinned("owe", shows: true)

        memory.setWritten(1, for: "c")
        health.deleteRefusal = CocoaError(.fileWriteNoPermission)
        _ = await sync.erased(wasConnected: false)
        XCTAssertEqual(memory.owed.failedPays, 1, "the erase reset the count, then its own pay failed")
        pinned("oweWritten, then a failed pay", shows: false)

        await sync.foreground()
        pinned("a failed pay", shows: true)

        health.deleteRefusal = nil
        await sync.foreground()
        XCTAssertTrue(memory.owed.ids.isEmpty)
        pinned("a paid one", shows: false)
    }

    func testTheFooterAndTheEraseWordsNameOneSettingsPathAndTheButton_US72_AC16() {
        let steps = "open \(LiveFooter.healthPath), tap Data from “Dr Brad”, then Delete All Data from “Dr Brad”"
        XCTAssertEqual(EraseText.healthOwed, "Some readings this app wrote to Apple Health could not be deleted. The app tries again each time you open it. To delete them yourself, \(steps). This removes everything this app wrote to Apple Health.")
        XCTAssertEqual(EraseText.healthNotErased, " The readings this app wrote to Apple Health could not be deleted. To delete them yourself, \(steps).")
        if #available(iOS 18, *) {
            XCTAssertTrue(EraseText.healthOwed.contains("open Settings › Apps › Health › Data Access & Devices › Dr Brad, tap"))
        }
        XCTAssertEqual(LiveFooter.access, "To change what Dr Brad can read: \(LiveFooter.healthPath).")
        XCTAssertEqual(LiveFooter.healthSettings, "The Apple Health settings for this app are in \(LiveFooter.healthPath).")
    }

    func testTheOldStoredIdsAreReadWithACountOfZero_US72_AC16() {
        defaults.set(["a": NSNumber(value: 1), "b": NSNumber(value: 2)], forKey: "appleHealth.owed")
        XCTAssertEqual(memory.owed, Owed(ids: ["a": 1, "b": 2], failedPays: 0))
        XCTAssertFalse(memory.owedUnreadable)

        defaults.set(["a": NSNumber(value: 1), "b": "two"], forKey: "appleHealth.owed")
        XCTAssertEqual(memory.owed, Owed(ids: ["a": 1, "b": 0], failedPays: 0))
        memory.paid([:])
        XCTAssertEqual(memory.owed, Owed(ids: ["a": 1, "b": 0], failedPays: 1), "written back in the new form")
        memory.paid(["a": 1, "b": 0])
        XCTAssertTrue(memory.owed.ids.isEmpty)

        defaults.set(Data(#"{"ids":{"c":5}}"#.utf8), forKey: "appleHealth.owed")
        XCTAssertEqual(memory.owed, Owed(ids: ["c": 5], failedPays: 0))
        XCTAssertFalse(memory.owedUnreadable)
    }

    // Never treat unreadable IDs as nothing owed. Keep them until deletion by source succeeds.
    func testAnUnreadableValueIsKeptUntilAnEraseDeletesBySource_US72_AC16() async throws {
        defaults.set(Data("not json".utf8), forKey: "appleHealth.owed")
        XCTAssertTrue(memory.owed.ids.isEmpty, "no id can be read")
        XCTAssertTrue(memory.owedUnreadable)

        memory.owe(3, for: "c")
        XCTAssertEqual(memory.owed, Owed(ids: ["c": 3], failedPays: 0))
        XCTAssertTrue(memory.owedUnreadable, "the unreadable value is kept aside, not overwritten")
        memory.paid(["c": 3])
        XCTAssertTrue(memory.owed.ids.isEmpty)
        XCTAssertTrue(memory.owedUnreadable, "paying what could be read does not drop it")

        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let health = FakeHealthStore()
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)
        health.deleteFails = true
        _ = await sync.erased(wasConnected: false)
        XCTAssertTrue(memory.owedUnreadable, "a failed delete by source keeps it")
        health.deleteFails = false
        _ = await sync.erased(wasConnected: false)
        XCTAssertEqual(health.ownDeletes, 1, "deleted by source though Health was not connected")
        XCTAssertFalse(memory.owedUnreadable)

        defaults.set("a string", forKey: "appleHealth.owed")
        XCTAssertTrue(memory.owedUnreadable, "any other type is unreadable too")
    }

    func testAnOlderUnreadableValueKeptAsideIsNeverOverwritten_US72_AC16() {
        let first = Data("first".utf8)
        defaults.set(first, forKey: "appleHealth.owed")
        memory.owe(1, for: "a")
        defaults.set("second", forKey: "appleHealth.owed")
        memory.owe(2, for: "b")
        XCTAssertEqual(defaults.data(forKey: "appleHealth.owedUnreadable"), first)
        XCTAssertEqual(memory.owed, Owed(ids: ["b": 2], failedPays: 0))
    }

    func testAPayInFlightAcrossAnEraseCountsTowardItsAttempts_US72_AC16() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let health = FakeHealthStore()
        let memory = memory
        memory.owe(1, for: "a")
        // The kind of "a" is unknown and waist cannot be written, so the delete fails.
        health.writable = [.weight, .bloodPressure]
        health.deleteBegin = { try? await Task.sleep(for: .milliseconds(400)) }
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)

        let running = Task { await sync.foreground() }
        for _ in 0..<300 where health.deleteAttempts == 0 { try? await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(health.deleteAttempts, 1, "a pay is in flight")
        let erased = await sync.erased(wasConnected: false)
        XCTAssertFalse(erased)
        await running.value

        XCTAssertEqual(health.deleteAttempts, 2, "the erase paid its own after the one in flight")
        XCTAssertEqual(memory.owed.failedPays, 2, "the pay in flight counts after the erase's reset")
        XCTAssertTrue(sync.owedFooter)
    }
}
