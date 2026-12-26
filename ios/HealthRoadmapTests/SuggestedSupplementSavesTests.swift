import XCTest
@testable import HealthRoadmap

@MainActor
final class SuggestedSupplementSavesTests: XCTestCase {
    private typealias Saves = SuggestedSupplementSaves
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Suggested Saves \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    /// A record taking magnesium and creatine.
    private func taking() async throws -> (RecordStore, magnesium: SupplementListRow, creatine: SupplementListRow) {
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1970, birthMonth: 1, height: 165)))
        for key in ["magnesium", "creatine"] {
            let row = try row(key, store)
            await XCTAssertSaved(await store.apply(.form(.supplement(key: key, name: row.name, dose: nil, unit: nil, stopped: false))))
        }
        return (store, try row("magnesium", store), try row("creatine", store))
    }

    private func row(_ key: String, _ store: RecordStore) throws -> SupplementListRow {
        let list = try XCTUnwrap(store.myData?.supplements.list?.value)
        return try XCTUnwrap((list.rows + (list.group?.rows ?? [])).first { $0.key == key }, key)
    }

    /// Makes the changes in one turn, as fast as a person can, and waits for them all.
    private func make(_ changes: [Saves.Change], _ store: RecordStore) async throws -> Saves {
        let saves = Saves()
        for change in changes {
            saves.submit(.init(change: change, seen: store.screen)) { await SuggestedSupplementsSection.apply($0, seen: $1, store: store) }
        }
        for _ in 0..<300 {
            if case .editing = saves.state { break }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertEqual(saves.state, .editing(message: nil))
        return saves
    }

    func testARenameThenAnUntickEndsStoppedUnderTheNewName_US80_AC28() async throws {
        let (store, magnesium, _) = try await taking()
        _ = try await make([.rename(magnesium, to: "Brand X"), .tick(magnesium, false)], store)
        XCTAssertEqual(store.myData?.supplements.active.map(\.key), ["creatine"])
        XCTAssertEqual(store.myData?.supplements.stopped.map(\.name), ["Brand X"])
    }

    func testAnUntickThenALateRenameStaysStopped_US80_AC28() async throws {
        let (store, magnesium, _) = try await taking()
        _ = try await make([.tick(magnesium, false), .rename(magnesium, to: "Brand X")], store)
        XCTAssertEqual(store.myData?.supplements.active.map(\.key), ["creatine"])
        XCTAssertEqual(store.myData?.supplements.stopped.map(\.name), [magnesium.name])
    }

    func testARenameDuringAnotherRowsSaveIsKept_US80_AC28() async throws {
        let (store, magnesium, creatine) = try await taking()
        _ = try await make([.tick(creatine, false), .rename(magnesium, to: "Brand X"), .rename(magnesium, to: "Brand X")], store)
        XCTAssertEqual(store.myData?.supplements.active.map(\.name), ["Brand X"])
        XCTAssertEqual(store.myData?.supplements.stopped.map(\.key), ["creatine"])
    }

    func testAChangeWaitingAcrossAnEraseIsRefused_US80_AC28() async throws {
        let (store, magnesium, _) = try await taking()
        let seen = store.screen
        _ = await store.erasePhone(historyJSON: nil) { _ in true }
        let late = await SuggestedSupplementsSection.apply(.tick(magnesium, true), seen: seen, store: store)
        XCTAssertEqual(late, .refused(message: RecordStore.recordChanged, existingId: nil))
        XCTAssertEqual(store.myData?.supplements.active ?? [], [])
    }

    func testEveryStateAndEvent_US80_AC28() async throws {
        let (store, magnesium, creatine) = try await taking()
        let ask = { (change: Saves.Change) in Saves.Ask(change: change, seen: store.screen) }
        let rename = ask(.rename(magnesium, to: "X")), other = ask(.rename(creatine, to: "Y")), untick = ask(.tick(magnesium, false)), stop = ask(.edit(.customSupplement(name: "Z")))
        let idle = Saves.State.editing(message: nil), refused = Saves.State.editing(message: "No.")
        let renaming = Saves.State.saving(rename, waiting: [], message: nil), unticking = Saves.State.saving(untick, waiting: [], message: nil)
        let both = Saves.State.saving(rename, waiting: [untick], message: nil)
        let rows: [(Saves.State, Saves.Event, Saves.State, String)] = [
            (idle, .asked(rename), renaming, "a rename claims before its name is looked up"),
            (refused, .asked(untick), unticking, "the next change clears the words"),
            (idle, .landed(refusal: nil), idle, "nothing was saving"),
            (refused, .wordsStale, idle, "the alert is read"),
            (renaming, .asked(rename), renaming, "Done, then leaving the box: one rename"),
            (renaming, .asked(untick), both, "a tick waits its turn"),
            (renaming, .asked(other), .saving(rename, waiting: [other], message: nil), "so does another rename"),
            (both, .asked(stop), both, "one tick at a time"),
            (unticking, .asked(untick), unticking, "a double tap is one tick"),
            (unticking, .asked(rename), .saving(untick, waiting: [rename], message: nil), "a rename is never dropped"),
            (both, .landed(refusal: nil), unticking, "the waiting change runs"),
            (both, .landed(refusal: "No."), .saving(untick, waiting: [], message: "No."), "a refused rename does not lose the tick"),
            (.saving(untick, waiting: [], message: "No."), .landed(refusal: nil), refused, "the words outlast the next save"),
            (.saving(untick, waiting: [], message: "No."), .wordsStale, unticking, "until read"),
            (unticking, .landed(refusal: "No."), refused, "refused"),
        ]
        for (state, event, expected, why) in rows { XCTAssertEqual(Saves.transition(state, event), expected, why) }
        XCTAssertEqual([idle, renaming, both, unticking].map(\.busy), [false, false, true, true], "ticks stay open during a rename alone")
    }
}
