import XCTest
@testable import HealthRoadmap

@MainActor
final class MoveTestStoreTests: XCTestCase {
    private var folder: URL!
    private let from = "2024-03-12", to = "2024-02-21"

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Move Test \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        UnitChoices().save()
    }

    override func tearDown() async throws {
        tokens?.delete(.dropbox)
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    private struct NoPreview: Error {}
    private var tokens: TokenStore?

    private func engine(door: String? = nil, session: URLSession = EngineHTTP.shared) throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let wrapped = door ?? """
        (door => function (request) {
          if (JSON.parse(request).kind === 'move') { __moves += 1; if (__moveFails) throw new Error('test: the save fails'); }
          return door.apply(this, arguments);
        })(HealthEngine.moveTestJson)
        """
        let source = try String(contentsOf: url, encoding: .utf8)
            + "\nglobalThis.__moves = 0; globalThis.__moveFails = false;\nHealthEngine = Object.assign({}, HealthEngine, { moveTestJson: \(wrapped) });\n"
        return try HealthEngine(source: source, sourceURL: url, session: session)
    }

    private func moves(_ engine: HealthEngine) throws -> Int32 {
        try engine.blocking { try $0.evaluate("__moves").toInt32() }
    }

    // held is the LDL value already on the destination day, in SI units.
    private func phoneStore(engine: HealthEngine? = nil, held: Double? = 2.9) async throws -> RecordStore {
        let store = try RecordStore(folder: folder, engine: engine ?? self.engine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.units("si")))
        for (metric, value, day) in [("weight", 80.0, from), ("ldl", 3.2, from), ("hdl", 1.4, from), ("psa", 1.1, from)] {
            await XCTAssertSaved(await store.apply(.add(metric: metric, value: value, day: day)))
        }
        if let held { await XCTAssertSaved(await store.apply(.add(metric: "ldl", value: held, day: to))) }
        return store
    }

    private func cloudStore() async throws -> (store: RecordStore, eraser: DataEraser, dropbox: CloudSyncTests.FakeDropbox) {
        let seed = try await phoneStore(held: nil)
        let dropbox = CloudSyncTests.FakeDropbox()
        dropbox.put(try XCTUnwrap(JSONSerialization.jsonObject(with: Data(seed.recordJSON.utf8)) as? [String: Any]))
        StubHTTP.handler = { dropbox.answer($0) }
        let tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        self.tokens = tokens
        let cloud = folder.appending(path: "cloud")
        try FileManager.default.createDirectory(at: cloud, withIntermediateDirectories: true)
        try Data("dropbox".utf8).write(to: cloud.appending(path: "sync-provider"))
        let engine = try engine(session: StubHTTP.session())
        let store = try RecordStore(folder: cloud, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        let chat = ChatHistoryStore(engine: engine, folder: cloud, deviceId: "ios-test")
        let eraser = DataEraser(store: store, sync: sync, chat: chat, reminders: nil, health: nil, live: nil)
        await sync.start()
        XCTAssertNotNil(store.cloudErase, "the cloud record is open")
        return (store, eraser, dropbox)
    }

    private func labRows(_ json: String) throws -> [[String: Any]] {
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        return try XCTUnwrap(record["labValues"] as? [[String: Any]])
    }

    private func active(_ json: String, _ metric: String) throws -> [[String: Any]] {
        try labRows(json).filter { $0["metricName"] as? String == metric && $0["status"] as? String == "active" }
    }

    private func day(_ row: [String: Any]?) -> String? { (row?["recordedAt"] as? String).map { String($0.prefix(10)) } }

    private func opened(_ store: RecordStore, picking day: String) async -> MoveTestModel {
        let model = MoveTestModel(store: store, source: from, seen: store.screen)
        model.pick(day)
        await model.refresh()
        return model
    }

    private func preview(_ model: MoveTestModel) throws -> (question: String, rows: [MoveTestRow], report: String?, clashes: [MoveTestClash], success: String) {
        guard case .preview(_, _, let question, let rows, let report, let clashes, let success)? = model.shown else {
            XCTFail("no preview: \(String(describing: model.shown))")
            throw NoPreview()
        }
        return (question, rows, report, clashes, success)
    }

    func testOnlyActiveBloodTestsOfferChangeDate() async throws {
        let store = try await phoneStore()
        let ldl = try XCTUnwrap(try active(store.recordJSON, "ldl").first { day($0) == from }?["id"] as? String)
        await XCTAssertSaved(await store.apply(.correct(id: ldl, value: 3.3)))
        let read = await store.moveEligible()
        let eligible = try XCTUnwrap(read)
        XCTAssertEqual(eligible.title, "Change this test's date")
        XCTAssertEqual(eligible.revision, store.revision)
        let control = { (row: MetricHistory.Row) in AllDataView.moveTitle(row, in: eligible, revision: store.revision) }
        let correctOnly = "Tap a value to correct it. The old value stays in your record, struck through and kept as a mistake."
        for metric in ["ldl", "hdl", "psa"] {
            let readHistory = await store.chart(for: metric)?.history
            let rows = try XCTUnwrap(readHistory?.rows, metric)
            XCTAssertFalse(rows.filter(\.isActive).isEmpty, metric)
            for row in rows { XCTAssertEqual(control(row), row.isActive ? "Change this test's date" : nil, "\(metric) \(row.day) \(row.status)") }
            XCTAssertEqual(AllDataView.footer(rows, movable: eligible, revision: store.revision),
                           correctOnly + " Tap a date to move the whole blood test to another day.", metric)
            XCTAssertEqual(AllDataView.footer(rows, movable: eligible, revision: store.revision + 1), correctOnly, "an older read offers nothing")
            XCTAssertEqual(AllDataView.footer(rows, movable: nil, revision: store.revision), correctOnly, "no door, no sentence")
        }
        let weightRead = await store.chart(for: "weight")?.history
        let weights = try XCTUnwrap(weightRead?.rows)
        XCTAssertFalse(weights.isEmpty)
        XCTAssertTrue(weights.allSatisfy { control($0) == nil }, "a vital's date is never a control")
        XCTAssertEqual(AllDataView.footer(weights, movable: eligible, revision: store.revision), correctOnly, "no sentence without an eligible row")
    }

    func testPickingAndCancellingLeaveTheRecordAlone() async throws {
        let store = try await phoneStore()
        let (before, revision) = (store.recordJSON, store.revision)
        let onDisk = try String(contentsOf: RecordStore.file(in: folder), encoding: .utf8)
        let model = await opened(store, picking: "2024-02-20")
        XCTAssertNotNil(try preview(model))
        model.pick(to)
        await model.refresh()
        XCTAssertNotNil(try preview(model))
        model.cancel()
        XCTAssertEqual(model.flow, .closed(opened: 2))
        XCTAssertEqual(store.recordJSON, before, "turning the wheel and Cancel write nothing")
        XCTAssertEqual(store.revision, revision)
        XCTAssertEqual(try String(contentsOf: RecordStore.file(in: folder), encoding: .utf8), onDisk)
    }

    func testCancelBeforeAnyPickClosesTheSheet() async throws {
        let store = try await phoneStore()
        let before = store.recordJSON
        let model = MoveTestModel(store: store, source: from, seen: store.screen)
        XCTAssertEqual(model.flow, .unasked)
        XCTAssertTrue(model.cancel(), "Cancel on a sheet with no day picked closes it")
        XCTAssertEqual(store.recordJSON, before)
    }

    func testPreviewNamesTheWholeTestWithoutGrades() async throws {
        let seed = try await phoneStore(held: nil)
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(seed.recordJSON.utf8)) as? [String: Any])
        record["documents"] = [["id": "d", "title": "Labs", "type": "pathology_report", "date": from, "fileRef": "", "contentHash": "",
                                "mimeType": "", "extractedText": "", "addedAt": "2026-10-21T08:00:00.000Z"]]
        try JSONSerialization.data(withJSONObject: record).write(to: RecordStore.file(in: folder))
        let store = try RecordStore(folder: folder, engine: engine(), deviceId: "test")
        let shown = try preview(await opened(store, picking: "2024-02-20"))
        XCTAssertEqual(shown.question, "Move the blood test from 12 Mar '24 to 20 Feb '24? 3 values move.")
        XCTAssertEqual(shown.rows.map(\.text).sorted(), ["HDL cholesterol 1.4 mmol/L", "LDL cholesterol 3.2 mmol/L", "PSA 1.1 ng/mL"])
        XCTAssertEqual(shown.report, "The uploaded report keeps its own date.")
        XCTAssertEqual(shown.clashes, [])
        XCTAssertEqual(shown.success, "Moved to 20 Feb '24.")
    }

    func testMoveWaitsForEveryChoice() async throws {
        let store = try await phoneStore()
        await XCTAssertSaved(await store.apply(.add(metric: "hdl", value: 1.2, day: to)))
        let before = store.recordJSON
        let model = await opened(store, picking: to)
        let clashes = try preview(model).clashes
        XCTAssertEqual(clashes.map(\.heading).sorted(), ["HDL cholesterol on 21 Feb '24:", "LDL cholesterol on 21 Feb '24:"])
        let ldl = try XCTUnwrap(clashes.first { $0.heading.hasPrefix("LDL") })
        let hdl = try XCTUnwrap(clashes.first { $0.heading.hasPrefix("HDL") })
        XCTAssertEqual([ldl.held, ldl.moving], ["keep 2.9 mmol/L (already there)", "use 3.2 mmol/L (moving)"])
        XCTAssertEqual(model.answers, [:], "no choice is made for the person")
        XCTAssertFalse(model.canMove)
        XCTAssertNil(model.press(), "Move does nothing until every clash is answered")
        model.answer(ldl.heldId, .held)
        XCTAssertFalse(model.canMove, "one of two clashes answered")
        XCTAssertNil(model.press())
        XCTAssertEqual(store.recordJSON, before)
        model.answer(hdl.heldId, .moving)
        XCTAssertTrue(model.canMove)
        model.pick("2024-02-22")
        XCTAssertFalse(model.canMove, "Move waits for the new day's preview")
        XCTAssertEqual(model.answers, [:])
    }

    func testMoveKeepsOrUsesExactlyWhatIChose() async throws {
        for choice in [MoveTestFlow.Keep.held, .moving] {
            try? FileManager.default.removeItem(at: RecordStore.file(in: folder))
            let engine = try engine()
            let store = try await phoneStore(engine: engine)
            let source = try XCTUnwrap(try active(store.recordJSON, "ldl").first { day($0) == from }?["id"] as? String)
            let held = try XCTUnwrap(try active(store.recordJSON, "ldl").first { day($0) == to }?["id"] as? String)
            let writes = try await engine.healthWrites(recordJSON: store.recordJSON, now: .now, deviceId: "test")
            let model = await opened(store, picking: to)
            model.answer(try XCTUnwrap(try preview(model).clashes.first).heldId, choice)
            let (task, words) = try XCTUnwrap(model.press())
            let landed = await task.value
            XCTAssertEqual(landed, .ok)
            XCTAssertEqual(words.success, "Moved to 21 Feb '24.")
            XCTAssertEqual(model.flow, .closed(opened: 1))

            let reopened = try RecordStore(folder: folder, engine: engine, deviceId: "test")
            let json = reopened.recordJSON
            let ldl = try active(json, "ldl")
            XCTAssertEqual(ldl.count, 1, "\(choice)")
            XCTAssertEqual(day(ldl.first), to)
            if choice == .held {
                XCTAssertEqual(ldl.first?["id"] as? String, held, "kept the value already there")
            } else {
                XCTAssertEqual(ldl.first?["value"] as? Double, 3.2)
                XCTAssertEqual(ldl.first?["correctsId"] as? String, source)
                XCTAssertEqual(try labRows(json).first { $0["id"] as? String == held }?["status"] as? String, "entered-in-error")
            }
            XCTAssertEqual(try labRows(json).first { $0["id"] as? String == source }?["status"] as? String, "entered-in-error")
            XCTAssertEqual(try active(json, "hdl").map(day), [to])
            XCTAssertEqual(try active(json, "psa").map(day), [to])
            let readHistory = await reopened.chart(for: "ldl")?.history
            let history = try XCTUnwrap(readHistory)
            XCTAssertEqual(history.rows.first(where: \.isActive)?.day, to, "the latest LDL is on the new day")
            XCTAssertEqual(MoveTestSheet.focusAfterMove(to: to, in: history), ldl.first?["id"] as? String)
            let weightRead = await reopened.chart(for: "weight")?.history
            XCTAssertEqual(weightRead?.rows.filter(\.isActive).map(\.day), [from], "the weight stays on its day")
            let writesAfter = try await engine.healthWrites(recordJSON: json, now: .now, deviceId: "test")
            XCTAssertEqual(writesAfter, writes)
        }
    }

    func testChangedDrawAndEraseSaveNothing() async throws {
        let store = try await phoneStore(held: nil)
        let model = await opened(store, picking: to)
        let rows = try preview(model).rows.map(\.id)
        let ask = try XCTUnwrap(model.key?.ask)
        let ldl = try XCTUnwrap(try active(store.recordJSON, "ldl").first?["id"] as? String)
        await XCTAssertSaved(await store.apply(.correct(id: ldl, value: 3.3)))
        XCTAssertFalse(model.canMove, "the old preview is not the record's")
        let corrected = store.recordJSON
        let changed = await store.moveTest(ask, rows: rows, keep: [:], as: model.seen)
        XCTAssertEqual(changed, .changed(message: "This test changed on another device, so nothing moved."))
        XCTAssertEqual(store.recordJSON, corrected)

        let seen = store.screen
        let fresh = try XCTUnwrap(model.key?.ask)
        let erased = await store.erasePhone(historyJSON: nil) { _ in true }
        XCTAssertEqual(erased, .erased(chatErased: true))
        let after = store.recordJSON
        let refused = await store.moveTest(fresh, rows: rows, keep: [:], as: seen)
        XCTAssertEqual(refused, .failed(.error))
        XCTAssertEqual(store.recordJSON, after)
        XCTAssertEqual(try active(after, "ldl").count, 0)
    }

    func testADisconnectWhileOpenOffersNoMove() async throws {
        let (store, _, _) = try await cloudStore()
        let model = await opened(store, picking: to)
        XCTAssertTrue(model.canMove)
        XCTAssertFalse(model.screenMoved)
        await store.showPhone().value
        XCTAssertNil(store.cloudErase)
        XCTAssertTrue(model.screenMoved, "the sheet closes with the changed words")
        XCTAssertFalse(model.canMove)
        XCTAssertNil(model.press())
        XCTAssertEqual(MoveTestFlow.changedWords, "This test changed on another device, so nothing moved.")
    }

    func testChangedDrawAndEraseSaveNothingInTheCloud() async throws {
        let (store, eraser, dropbox) = try await cloudStore()
        let model = await opened(store, picking: to)
        let rows = try preview(model).rows.map(\.id)
        let ask = try XCTUnwrap(model.key?.ask)
        let ldl = try XCTUnwrap(try active(store.recordJSON, "ldl").first?["id"] as? String)
        await XCTAssertSaved(await store.apply(.correct(id: ldl, value: 3.3)))
        let corrected = store.recordJSON
        let stale = await store.moveTest(ask, rows: rows, keep: [:], as: model.seen)
        XCTAssertEqual(stale, .changed(message: "This test changed on another device, so nothing moved."))
        XCTAssertEqual(store.recordJSON, corrected)

        await model.refresh()
        let (task, _) = try XCTUnwrap(model.press())
        let landed = await task.value
        XCTAssertEqual(landed, .ok)
        XCTAssertEqual(try active(store.recordJSON, "ldl").map(day), [to])
        let flushed = try await store.engine.cloudFlush()
        XCTAssertTrue(flushed)
        let cloudLdl = ((dropbox.record["labValues"] as? [[String: Any]]) ?? [])
            .filter { $0["metricName"] as? String == "ldl" && $0["status"] as? String == "active" }
        XCTAssertEqual(cloudLdl.map(day), [to])

        let again = await opened(store, picking: from)
        let seen = again.seen
        let back = RecordStore.MoveAsk(from: to, to: from, revision: store.revision, shown: store.screen)
        let backRows = try active(store.recordJSON, "ldl").compactMap { $0["id"] as? String }
        if case .refused(let words) = await eraser.eraseAll() { return XCTFail("the erase was refused: \(words)") }
        let after = store.recordJSON
        let refused = await store.moveTest(back, rows: backRows, keep: [:], as: seen)
        XCTAssertEqual(refused, .failed(.error))
        XCTAssertEqual(store.recordJSON, after)
        XCTAssertEqual(try active(after, "ldl").count, 0)
    }

    func testAValueIsRemovedInTheCloudAndNeverAfterAnErase_US04_AC12() async throws {
        let (store, eraser, dropbox) = try await cloudStore()
        let removal = { @MainActor (metric: String) async throws -> RecordStore.Removal in
            let data = try XCTUnwrap(store.myData)
            let row = try XCTUnwrap((data.vitals + data.bloodTests).first { $0.metric == metric })
            let removable = await store.removable(row, in: await store.chart(for: metric)?.history)
            return try XCTUnwrap(removable?.rows.values.first)
        }
        let ldl = try await removal("ldl")
        let weight = try await removal("weight")
        await XCTAssertSaved(await store.remove(ldl))
        XCTAssertEqual(try active(store.recordJSON, "ldl").count, 0)
        let flushed = try await store.engine.cloudFlush()
        XCTAssertTrue(flushed)
        let sent = (dropbox.record["labValues"] as? [[String: Any]])?.first { $0["id"] as? String == ldl.rowId }
        XCTAssertEqual(sent?["status"] as? String, "entered-in-error", "the row is kept in the cloud")

        if case .refused(let words) = await eraser.eraseAll() { return XCTFail("the erase was refused: \(words)") }
        let after = store.recordJSON
        let refused = await store.remove(weight)
        XCTAssertEqual(refused, .refused(message: "Not saved: your record changed since you asked.", existingId: nil))
        XCTAssertEqual(store.recordJSON, after)
    }

    func testAChangedClashClearsMyAnswer() async throws {
        for changed in ["moving", "held", "other"] {
            try? FileManager.default.removeItem(at: RecordStore.file(in: folder))
            let store = try await phoneStore()
            let model = await opened(store, picking: to)
            let clash = try XCTUnwrap(try preview(model).clashes.first)
            model.answer(clash.heldId, .moving)
            XCTAssertTrue(model.canMove)
            let ldl = try active(store.recordJSON, "ldl")
            switch changed {
            case "moving":
                let id = try XCTUnwrap(ldl.first { day($0) == from }?["id"] as? String)
                await XCTAssertSaved(await store.apply(.correct(id: id, value: 4.8)))
            case "held":
                let id = try XCTUnwrap(ldl.first { day($0) == to }?["id"] as? String)
                await XCTAssertSaved(await store.apply(.correct(id: id, value: 2.5)))
            default:
                await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 81, day: "2024-04-01")))
            }
            await model.refresh()
            await model.refresh()
            XCTAssertNotNil(try preview(model), changed)
            if changed == "other" {
                XCTAssertEqual(model.answers, [clash.heldId: .moving], "an unrelated change keeps the answer")
                XCTAssertTrue(model.canMove)
                continue
            }
            XCTAssertEqual(model.answers, [:], "\(changed): the answer was given against other values")
            XCTAssertFalse(model.canMove, changed)
            let before = store.recordJSON
            XCTAssertNil(model.press(), changed)
            XCTAssertEqual(store.recordJSON, before, "\(changed): nothing written")
        }
    }

    func testAChangeDuringAFailedMoveClearsMyAnswer() async throws {
        let engine = try engine()
        let store = try await phoneStore(engine: engine)
        let model = await opened(store, picking: to)
        let clash = try XCTUnwrap(try preview(model).clashes.first)
        model.answer(clash.heldId, .moving)
        let source = try XCTUnwrap(try active(store.recordJSON, "ldl").first { day($0) == from }?["id"] as? String)
        let (first, releaseFirst) = AsyncStream.makeStream(of: Void.self)
        // The refreshed preview must arrive after the correction but before the queued write.
        let (second, releaseSecond) = AsyncStream.makeStream(of: Void.self)
        store.chain { for await _ in first { break } }
        let corrected = store.chain { await store.applyInTurn(.correct(id: source, value: 4.8), as: store.screen) }
        store.chain { for await _ in second { break } }
        _ = try engine.blocking { try $0.evaluate("__moveFails = true") }
        let (task, _) = try XCTUnwrap(model.press())
        XCTAssertTrue(model.saving)
        releaseFirst.yield()
        let correction = await corrected.value
        XCTAssertEqual(correction, .saved())
        await model.refresh()
        XCTAssertTrue(model.saving)
        releaseSecond.yield()
        let landed = await task.value
        XCTAssertEqual(landed, .failed(.error))
        XCTAssertEqual(model.answers, [:], "the answer was given against 3.2, not 4.8")
        XCTAssertFalse(model.canMove)
        _ = try engine.blocking { try $0.evaluate("__moveFails = false") }
        let before = store.recordJSON
        XCTAssertNil(model.press())
        XCTAssertEqual(store.recordJSON, before, "nothing written")
    }

    func testNoDayCanBePickedWhileTheMoveSaves() async throws {
        let store = try await phoneStore(held: nil)
        let model = await opened(store, picking: to)
        XCTAssertTrue(model.canPick)
        let (task, _) = try XCTUnwrap(model.press())
        XCTAssertTrue(model.saving)
        XCTAssertFalse(model.canPick, "the date control is disabled while the write runs")
        let landed = await task.value
        XCTAssertEqual(landed, .ok)
    }

    func testFailedMoveCanRetryAndDoubleTapWritesOnce() async throws {
        let engine = try engine()
        let store = try await phoneStore(engine: engine, held: nil)
        let before = store.recordJSON
        let model = await opened(store, picking: to)
        _ = try engine.blocking { try $0.evaluate("__moveFails = true") }
        let (failing, _) = try XCTUnwrap(model.press())
        let failed = await failing.value
        XCTAssertEqual(failed, .failed(.error))
        XCTAssertEqual(model.failure, "Could not save. Check your connection and try again.", "never the engine's diagnostic")
        XCTAssertTrue(model.canMove, "Move comes back for a retry")
        XCTAssertEqual(store.recordJSON, before)

        _ = try engine.blocking { try $0.evaluate("__moveFails = false") }
        let (task, _) = try XCTUnwrap(model.press())
        XCTAssertNil(model.press(), "a second tap while it saves does nothing")
        XCTAssertTrue(model.saving)
        let landed = await task.value
        XCTAssertEqual(landed, .ok)
        XCTAssertEqual(try moves(engine), 2, "one failed move and one move, never a third")
        XCTAssertEqual(try active(store.recordJSON, "ldl").map(day), [to])
        XCTAssertEqual(try labRows(store.recordJSON).filter { ($0["id"] as? String)?.contains("#mv-") == true }.count, 3, "each value moved once")
    }

    func testOlderEngineHidesTheAction() async throws {
        let current = try await phoneStore()
        let offered = await current.moveEligible()
        XCTAssertFalse(try XCTUnwrap(offered).ids.isEmpty, "the record has movable rows")
        let currentModel = await opened(current, picking: to)
        XCTAssertNotNil(try preview(currentModel))
        for door in ["undefined", "function () { return '{\"kind\":\"later\"}'; }"] {
            let store = try RecordStore(folder: folder, engine: engine(door: door), deviceId: "test")
            XCTAssertEqual(store.recordJSON, current.recordJSON, "the same record")
            let eligible = await store.moveEligible()
            XCTAssertNil(eligible, "no action from \(door)")
            let model = await opened(store, picking: to)
            XCTAssertNil(model.shown)
            XCTAssertFalse(model.canMove)
        }
    }
}
