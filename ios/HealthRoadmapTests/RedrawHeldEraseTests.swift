import XCTest
@testable import HealthRoadmap

/// Lead S45 (US-25 AC16f): an erase the store holds with no drawing (its draw failed) is drawn
/// again when the app comes forward or at midnight, both `RecordStore.redraw` (RootView). Once
/// drawn, My data shows the erased record and it takes edits again. A redraw that fails again
/// leaves it held. Built as EraseUnitsGuardTests is: a real cloud session on a fake Dropbox,
/// erased through DataEraser while the engine's screen draw fails.
@MainActor
final class RedrawHeldEraseTests: XCTestCase {
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Redraw Held \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        dropbox = CloudSyncTests.FakeDropbox()
        let fake = dropbox!
        StubHTTP.handler = { fake.answer($0) }
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    /// The bundled engine on the stub: its screen draw fails while `__screenFails` is set, and it
    /// counts the cloud session's edits in `__cloudEdits`.
    private func engine() throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + """

        globalThis.__screenFails = false;
        globalThis.__cloudEdits = 0;
        HealthEngine = Object.assign({}, HealthEngine, { screenJson: (door => function () {
          if (__screenFails) throw new Error('test: the screen draw fails');
          return door.apply(this, arguments);
        })(HealthEngine.screenJson), cloudEdit: (door => function () {
          __cloudEdits += 1;
          return door.apply(this, arguments);
        })(HealthEngine.cloudEdit) });

        """
        return try HealthEngine(source: source, sourceURL: url, session: StubHTTP.session())
    }

    private func screenFails(_ fails: Bool, _ engine: HealthEngine) throws {
        _ = try engine.blocking { try $0.evaluate("__screenFails = \(fails)") }
    }

    private func cloudEdits(_ engine: HealthEngine) throws -> Int32 {
        try engine.blocking { try $0.evaluate("__cloudEdits").toInt32() }
    }

    /// A web record with one weight, as EraseUnitsGuardTests makes it.
    private func webRecord() throws -> [String: Any] {
        let engine = try HealthEngine()
        var json = try engine.blocking { try $0.newRecord(now: .now, deviceId: "web", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        json = try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 80, day: "2026-10-01"), to: json, now: .now, deviceId: "web") }.record)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
    }

    /// The record file keeps its eraseEpoch in `meta` (roadmap-file.ts).
    private func eraseEpoch(_ json: String) throws -> Int? {
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        return (record["meta"] as? [String: Any])?["eraseEpoch"] as? Int
    }

    /// The record file's active weight rows.
    private func weights(_ json: String) throws -> [[String: Any]] {
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        return (record["measurements"] as? [[String: Any]] ?? []).filter { $0["metricType"] as? String == "weight" && $0["status"] as? String == "active" }
    }

    private struct Held {
        let store: RecordStore
        let engine: HealthEngine
        /// The erased record the store holds.
        let record: String
        /// Kept alive: the session saves to the cloud only while its CloudSync lives.
        let sync: CloudSync
    }

    /// The cloud record open with a weight, then "Delete all my data" while the engine cannot draw:
    /// the store holds the erased record with no drawing. The engine still cannot draw on return.
    private func heldErase() async throws -> Held {
        dropbox.put(try webRecord())
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        let chat = ChatHistoryStore(engine: engine, folder: folder, deviceId: "ios-test")
        let eraser = DataEraser(store: store, sync: sync, chat: chat, reminders: nil, health: nil, live: nil)
        await sync.start()
        XCTAssertNotNil(store.cloudErase, "the cloud record is open")
        XCTAssertNotNil(store.myData?.vitals.first { $0.metric == "weight" }?.latest, "the weight before the erase")
        XCTAssertEqual(try weights(store.recordJSON).count, 1, "the file holds the weight before the erase")
        XCTAssertEqual(try eraseEpoch(store.recordJSON) ?? 0, 0, "no erase yet")
        try screenFails(true, engine)
        if case .refused(let words) = await eraser.eraseAll() { XCTFail("the erase was refused: \(words)") }
        XCTAssertEqual(store.erasures, 1, "the store took the erase in")
        XCTAssertNil(store.myData, "held with no drawing: My data says the record did not load")
        XCTAssertFalse(store.predatesErase, "the held record is the erased one")
        return Held(store: store, engine: engine, record: store.recordJSON, sync: sync)
    }

    func testAHeldEraseIsDrawnOnReturnAndTakesEditsAgain_S45() async throws {
        let held = try await heldErase()
        let store = held.store
        try screenFails(false, held.engine)
        await store.redraw().value

        XCTAssertEqual(store.recordJSON, held.record, "the same erased record, now drawn")
        XCTAssertEqual(try eraseEpoch(held.record), 1, "the erase moved eraseEpoch")
        XCTAssertEqual(try weights(held.record).count, 0, "the erased record keeps no weight")
        let data = try XCTUnwrap(store.myData, "My data shows the erased record")
        XCTAssertEqual(data.eraseEpoch, try eraseEpoch(held.record), "its rows are the erased record's")
        XCTAssertNil(data.vitals.first { $0.metric == "weight" }?.latest, "no row from before the erase")
        XCTAssertNotNil(store.plan)
        XCTAssertEqual(store.readable?.json, held.record)

        let edits = try cloudEdits(held.engine)
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 70, day: "2026-11-13")), "the record takes an edit again")
        XCTAssertEqual(try cloudEdits(held.engine), edits + 1, "the edit went through the cloud session")
        XCTAssertNotNil(store.myData?.vitals.first { $0.metric == "weight" }?.latest, "the new weight is shown")
    }

    /// Midnight calls the same redraw, at its own time.
    func testAHeldEraseIsDrawnAtMidnight_S45() async throws {
        let held = try await heldErase()
        try screenFails(false, held.engine)
        let midnight = Calendar.current.startOfDay(for: .now.addingTimeInterval(86_400))
        await held.store.redraw(now: midnight).value
        XCTAssertNotNil(held.store.myData, "drawn at midnight")
        XCTAssertEqual(held.store.recordJSON, held.record)
    }

    func testARedrawThatFailsAgainLeavesTheEraseHeld_S45() async throws {
        let held = try await heldErase()
        let store = held.store
        let draws = store.draws
        await store.redraw().value

        XCTAssertNil(store.myData, "still held with no drawing")
        XCTAssertEqual(store.draws, draws, "nothing drawn")
        XCTAssertEqual(store.recordJSON, held.record)
        XCTAssertFalse(store.predatesErase)
        let edits = try cloudEdits(held.engine)
        guard case .refused = await store.applyNow(.add(metric: "weight", value: 70, day: "2026-11-13")) else {
            return XCTFail("an edit landed in the held erase")
        }
        XCTAssertEqual(try cloudEdits(held.engine), edits, "nothing reached the session")
    }

    private let dated = #"""
    {"classification":"lab_report","reportDate":"2026-10-01",
     "values":[{"metric":"ldl","valueSI":3.1,"displayValue":3.1,"displayUnit":"mmol/L","displaySystem":"si","confidence":"high"}],
     "additionalValues":[], "refusedValues":[], "document":null}
    """#
    private let letter = ##"{"classification":"clinic_letter","reportDate":null,"values":[],"additionalValues":[],"document":{"classification":"clinic_letter","title":"Cardiology follow-up","documentDate":"2026-09-14","contentMarkdown":"# Letter","metadata":{}}}"##

    /// Leads S52 and S56 (US-25 AC16f): an erase held with no drawing is not the window
    /// (predatesErase is false), so a lab report and a document are still taken there. Both land:
    /// they reach the cloud session's file and the store's record, on top of the erased record,
    /// and nothing from before the erase comes back. Moved from PredatesEraseReadersTests, where
    /// no cloud session was open and only "not refused" could be shown.
    func testAnEraseHeldUndrawnStillTakesALabReportAndADocument_US25_AC16f() async throws {
        let held = try await heldErase()
        let store = held.store
        try screenFails(false, held.engine)
        XCTAssertFalse(store.predatesErase)
        XCTAssertNil(store.myData)
        let cloudBefore = try XCTUnwrap(dropbox.file?.text, "the erase reached the session's file")
        XCTAssertEqual(try eraseEpoch(cloudBefore), 1)
        XCTAssertEqual(try weights(cloudBefore).count, 0)

        let saved = await store.saveUpload(state: try Self.saving(lab: dated, letter: letter), originals: [:], read: { _ in nil }, as: store.screen)
        if case .failure(let refusal) = saved {
            XCTAssertNotEqual(refusal.message, RecordStore.recordChanged, "the store's guard did not refuse it")
        }
        guard case .success(let outcome) = saved else { return XCTFail("the upload did not land: \(saved)") }
        XCTAssertEqual(outcome.values, 1)
        XCTAssertEqual(outcome.documents, 1)

        // The session throttles its uploads: write now, then read the session's file.
        let flushed = try await held.engine.cloudFlush()
        XCTAssertTrue(flushed, "the session saved to the cloud")
        let cloud = try XCTUnwrap(dropbox.file?.text)
        for (name, json) in [("the session's file", cloud), ("the store's record", store.recordJSON)] {
            XCTAssertEqual(try eraseEpoch(json), 1, "\(name): still the erased record")
            XCTAssertEqual(try weights(json).count, 0, "\(name): no weight from before the erase")
            let ldl = try labValues(json).filter { $0["metricName"] as? String == "ldl" && $0["status"] as? String == "active" }
            XCTAssertEqual(ldl.count, 1, "\(name): the lab report's LDL landed")
            XCTAssertEqual(ldl.first?["value"] as? Double, 3.1, "\(name)")
            XCTAssertEqual(try labValues(json).count, 1, "\(name): no lab row from before the erase")
            let documents = try documents(json)
            XCTAssertEqual(documents.filter { $0["title"] as? String == "Cardiology follow-up" }.count, 1, "\(name): the document landed")
            XCTAssertEqual(documents.count, 2, "\(name): the letter and the lab report's archive row")
        }
    }

    /// The shared upload's state, saving: `lab` and `letter` read, every reviewed row promised.
    /// `named`: the letter's file in the pick, so two picks are two files.
    private static func saving(lab: String? = nil, letter: String, named name: String = "letter") throws -> String {
        var drive = try UploadPageTests.Drive()
        drive.pick((lab == nil ? [] : ["lab"]) + [name])
        if let lab { drive.read("lab", lab) }
        drive.read(name, letter)
        drive.step(UploadAction.saveEvent(promised: try drive.page().reviewed))
        return drive.state
    }

    private func labValues(_ json: String) throws -> [[String: Any]] {
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        return record["labValues"] as? [[String: Any]] ?? []
    }

    private func documents(_ json: String) throws -> [[String: Any]] {
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        return record["documents"] as? [[String: Any]] ?? []
    }

    /// The cloud record open with a weight, drawn, and the engine's screen draw failing from now on.
    /// `sync` is kept alive: the session saves to the cloud only while its CloudSync lives.
    private func openCloud() async throws -> (store: RecordStore, engine: HealthEngine, sync: CloudSync) {
        dropbox.put(try webRecord())
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        XCTAssertNotNil(store.cloudErase, "the cloud record is open")
        XCTAssertEqual(store.hold, .readable)
        try screenFails(true, engine)
        return (store, engine, sync)
    }

    /// Lead H17 (US-25 AC16f): the cloud session takes an edit whose draw then fails. The store holds
    /// the edited record with no drawing, never the old one as current; a redraw then shows the edit.
    func testACloudEditWhoseDrawFailsIsHeldUndrawn_H17() async throws {
        let (store, engine, sync) = try await openCloud()
        let before = store.recordJSON
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 70, day: "2026-11-13")), "the session took the edit")

        XCTAssertNotEqual(store.recordJSON, before, "the store holds the edited record, not the old one")
        XCTAssertEqual(try weights(store.recordJSON).count, 2, "the held record has the new weight")
        XCTAssertEqual(store.hold, .heldUndrawn)
        XCTAssertNil(store.myData, "held with no drawing: My data says the record did not load")
        let edits = try cloudEdits(engine)
        guard case .refused = await store.apply(.add(metric: "weight", value: 71, day: "2026-11-14")) else {
            return XCTFail("an edit landed in the held record")
        }
        XCTAssertEqual(try cloudEdits(engine), edits, "nothing reached the session")

        try screenFails(false, engine)
        let held = store.recordJSON
        await store.redraw().value
        XCTAssertEqual(store.recordJSON, held)
        XCTAssertEqual(store.hold, .readable)
        let weight = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" }?.latest, "My data shows the edit")
        XCTAssertEqual(weight.day, "2026-11-13", "the new weight, not the old one")
        withExtendedLifetime(sync) {}
    }

    /// Lead H17 (US-25 AC16f): the same for a document saved to the cloud session (saveUploadInTurn).
    func testACloudDocumentSaveWhoseDrawFailsIsHeldUndrawn_H17() async throws {
        let (store, engine, sync) = try await openCloud()
        XCTAssertEqual(try documents(store.recordJSON).count, 0)
        let saved = await store.saveUpload(state: try Self.saving(letter: letter), originals: [:], read: { _ in nil }, as: store.screen)
        guard case .success(let outcome) = saved else { return XCTFail("the document did not land: \(saved)") }
        XCTAssertEqual(outcome.documents, 1)

        XCTAssertEqual(try documents(store.recordJSON).count, 1, "the store holds the record with the document")
        XCTAssertEqual(store.hold, .heldUndrawn)
        XCTAssertNil(store.myData, "held with no drawing: My data says the record did not load")

        try screenFails(false, engine)
        let held = store.recordJSON
        await store.redraw().value
        XCTAssertEqual(store.recordJSON, held)
        XCTAssertEqual(store.hold, .readable)
        XCTAssertNotNil(store.myData, "drawn once the engine can")
        XCTAssertEqual(try documents(XCTUnwrap(store.readable?.json)).count, 1, "the reader sees the document")
        withExtendedLifetime(sync) {}
    }

    /// Lead H113 (US-25 AC11g): the shared upload pins the record as its page opens (UploadSession), and
    /// every pick's Save is checked against that pin. A first pick whose draw fails leaves the record held
    /// undrawn at the same erase; the second pick's Save, on the same pin, is saved, not refused as
    /// "Your record changed": the held record keeps its eraseEpoch apart from its drawing.
    func testASecondPickAfterAHeldUndrawnSaveIsSaved_H113() async throws {
        let (store, engine, sync) = try await openCloud()
        store.pinScreen()
        defer { store.unpinScreen() }
        let opened = try XCTUnwrap(store.pinned, "the page's pin, as UploadSession takes it")
        XCTAssertEqual(opened.epoch, 0, "the pin knows the epoch it opened on")

        let first = await store.saveUpload(state: try Self.saving(letter: letter), originals: [:], read: { _ in nil }, as: opened)
        guard case .success = first else { return XCTFail("the first pick did not land: \(first)") }
        XCTAssertEqual(store.hold, .heldUndrawn, "the first pick's record is held undrawn")
        XCTAssertEqual(store.mark.epoch, 0, "at the eraseEpoch the page opened on")

        let second = await store.saveUpload(state: try Self.saving(letter: otherLetter, named: "renal"), originals: [:], read: { _ in nil }, as: opened)
        guard case .success(let outcome) = second else { return XCTFail("the second pick was refused: \(second)") }
        XCTAssertEqual(outcome.documents, 1)
        let titles = try documents(store.recordJSON).compactMap { $0["title"] as? String }
        XCTAssertEqual(Set(titles), ["Cardiology follow-up", "Renal clinic letter"], "both picks are in the record")

        try screenFails(false, engine)
        await store.redraw().value
        XCTAssertEqual(store.hold, .readable)
        XCTAssertEqual(store.mark.epoch, 0)
        withExtendedLifetime(sync) {}
    }

    private let otherLetter = ##"{"classification":"clinic_letter","reportDate":null,"values":[],"additionalValues":[],"document":{"classification":"clinic_letter","title":"Renal clinic letter","documentDate":"2026-09-20","contentMarkdown":"# Letter","metadata":{}}}"##

    /// A record drawn as usual is drawn again as before: same record, one more draw.
    func testADrawnRecordIsRedrawnAsBefore_S45() async throws {
        let store = try RecordStore(folder: folder, engine: try engine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 87.3, day: "2026-10-20")))
        let (record, draws, revision) = (store.recordJSON, store.draws, store.revision)
        await store.redraw(now: .now.addingTimeInterval(86_400)).value
        XCTAssertEqual(store.draws, draws + 1)
        XCTAssertEqual(store.revision, revision, "the record did not change")
        XCTAssertEqual(store.recordJSON, record)
        XCTAssertNotNil(store.myData?.vitals.first { $0.metric == "weight" }?.latest)
    }
}
