import UserNotifications
import XCTest
@testable import HealthRoadmap

@MainActor
final class RemoteEraseTakenInTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Remote Erase \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        // A run killed before its tearDown can leave a per-test unit saved on the simulator.
        UnitChoices().save()
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    private func engine(sendsErase: Bool = true) throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + """

        globalThis.__screenFails = false;
        HealthEngine = Object.assign({}, HealthEngine, { screenJson: (door => function () {
          if (__screenFails) throw new Error('test: the screen draw fails');
          const answer = door.apply(this, arguments);
          if (\(sendsErase) || !answer.ok) return answer;
          const { erase, ...older } = JSON.parse(answer.value);
          return Object.assign({}, answer, { value: JSON.stringify(older) });
        })(HealthEngine.screenJson) });

        """
        return try HealthEngine(source: source, sourceURL: url, session: StubHTTP.session())
    }

    private func screenFails(_ fails: Bool, _ engine: HealthEngine) throws {
        _ = try engine.blocking { try $0.evaluate("__screenFails = \(fails)") }
    }

    private func weighed(_ engine: HealthEngine, days: [String] = ["2026-10-01"]) throws -> String {
        var json = try engine.blocking { try $0.newRecord(now: .now, deviceId: "web") }
        for (index, day) in days.enumerated() {
            json = try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 80 + Double(index), day: day), to: json, now: .now, deviceId: "web") }.record)
        }
        return json
    }

    private func erased(_ record: String, _ engine: HealthEngine, at now: Date = .now) throws -> String {
        try engine.blocking { try $0.eraseOnPhone(recordJSON: record, historyJSON: nil, now: now, deviceId: "web") }.record
    }

    private func store(_ engine: HealthEngine) throws -> RecordStore {
        try RecordStore(folder: folder, engine: engine, deviceId: "test")
    }

    private func charted(_ engine: HealthEngine) async throws -> (RecordStore, String) {
        let store = try store(engine)
        let before = try weighed(engine)
        await store.showCloud(HealthEngine.CloudView(record: before, erase: "e1", session: 1, order: 1)).value
        _ = await store.chart(for: "weight")
        XCTAssertNotNil(store.shownChart(for: "weight"), "the pre-erase chart is kept")
        XCTAssertEqual(store.erasures, 0)
        return (store, before)
    }


    func testARemoteEraseDropsTheKeptChart_S70() async throws {
        let engine = try engine()
        let (store, before) = try await charted(engine)
        let kept = try XCTUnwrap(store.shownChart(for: "weight"))
        let shownAt = store.revision
        let erased = try erased(before, engine)

        await store.showCloud(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 2)).value

        XCTAssertEqual(store.recordJSON, erased, "the erase landed")
        XCTAssertNil(store.shownChart(for: "weight"), "no pre-erase chart is handed back")
        let page = MetricRead.page(.chart(revision: shownAt, kept), revision: store.revision, problem: nil,
                                   kept: store.shownChart(for: "weight"), hasReadings: false, screenHasReading: nil)
        if case .chart = page { XCTFail("the open page draws the pre-erase chart") }
        XCTAssertEqual(store.erasures, 1, "a remote erase is counted")
        XCTAssertFalse(store.predatesErase, "the record shown is the erased one")
    }


    func testARemoteEraseTheEngineCannotDrawIsHeld_S63() async throws {
        let engine = try engine()
        let (store, before) = try await charted(engine)
        let erased = try erased(before, engine)
        try screenFails(true, engine)

        await store.showCloud(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 2)).value

        XCTAssertEqual(store.recordJSON, erased, "the erased record is the one held")
        XCTAssertEqual(store.hold, .heldUndrawn)
        XCTAssertNil(store.myData, "My data says the record did not load")
        XCTAssertNil(store.shownChart(for: "weight"))
        XCTAssertEqual(store.erasures, 1)
        XCTAssertFalse(store.predatesErase)
    }

    func testARemoteEraseEndsRemindersWhenTheReadFails_S63() async throws {
        let engine = try engine()
        let (store, before) = try await charted(engine)
        let center = FakeNotificationCenter()
        center.status = .allowed
        center.pending = [UNNotificationRequest(identifier: "reminder.2027-01-15", content: UNMutableNotificationContent(), trigger: nil)]
        let optIn = folder.appending(path: "reminders-opt-in"), firstSeen = folder.appending(path: "reminders-first-seen")
        try Data("0".utf8).write(to: optIn)
        try Data(#"{"blood_test_lipids":"2026-10-01"}"#.utf8).write(to: firstSeen)
        let scheduler = ReminderScheduler(center: center, folder: folder, erasures: { store.erasures }) { _ in
            throw HealthEngine.EngineError.callFailed("unreadable")
        }
        XCTAssertTrue(scheduler.optedIn)

        let erased = try erased(before, engine)
        try screenFails(true, engine)
        await store.showCloud(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 2)).value
        await scheduler.refresh()

        XCTAssertFalse(scheduler.optedIn, "the erase ends the opt-in")
        XCTAssertFalse(FileManager.default.fileExists(atPath: optIn.path(percentEncoded: false)), "the opt-in file goes")
        XCTAssertFalse(FileManager.default.fileExists(atPath: firstSeen.path(percentEncoded: false)), "the first-seen days go")
        XCTAssertEqual(center.pending.count, 0)
    }

    func testAnUndrawnEditIsNotAnErase_S63() async throws {
        let engine = try engine()
        let (store, before) = try await charted(engine)
        let center = FakeNotificationCenter()
        center.status = .allowed
        try Data("0".utf8).write(to: folder.appending(path: "reminders-opt-in"))
        let scheduler = ReminderScheduler(center: center, folder: folder, erasures: { store.erasures }) { _ in
            throw HealthEngine.EngineError.callFailed("unreadable")
        }
        let edited = try weighed(engine, days: ["2026-10-01", "2026-10-02"])
        try screenFails(true, engine)

        let held = await store.draw(edited, order: 2, as: .cloudEdited(erase: "e1"), holdUndrawn: true)
        XCTAssertEqual(held, .held, "the session took the edit; it is held undrawn")
        XCTAssertEqual(store.hold, .heldUndrawn)
        await store.showCloud(HealthEngine.CloudView(record: before, erase: "e1", session: 1, order: 3)).value
        store.link(.init(account: "dropbox:B", pending: PhoneFiles(record: nil, pending: nil)))
        await store.redraw().value
        await scheduler.refresh()

        XCTAssertEqual(store.erasures, 0, "no erase moved")
        XCTAssertFalse(store.predatesErase)
        XCTAssertTrue(scheduler.optedIn, "a failed draw ends no reminders")
    }


    private func identity(_ record: String) throws -> (erase: String, epoch: Int) {
        let file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(record.utf8)) as? [String: Any])
        let meta = try XCTUnwrap(file["meta"] as? [String: Any])
        let epoch = meta["eraseEpoch"] as? Int ?? 0
        let at = (meta["erasedAt"] as? String).map { "\"\($0)\"" } ?? "null"
        return ("[\(epoch),\(at)]", epoch)
    }

    /// A nil eraseEpoch means an older engine.
    private func view(_ record: String, session: Int, order: Int, epoch known: Bool = true) throws -> HealthEngine.CloudView {
        let (erase, epoch) = try identity(record)
        return HealthEngine.CloudView(record: record, erase: erase, session: session, order: order, eraseEpoch: known ? epoch : nil)
    }

    private func phoneShown(_ engine: HealthEngine, drawn: Bool = true) async throws -> (RecordStore, String) {
        let before = try weighed(engine)
        try Data(before.utf8).write(to: folder.appending(path: "health-roadmap.json"))
        try screenFails(!drawn, engine)
        let store = try store(engine)
        try screenFails(false, engine)
        XCTAssertNil(store.source.session, "the phone's file is shown, as at a relaunch before the open")
        if drawn {
            XCTAssertEqual(store.mark.epoch, 0)
            _ = await store.chart(for: "weight")
            XCTAssertNotNil(store.shownChart(for: "weight"), "the pre-erase chart is kept")
        }
        return (store, before)
    }

    func testARelaunchOnARemoteEraseTheEngineCannotDrawIsHeld_H200() async throws {
        let engine = try engine()
        let (store, before) = try await phoneShown(engine)
        let erased = try erased(before, engine)
        try screenFails(true, engine)

        let shown = await store.handOver(to: try view(erased, session: 1, order: 1)) { true }

        XCTAssertTrue(shown)
        XCTAssertEqual(store.recordJSON, erased, "the erased record is the one held")
        XCTAssertEqual(store.hold, .heldUndrawn)
        XCTAssertNil(store.myData, "My data says the record did not load")
        XCTAssertNil(store.shownChart(for: "weight"))
        XCTAssertEqual(store.source.session, 1)
        XCTAssertEqual(store.erasures, 1, "counted once")
        XCTAssertFalse(store.predatesErase)
    }

    func testARelaunchOnARemoteEraseEndsRemindersWhenTheReadFails_H200() async throws {
        let engine = try engine()
        let (store, before) = try await phoneShown(engine)
        let center = FakeNotificationCenter()
        center.status = .allowed
        center.pending = [UNNotificationRequest(identifier: "reminder.2027-01-15", content: UNMutableNotificationContent(), trigger: nil)]
        let optIn = folder.appending(path: "reminders-opt-in"), firstSeen = folder.appending(path: "reminders-first-seen")
        try Data("0".utf8).write(to: optIn)
        try Data(#"{"blood_test_lipids":"2026-10-01"}"#.utf8).write(to: firstSeen)
        let scheduler = ReminderScheduler(center: center, folder: folder, erasures: { store.erasures }) { _ in
            throw HealthEngine.EngineError.callFailed("unreadable")
        }
        XCTAssertTrue(scheduler.optedIn)

        let erased = try erased(before, engine)
        try screenFails(true, engine)
        _ = await store.handOver(to: try view(erased, session: 1, order: 1)) { true }
        await scheduler.refresh()

        XCTAssertFalse(scheduler.optedIn, "the erase ends the opt-in")
        XCTAssertFalse(FileManager.default.fileExists(atPath: optIn.path(percentEncoded: false)), "the opt-in file goes")
        XCTAssertFalse(FileManager.default.fileExists(atPath: firstSeen.path(percentEncoded: false)), "the first-seen days go")
        XCTAssertEqual(center.pending.count, 0)
    }

    func testAnUndrawableHandOverWithNoEpochEvidenceIsNotHeld_H200() async throws {
        let cases: [(why: String, phoneDrawn: Bool, erase: Bool, known: Bool)] = [
            ("the same eraseEpoch", true, false, true),
            ("an older engine: no eraseEpoch", true, true, false),
            ("an undrawn phone copy", false, true, true),
        ]
        for c in cases {
            let engine = try engine()
            let (store, before) = try await phoneShown(engine, drawn: c.phoneDrawn)
            let record = c.erase ? try erased(before, engine) : try weighed(engine, days: ["2026-10-01", "2026-10-02"])
            try screenFails(true, engine)

            let result = await store.draw(try view(record, session: 1, order: 1, epoch: c.known))

            XCTAssertEqual(result, .failed, c.why)
            XCTAssertEqual(store.recordJSON, before, "the phone's copy stays: \(c.why)")
            XCTAssertNil(store.source.session, "the phone's file is still the source: \(c.why)")
            XCTAssertEqual(store.erasures, 0, c.why)
        }
    }

    func testAnOlderPreEraseAnswerNeverLandsOverAHandedOverErase_EveryOrder_H200() async throws {
        for drawable in [true, false] {
            for eFirst in [true, false] {
                let why = "E \(drawable ? "drawn" : "held undrawn"), \(eFirst ? "E then P" : "P then E")"
                let engine = try engine()
                let (store, before) = try await phoneShown(engine)
                let older = try weighed(engine, days: ["2026-10-01", "2026-10-02"])
                let e = try view(try erased(before, engine), session: 2, order: 3)
                let p = try view(older, session: 2, order: 2)
                if eFirst {
                    try screenFails(!drawable, engine)
                    _ = await store.handOver(to: e) { true }
                    try screenFails(false, engine)
                    await store.showCloud(p).value
                } else {
                    _ = await store.handOver(to: p) { true }
                    XCTAssertEqual(store.recordJSON, older, why)
                    try screenFails(!drawable, engine)
                    await store.showCloud(e).value
                    try screenFails(false, engine)
                }

                XCTAssertEqual(store.recordJSON, e.record, "the erase is the record held: \(why)")
                XCTAssertEqual(store.hold, drawable ? .readable : .heldUndrawn, why)
                XCTAssertEqual(store.cloudErase, e.erase, why)
                XCTAssertEqual(store.erasures, 1, "counted once: \(why)")
                XCTAssertFalse(store.predatesErase, why)
            }
        }
    }


    func testMarkErasedByTable() {
        typealias Mark = RecordStore.Mark
        let base = Mark(erase: "e1", epoch: 1, erasures: 0)
        let rows: [(now: Mark, want: Bool, why: String)] = [
            (Mark(erase: "e1", epoch: 1, erasures: 0), false, "all equal"),
            (Mark(erase: "e1", epoch: 1, erasures: 1), true, "the count moved"),
            (Mark(erase: "e1", epoch: 2, erasures: 0), true, "both epochs known and moved"),
            (Mark(erase: "e1", epoch: nil, erasures: 0), false, "an undrawn record: no epoch, no evidence"),
            (Mark(erase: "e2", epoch: 1, erasures: 0), true, "both cloud erases known and moved"),
            (Mark(erase: nil, epoch: 1, erasures: 0), false, "a disconnect: one cloud erase nil"),
            (Mark(erase: "e2", epoch: nil, erasures: 0), true, "undrawn, but the cloud erase moved"),
        ]
        for row in rows { XCTAssertEqual(base.erased(by: row.now), row.want, row.why) }
        XCTAssertFalse(Mark(erase: "e1", epoch: nil, erasures: 0).erased(by: Mark(erase: "e1", epoch: 4, erasures: 0)), "undrawn before")
        XCTAssertFalse(Mark(erase: nil, epoch: 0, erasures: 0).erased(by: Mark(erase: "e1", epoch: 0, erasures: 0)), "a connect")
        XCTAssertTrue(Mark(erase: nil, epoch: nil, erasures: 2).erased(by: Mark(erase: nil, epoch: nil, erasures: 3)), "the count alone")
    }


    func testAnOlderPreEraseAnswerNeverLandsOverARemoteErase_EveryOrder_S63() async throws {
        let engine = try engine()
        let before = try weighed(engine)
        let older = try weighed(engine, days: ["2026-10-01", "2026-10-02"])
        let erased = try erased(before, engine)
        let e = HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 3)
        let p = HealthEngine.CloudView(record: older, erase: "e1", session: 1, order: 2)

        for drawable in [true, false] {
            for eFirst in [true, false] {
                let why = "E \(drawable ? "drawn" : "held undrawn"), \(eFirst ? "E then P" : "P then E")"
                try screenFails(false, engine)
                let store = try store(engine)
                await store.showCloud(HealthEngine.CloudView(record: before, erase: "e1", session: 1, order: 1)).value
                if !eFirst { await store.showCloud(p).value; XCTAssertEqual(store.recordJSON, older, why) }
                try screenFails(!drawable, engine)
                await store.showCloud(e).value
                try screenFails(false, engine)
                if eFirst { await store.showCloud(p).value }

                XCTAssertEqual(store.recordJSON, erased, "the erase is the record held: \(why)")
                XCTAssertEqual(store.hold, drawable ? .readable : .heldUndrawn, why)
                XCTAssertEqual(store.cloudErase, "e2", why)
                XCTAssertEqual(store.erasures, 1, "counted once: \(why)")
                XCTAssertFalse(store.predatesErase, why)
            }
        }
    }

    func testAnOlderPreEraseAnswerNeverLandsOverAnOwnErase_EveryOrder_S63() async throws {
        let engine = try engine()
        let before = try weighed(engine)
        let older = try weighed(engine, days: ["2026-10-01", "2026-10-02"])
        let erased = try erased(before, engine)
        let e = HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 3)
        let p = HealthEngine.CloudView(record: older, erase: "e1", session: 1, order: 2)

        for drawable in [true, false] {
            for eFirst in [true, false] {
                let why = "own erase \(drawable ? "drawn" : "held undrawn"), \(eFirst ? "E then P" : "P then E")"
                try screenFails(false, engine)
                let store = try store(engine)
                await store.showCloud(HealthEngine.CloudView(record: before, erase: "e1", session: 1, order: 1)).value
                if !eFirst { await store.showCloud(p).value }
                try screenFails(!drawable, engine)
                await store.showErased(e).value
                try screenFails(false, engine)
                if eFirst { await store.showCloud(p).value }

                XCTAssertEqual(store.recordJSON, erased, why)
                XCTAssertEqual(store.erasures, 1, "own erase counted once: \(why)")
                XCTAssertFalse(store.predatesErase, why)
            }
        }
    }

    func testAnOwnCloudEraseCountsOnceWhenItsNewsLandsFirst_S63() async throws {
        let engine = try engine()
        let (store, before) = try await charted(engine)
        let erased = try erased(before, engine)

        await store.showCloud(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 3)).value
        XCTAssertEqual(store.erasures, 1, "the news lands the erase and counts it")
        await store.showErased(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 2)).value

        XCTAssertEqual(store.erasures, 1, "the erase's own stale result counts nothing more")
        XCTAssertFalse(store.predatesErase)
        XCTAssertEqual(store.recordJSON, erased)
    }

    func testAnOwnCloudEraseCountsOnceWhenItsNewsIsStampedFirst_S63() async throws {
        for drawable in [true, false] {
            let engine = try engine()
            let (store, before) = try await charted(engine)
            let erased = try erased(before, engine)
            await store.showCloud(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 2)).value
            XCTAssertEqual(store.erasures, 1, "the news lands the erase and counts it")
            try screenFails(!drawable, engine)
            await store.showErased(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 3)).value

            XCTAssertEqual(store.erasures, 1, "the erase's own later result counts nothing more (\(drawable ? "drawn" : "held"))")
            XCTAssertFalse(store.predatesErase)
            XCTAssertEqual(store.recordJSON, erased)
        }
    }

    func testAnEraseLandNeverCountedIsCountedByItsOwnResult_S63() async throws {
        let engine = try engine()
        try Data("null".utf8).write(to: folder.appending(path: "health-roadmap.json"))
        let store = try store(engine)
        XCTAssertNotNil(store.problem, "the phone's file is not a record")
        let erased = try erased(try weighed(engine), engine)

        await store.showCloud(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 1)).value
        XCTAssertEqual(store.recordJSON, erased)
        XCTAssertEqual(store.erasures, 0, "no epoch and no cloud erase before: no evidence, nothing counted")
        await store.showErased(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 2)).value

        XCTAssertEqual(store.erasures, 1, "land never counted e2, so its own result does")
        XCTAssertFalse(store.predatesErase)
    }

    func testAFailedOwnEraseResultWhoseEraseLandCountedCountsNothingMore_S63() async throws {
        let engine = try engine()
        let (store, before) = try await charted(engine)
        let erased = try erased(before, engine)
        await store.showCloud(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 2)).value
        await store.showCloud(HealthEngine.CloudView(record: erased, erase: "e2", session: 2, order: 3)).value
        XCTAssertEqual(store.erasures, 1, "the news counted it; the reopen's same erase is no evidence")

        await store.showErased(HealthEngine.CloudView(record: erased, erase: "e2", session: 1, order: 4), stillShown: { false }).value

        XCTAssertEqual(store.erasures, 1, "counted once")
        XCTAssertFalse(store.predatesErase, "the record shown is the erased one")
        XCTAssertEqual(store.recordJSON, erased)
    }

    /// A session's record is shown, then the source leaves for the phone's file, which holds `landing`.
    private func leave(_ store: RecordStore, session: Int, order: Int, showing record: String, for landing: String) async throws {
        await store.showCloud(try view(record, session: session, order: order)).value
        try Data(landing.utf8).write(to: folder.appending(path: "health-roadmap.json"))
        await store.showPhone().value
        XCTAssertNil(store.source.session, "the phone's file is shown")
        XCTAssertEqual(store.recordJSON, landing)
    }

    func testAPhoneLandingCountsTheClosedSessionsEraseOnce_US25_AC16g() async throws {
        let engine = try engine()
        let (store, before) = try await phoneShown(engine)
        let mine = try erased(before, engine)
        XCTAssertEqual(store.drawn?.erase, "[0,null]")
        let captured = store.screen
        try await leave(store, session: 1, order: 1, showing: before, for: mine)
        XCTAssertEqual(store.erasures, 1, "the phone landing counts the erase")

        await store.showErased(try view(mine, session: 1, order: 2), stillShown: { false }).value

        XCTAssertEqual(store.erasures, 1, "its own result counts nothing more")
        XCTAssertFalse(store.predatesErase)
        XCTAssertEqual(store.hold, .readable)
        XCTAssertNil(store.source.session, "the phone's file stays the source")
        XCTAssertEqual(store.recordJSON, mine)
        guard case .refused = await store.apply(.add(metric: "weight", value: 81, day: "2026-10-03"), as: captured) else { return XCTFail("work from before the erase was saved") }
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 82, day: "2026-10-04")))

        await store.showErased(try view(mine, session: 1, order: 3), stillShown: { false }).value
        XCTAssertEqual(store.erasures, 2, "the landing answers for one result only")
        XCTAssertTrue(store.predatesErase)
    }

    func testTwoConsecutiveErasesInvalidateWorkTakenBetweenThem_US25_AC16g() async throws {
        let engine = try engine()
        let (store, before) = try await phoneShown(engine)
        let first = try erased(before, engine), second = try erased(first, engine)
        try await leave(store, session: 1, order: 1, showing: before, for: first)
        let between = store.screen, marked = store.mark
        try await leave(store, session: 2, order: 2, showing: first, for: second)
        XCTAssertEqual(store.erasures, 2, "each erase is counted as it lands")

        await store.showErased(try view(second, session: 2, order: 4), stillShown: { false }).value
        await store.showErased(try view(first, session: 1, order: 3), stillShown: { false }).value

        XCTAssertEqual(store.erasures, 2, "neither result counts its erase again")
        XCTAssertFalse(store.predatesErase)
        XCTAssertFalse(marked.holds(at: store.mark))
        guard case .refused = await store.apply(.add(metric: "weight", value: 81, day: "2026-10-03"), as: between) else { return XCTFail("work from between the erases was saved") }
        XCTAssertEqual(store.recordJSON, second)
    }

    func testALateEraseResultStillMarksANewerSessionsRecordWithoutThatErase_US25_AC16g() async throws {
        let engine = try engine()
        let (store, before) = try await phoneShown(engine)
        let mine = try erased(before, engine)
        try await leave(store, session: 1, order: 1, showing: before, for: mine)
        await store.showCloud(try view(before, session: 2, order: 2)).value
        XCTAssertEqual(store.recordJSON, before)
        let counted = store.erasures

        await store.showErased(try view(mine, session: 1, order: 3), stillShown: { false }).value

        XCTAssertEqual(store.erasures, counted + 1, "the record shown does not hold the erase")
        XCTAssertEqual(store.hold, .predatesErase)
        XCTAssertEqual(store.source.session, 2, "session 2's record stays")
        XCTAssertEqual(store.recordJSON, before)
    }

    func testARemoteEraseAtTheSameEpochDoesNotDischargeMyErase_US25_AC16j() async throws {
        let engine = try engine()
        let (store, before) = try await phoneShown(engine)
        let now = Date.now
        let mine = try erased(before, engine, at: now), theirs = try erased(before, engine, at: now.addingTimeInterval(1))
        XCTAssertEqual(try identity(mine).epoch, try identity(theirs).epoch)
        XCTAssertNotEqual(try identity(mine).erase, try identity(theirs).erase)
        try await leave(store, session: 1, order: 1, showing: before, for: theirs)
        XCTAssertEqual(store.erasures, 1)

        await store.showErased(try view(mine, session: 1, order: 2), stillShown: { false }).value

        XCTAssertEqual(store.erasures, 2, "only the other device's erase landed, so mine still counts")
        XCTAssertTrue(store.predatesErase)
    }

    func testAFailedEraseAfterADifferentPhoneLandingStillHoldsTheRecord_US25_AC16g() async throws {
        let engine = try engine()
        let before = try weighed(engine)
        let landed = try erased(before, engine), later = try erased(landed, engine)
        let results: [(why: String, view: HealthEngine.CloudView?)] = [
            ("a later erase", try view(later, session: 1, order: 2)),
            ("the same identity from another session", try view(landed, session: 2, order: 2)),
            ("no view", nil),
        ]
        for result in results {
            let (store, before) = try await phoneShown(engine)
            try await leave(store, session: 1, order: 1, showing: before, for: landed)

            await store.showErased(result.view, stillShown: { false }).value

            XCTAssertEqual(store.erasures, 2, result.why)
            XCTAssertEqual(store.hold, .predatesErase, result.why)
            XCTAssertNil(store.readable, result.why)
            guard case .refused = await store.apply(.add(metric: "weight", value: 81, day: "2026-10-03")) else { return XCTFail("saved: \(result.why)") }
            await store.showPhone().value
            XCTAssertEqual(store.hold, .readable, "a record that newly lands ends the hold: \(result.why)")
        }
    }

    func testAPhoneLandingFromAnEngineWithoutTheEraseIdentityStillHoldsTheRecord_US25_AC16g() async throws {
        let engine = try engine(sendsErase: false)
        let (store, before) = try await phoneShown(engine)
        let mine = try erased(before, engine)
        XCTAssertNil(store.drawn?.erase)
        try await leave(store, session: 1, order: 1, showing: before, for: mine)
        XCTAssertEqual(store.erasures, 1)

        await store.showErased(try view(mine, session: 1, order: 2), stillShown: { false }).value

        XCTAssertEqual(store.erasures, 2, "nothing says which erase landed")
        XCTAssertTrue(store.predatesErase)
    }

    func testAnEraseWithNoRecordIsStillCountedAndPredatesAfterAPhoneErase_AC16g() async throws {
        let engine = try engine()
        let store = try store(engine)
        guard case .erased = await store.erasePhone(historyJSON: nil, keepChat: { _ in true }) else { return XCTFail("not erased") }
        XCTAssertEqual(store.erasures, 1)

        await store.showErased(nil).value

        XCTAssertEqual(store.erasures, 2, "an erase with no record is counted (AC16g)")
        XCTAssertTrue(store.predatesErase, "and the record shown is marked as predating it")
    }

    func testAStaleOwnEraseUnderALaterEraseIsStillCounted_S63() async throws {
        let engine = try engine()
        let (store, before) = try await charted(engine)
        let first = try erased(before, engine), second = try erased(first, engine)

        await store.showCloud(HealthEngine.CloudView(record: second, erase: "e3", session: 1, order: 3)).value
        XCTAssertEqual(store.erasures, 1, "e3 landed and counted")
        await store.showErased(HealthEngine.CloudView(record: first, erase: "e2", session: 1, order: 2)).value

        XCTAssertEqual(store.erasures, 2, "e2 was never counted: its own result counts it")
        XCTAssertFalse(store.predatesErase)
        XCTAssertEqual(store.recordJSON, second)
    }


    func testARemoteEraseMovesTheCountTheOpenChatDropsOn() async throws {
        let engine = try engine()
        let (store, before) = try await charted(engine)
        let askedAt = store.erasures, asked = store.mark

        await store.showCloud(HealthEngine.CloudView(record: try erased(before, engine), erase: "e2", session: 1, order: 2)).value

        XCTAssertNotEqual(store.erasures, askedAt, "the chat's onChange and live() see the erase")
        XCTAssertFalse(asked.holds(at: store.mark), "a reply's edits never apply to the erased record")
        await store.showCloud(HealthEngine.CloudView(record: store.recordJSON, erase: "e2", session: 1, order: 3)).value
        XCTAssertEqual(store.erasures, askedAt + 1)
    }

    func testASwitchToAnotherEraseMovesTheCountButKeepsHealthUnitsAndQuestions() async throws {
        let suite = "RemoteEraseTakenInTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let memory = HealthSyncMemory(defaults: defaults)
        let health = FakeHealthStore()
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try store(engine)
        let tokens = TokenStore(service: "test.\(UUID().uuidString)")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        let appleHealth = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)
        let eraser = DataEraser(store: store, sync: sync, chat: ChatHistoryStore(engine: engine, folder: folder, deviceId: "test"),
                                reminders: nil, health: appleHealth, live: nil)
        let units = UnitChoices().setting("weight", to: "conventional")
        store.publish(units)
        await appleHealth.connect()
        XCTAssertTrue(appleHealth.connected)

        let pending = PhoneFiles(record: nil, pending: nil)
        let recordA = try weighed(engine)
        store.link(.init(account: "dropbox:A", pending: pending))
        await store.showCloud(HealthEngine.CloudView(record: recordA, erase: "e-a", session: 1)).value
        await appleHealth.refresh()
        let counted = store.erasures
        store.link(.init(account: "googleDrive:B", pending: pending))
        await store.showCloud(HealthEngine.CloudView(record: try erased(recordA, engine), erase: "e-b", session: 2)).value
        await appleHealth.refresh()

        XCTAssertEqual(store.erasures, counted + 1, "the switch moves the count")
        XCTAssertTrue(appleHealth.connected, "Apple Health stays connected")
        XCTAssertTrue(memory.connected)
        XCTAssertEqual(health.stops, 0, "nothing stopped observing")
        XCTAssertEqual(store.unitChoices, units, "the per-test units are kept")
        XCTAssertEqual(UnitChoices.saved(), units, "and saved")
        XCTAssertEqual(eraser.startsOver, 0, "the after-erase questions do not start")
        XCTAssertNil(eraser.held, "no erase words")
    }
}
