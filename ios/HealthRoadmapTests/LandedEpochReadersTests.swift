import XCTest
@testable import HealthRoadmap

/// Lead H113 (US-25 AC11g, AC16f): every reader of the record's eraseEpoch reads the landed one
/// (`RecordStore.landedEpoch`), so a record held with no drawing still answers it. Six readers in four
/// states, each cell an expected answer: the store's mark, its screen, the drawing (`heldData`),
/// Apple Health's erase (`erased`), `land`'s erase count and `draw(view)`'s moved check. Built as
/// RemoteEraseTakenInTests is: the bundled engine, its screen draw failing on demand, real erase
/// identities and eraseEpochs as cloud.ts sends them.
@MainActor
final class LandedEpochReadersTests: XCTestCase {
    private var folder: URL!
    private var suite: String!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Landed Epoch \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        suite = "LandedEpochReadersTests-\(UUID().uuidString)"
        UnitChoices().save()
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UserDefaults().removePersistentDomain(forName: suite)
        UnitChoices().save()
    }

    /// The bundled engine; its screen draw fails while `__screenFails` is set.
    private func engine() throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + """

        globalThis.__screenFails = false;
        HealthEngine = Object.assign({}, HealthEngine, { screenJson: (door => function () {
          if (__screenFails) throw new Error('test: the screen draw fails');
          return door.apply(this, arguments);
        })(HealthEngine.screenJson) });

        """
        return try HealthEngine(source: source, sourceURL: url, session: StubHTTP.session())
    }

    private func screenFails(_ fails: Bool, _ engine: HealthEngine) throws {
        _ = try engine.blocking { try $0.evaluate("__screenFails = \(fails)") }
    }

    /// A web record with a weight on each day given.
    private func weighed(_ engine: HealthEngine, days: [String] = ["2026-10-01"]) throws -> String {
        var json = try engine.blocking { try $0.newRecord(now: .now, deviceId: "web") }
        for (index, day) in days.enumerated() {
            json = try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 80 + Double(index), day: day), to: json, now: .now, deviceId: "web") }.record)
        }
        return json
    }

    /// `record` with one more weight, as the cloud session's edit makes it: the same erase.
    private func edited(_ record: String, _ engine: HealthEngine) throws -> String {
        try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 70, day: "2026-11-13"), to: record, now: .now, deviceId: "ios-test") }.record)
    }

    /// Another device's erase of `record`: its eraseEpoch is one higher.
    private func erased(_ record: String, _ engine: HealthEngine) throws -> String {
        try engine.blocking { try $0.eraseOnPhone(recordJSON: record, historyJSON: nil, now: .now, deviceId: "web") }.record
    }

    /// The engine's erase identity of `record` (erase-identity.ts, "[epoch, erasedAt]") and its eraseEpoch.
    private func identity(_ record: String) throws -> (erase: String, epoch: Int) {
        let file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(record.utf8)) as? [String: Any])
        let meta = try XCTUnwrap(file["meta"] as? [String: Any])
        let epoch = meta["eraseEpoch"] as? Int ?? 0
        let at = (meta["erasedAt"] as? String).map { "\"\($0)\"" } ?? "null"
        return ("[\(epoch),\(at)]", epoch)
    }

    /// The view the engine sends for `record`, with its real identity and eraseEpoch.
    private func view(_ record: String, session: Int, order: Int) throws -> HealthEngine.CloudView {
        let (erase, epoch) = try identity(record)
        return HealthEngine.CloudView(record: record, erase: erase, session: session, order: order, eraseEpoch: epoch)
    }

    /// A: drawn at N. B: a cloud edit held undrawn, the same erase. C: another device's erase, at M,
    /// held undrawn. D: B, then this phone's erase held undrawn.
    private enum State: String, CaseIterable { case drawn, heldSameErase, remoteEraseHeld, heldSaveThenErase }

    private struct Built {
        let store: RecordStore
        let engine: HealthEngine
        /// The mark and the screen as they were drawn at N, before the state: a chat question's, a sheet's pin.
        let pin: RecordStore.Mark
        let pinned: RecordStore.Screen
        /// The erase count at N.
        let counted: Int
    }

    /// A cloud record already erased once (N = 1) drawn on Dropbox account A, then `state`. The screen
    /// draw fails from then on.
    private func build(_ state: State) async throws -> Built {
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        store.link(.init(account: "dropbox:A", pending: PhoneFiles(record: nil, pending: nil)))
        let base = try erased(try weighed(engine), engine)
        XCTAssertEqual(try identity(base).epoch, 1)
        await store.showCloud(try view(base, session: 1, order: 1)).value
        XCTAssertEqual(store.hold, .readable, "\(state): drawn at N")
        let built = Built(store: store, engine: engine, pin: store.mark, pinned: store.screen, counted: store.erasures)
        try screenFails(true, engine)
        switch state {
        case .drawn:
            break
        case .heldSameErase:
            try await editHeld(base, store, engine)
        case .remoteEraseHeld:
            await store.showCloud(try view(try erased(base, engine), session: 1, order: 2)).value
            XCTAssertEqual(store.hold, .heldUndrawn, "\(state)")
        case .heldSaveThenErase:
            let saved = try await editHeld(base, store, engine)
            await store.showErased(try view(try erased(saved, engine), session: 1, order: 3)).value
            XCTAssertEqual(store.hold, .heldUndrawn, "\(state)")
        }
        return built
    }

    /// The cloud session took an edit of `record` whose draw fails: held undrawn, as `shown` holds it.
    @discardableResult
    private func editHeld(_ record: String, _ store: RecordStore, _ engine: HealthEngine) async throws -> String {
        let next = try edited(record, engine)
        XCTAssertEqual(try identity(next).erase, try identity(record).erase, "an edit keeps the erase")
        let result = await store.draw(next, order: 2, as: .cloudEdited(erase: try identity(next).erase), holdUndrawn: true)
        XCTAssertEqual(result, .held)
        XCTAssertEqual(store.hold, .heldUndrawn)
        return next
    }

    private struct Want {
        let pinHolds: Bool
        let screenEpoch: Int
        let drawing: Bool
        let healthEpoch: Int
        let counted: Int
    }

    private static let wants: [State: Want] = [
        .drawn: Want(pinHolds: true, screenEpoch: 1, drawing: true, healthEpoch: 1, counted: 0),
        .heldSameErase: Want(pinHolds: true, screenEpoch: 1, drawing: false, healthEpoch: 1, counted: 0),
        .remoteEraseHeld: Want(pinHolds: false, screenEpoch: 2, drawing: false, healthEpoch: 2, counted: 1),
        .heldSaveThenErase: Want(pinHolds: false, screenEpoch: 2, drawing: false, healthEpoch: 2, counted: 1),
    ]

    /// Readers 1 to 5: the mark and pin, the screen's epoch, the drawing, Apple Health's erase, the count.
    func testEveryEpochReaderInEveryState_H113() async throws {
        for state in State.allCases {
            let want = try XCTUnwrap(Self.wants[state])
            let built = try await build(state)
            let store = built.store
            let why = state.rawValue

            XCTAssertEqual(built.pin.holds(at: store.mark), want.pinHolds, "mark: \(why)")
            XCTAssertEqual(store.shows(built.pinned), want.pinHolds, "a sheet's pin (applyInTurn, saveUpload): \(why)")
            XCTAssertEqual(store.screen.epoch, want.screenEpoch, "screen: \(why)")
            XCTAssertEqual(store.readable?.eraseEpoch, want.screenEpoch, "readable: \(why)")
            XCTAssertEqual(store.heldData != nil, want.drawing, "heldData stays the drawing: \(why)")
            XCTAssertEqual(store.erasures - built.counted, want.counted, "land's count: \(why)")

            let memory = HealthSyncMemory(defaults: try XCTUnwrap(UserDefaults(suiteName: suite)))
            let health = AppleHealthSync(store: store, engine: built.engine, client: FakeHealthStore(), memory: memory)
            _ = await health.erased(wasConnected: false)
            XCTAssertEqual(memory.eraseSeen, EraseSeen(epoch: want.healthEpoch, source: "dropbox:A"), "Apple Health's erase: \(why)")

            UserDefaults().removePersistentDomain(forName: suite)
            try FileManager.default.removeItem(at: folder)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        }
    }

    /// Reader 6: a new session's record at another eraseEpoch than the landed one is an erase moved
    /// (H200), in every state: held though the engine cannot draw it, and counted once.
    func testANewSessionAtAnotherEpochIsSeenAsMovedInEveryState_H113() async throws {
        for state in State.allCases {
            let built = try await build(state)
            let store = built.store
            let why = state.rawValue
            let before = store.erasures
            let next = try erased(store.recordJSON, built.engine)
            XCTAssertNotEqual(try identity(next).epoch, store.mark.epoch, why)

            let result = await store.draw(try view(next, session: 2, order: 10))

            XCTAssertEqual(result, .held, "held, never left behind: \(why)")
            XCTAssertEqual(store.recordJSON, next, why)
            XCTAssertEqual(store.erasures, before + 1, "counted once: \(why)")
            XCTAssertEqual(store.mark.epoch, try identity(next).epoch, why)
            try FileManager.default.removeItem(at: folder)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        }
    }

    /// Erase epochs only rise: an erase answer that names an epoch below the record now held is seen
    /// at the record's (US-72 AC10).
    func testAppleHealthSeesTheHigherOfTheAnswersEpochAndTheRecordsHeld_H130() async throws {
        let built = try await build(.remoteEraseHeld)
        XCTAssertEqual(built.store.readable?.eraseEpoch, 2, "the store holds N + 1")
        let memory = HealthSyncMemory(defaults: try XCTUnwrap(UserDefaults(suiteName: suite)))
        let health = AppleHealthSync(store: built.store, engine: built.engine, client: FakeHealthStore(), memory: memory)

        _ = await health.erased(wasConnected: false, epoch: 1)

        XCTAssertEqual(memory.eraseSeen, EraseSeen(epoch: 2, source: "dropbox:A"))
    }

    /// Lead H130 (US-72 AC10, US-25 AC16g): this phone's cloud erase lands while a reopen shows another
    /// session, so its draw is refused and the record shown predates it. Apple Health records the erase
    /// at the epoch the erase's own answer names (DataEraser passes it), never 0. A Connect made then
    /// survives the next good draw.
    func testAnErasePredatingTheRecordShownIsSeenAtItsOwnEpoch_H130() async throws {
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        store.link(.init(account: "dropbox:A", pending: PhoneFiles(record: nil, pending: nil)))
        let filled = try weighed(engine)
        await store.showCloud(try view(filled, session: 1, order: 1)).value
        let memory = HealthSyncMemory(defaults: try XCTUnwrap(UserDefaults(suiteName: suite)))
        let health = AppleHealthSync(store: store, engine: engine, client: FakeHealthStore(), memory: memory)
        await health.connect()
        XCTAssertTrue(memory.connected)
        XCTAssertEqual(memory.eraseSeen, EraseSeen(epoch: 0, source: "dropbox:A"))

        // The erase runs in session 1; a reopen shows session 2 meanwhile.
        let erase = try view(try erased(filled, engine), session: 1, order: 3)
        await store.showCloud(try view(filled, session: 2, order: 2)).value
        await store.showErased(erase, stillShown: { false }).value
        XCTAssertTrue(store.predatesErase)
        XCTAssertNil(store.readable, "nothing reads the record the erase replaced")
        XCTAssertEqual(store.recordSource, "dropbox:A")

        _ = await health.erased(wasConnected: true, epoch: erase.eraseEpoch)
        XCTAssertEqual(memory.eraseSeen, EraseSeen(epoch: 1, source: "dropbox:A"), "the erase's own epoch, not 0")
        XCTAssertFalse(memory.connected, "the erase disconnected Apple Health")

        await health.connect()
        XCTAssertTrue(memory.connected, "Connect again before the next good draw")
        await store.showCloud(try view(erase.record, session: 2, order: 4)).value
        XCTAssertFalse(store.predatesErase)
        XCTAssertEqual(store.myData?.eraseEpoch, 1)
        await health.refresh()
        XCTAssertTrue(memory.connected, "the draw did not disconnect the new Connect")
        XCTAssertEqual(memory.eraseSeen, EraseSeen(epoch: 1, source: "dropbox:A"))
    }
}
