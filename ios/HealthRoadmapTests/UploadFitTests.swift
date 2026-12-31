import XCTest
@testable import HealthRoadmap

extension CloudFixtures {
    /// A person of 60.
    @MainActor func person(_ screenings: [String: String] = [:]) throws -> [String: Any] {
        var record = try record(days: [], device: "phone")
        record["profile"] = (record["profile"] as? [String: Any] ?? [:]).merging(["birthYear": 1966, "birthMonth": 1]) { $1 }
        record["screenings"] = (record["screenings"] as? [String: Any] ?? [:]).merging(screenings) { $1 }
        return record
    }
}

/// US-13 AC31: the FIT row in the upload review and the Inbox review. Synthetic values only.
@MainActor
final class UploadFitTests: XCTestCase, CloudFixtures {
    typealias Kit = UploadTestKit
    typealias Drive = UploadPageTests.Drive

    nonisolated static func report(_ result: String = "Negative", day: String = "2026-10-02", symptoms: String = "", values: String = "") -> String {
        #"{"classification":"lab_report","reportDate":"2026-10-02","values":[\#(values)],"additionalValues":[],"unrecognized":[],"document":null,"stoolTests":[{"name":"FIT","result":"\#(result)","range":"","flag":"","day":"\#(day)","unit":"","symptoms":"\#(symptoms)","previous":false}]}"#
    }

    private let colonoscopy = ["colorectalMethod": "colonoscopy_10yr", "colorectalLastDate": "2020-03", "colorectalResult": "normal"]

    private func drive(_ report: String, _ screenings: [String: String] = [:]) throws -> Drive {
        var drive = try Drive(record: EngineNatives.json(person(screenings)))
        drive.pick(["Lab report"])
        drive.read("Lab report", report)
        return drive
    }

    private func fit(_ drive: Drive) throws -> UploadViewFit { try XCTUnwrap(drive.page().fits?.first) }

    private func reviewedFits(_ page: UploadView) throws -> [String]? {
        let event = try JSONSerialization.jsonObject(with: Data(UploadAction.saveEvent(promised: page.reviewed, fits: page.fits).utf8)) as? [String: Any]
        return event?["reviewedFits"] as? [String]
    }

    func testAClearFitIsTickedAndSaveNamesOnlyTheRowsShownReady() throws {
        var drive = try drive(Self.report())
        let page = try drive.page(), row = try fit(drive)
        XCTAssertEqual([row.title, row.printed, row.day, row.dayLabel, row.line], ["Colorectal screening: FIT test", "Negative", "2026-10-02", "Day of the test", nil])
        XCTAssertEqual(row.screening?.checked, true)
        XCTAssertEqual(row.screening?.result?.value, "normal")
        XCTAssertEqual(row.screening?.result?.options.map(\.label), ["Select...", "Normal", "Abnormal", "Awaiting results"])
        XCTAssertEqual(page.save.label, "Save 1 value")
        XCTAssertTrue(page.notices.isEmpty)
        XCTAssertEqual(try reviewedFits(page), ["Lab report"])

        drive.step(UploadAction.fitTick(fileId: "Lab report", on: false).event(now: UploadPageTests.now))
        let unticked = try drive.page()
        XCTAssertEqual(unticked.save.enabled, false)
        XCTAssertEqual(try reviewedFits(unticked), [])
    }

    func testAReportWithNoStoolTestSendsNoFitList() throws {
        var drive = try Drive(record: EngineNatives.json(person()))
        drive.pick(["Lab report"])
        drive.read("Lab report", UploadPageTests.lab(values: UploadPageTests.ldl))
        XCTAssertNil(try drive.page().fits)
        XCTAssertNil(try reviewedFits(drive.page()))
    }

    func testSymptomsAskForTheTickAndTheResult() throws {
        var drive = try drive(Self.report(symptoms: "Bleeding"))
        XCTAssertEqual(try fit(drive).screening?.checked, false)
        XCTAssertNotNil(try fit(drive).line)
        drive.step(UploadAction.fitTick(fileId: "Lab report", on: true).event(now: UploadPageTests.now))
        XCTAssertEqual(try fit(drive).screening?.result?.value, "")
        XCTAssertFalse(try fit(drive).ready)
        drive.step(UploadAction.fitResult(fileId: "Lab report", value: "normal").event(now: UploadPageTests.now))
        XCTAssertTrue(try fit(drive).ready)
    }

    func testAWrongDayKeepsThePickerAndSaysWhy() throws {
        var drive = try drive(Self.report(), ["colorectalMethod": "fit_annual", "colorectalLastDate": "2026-05", "colorectalResult": "normal"])
        drive.step(UploadAction.documentDate(fileId: "Lab report", day: "2026-04-30").event(now: UploadPageTests.now))
        let wrong = try fit(drive)
        XCTAssertEqual([wrong.day, wrong.line], ["2026-04-30", "The test day must be later than your saved screening date."])
        XCTAssertEqual(wrong.screening?.disabled, true)
        drive.step(UploadAction.documentDate(fileId: "Lab report", day: "2026-09-20").event(now: UploadPageTests.now))
        XCTAssertTrue(try fit(drive).ready)
    }

    func testAnUnclearReadAndAStoredColonoscopyOfferNoTick() throws {
        for drive in [try drive(Self.report("borderline")), try drive(Self.report("Positive"), colonoscopy)] {
            let row = try fit(drive)
            XCTAssertNil(row.screening)
            XCTAssertNotNil(row.line)
            XCTAssertEqual(try reviewedFits(drive.page()), [])
        }
    }

    func testTheUploadSavesTheFitAsItsOnlyTickAndCountsAsAnOwnSave() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "Fit \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        try Data(EngineNatives.json(person()).utf8).write(to: RecordStore.file(in: folder))
        StubHTTP.handler = { _ in Kit.read("{\"accepted\":true}\n{\"status\":200,\"body\":{\"success\":true,\"data\":\(Self.report())}}\n") }
        let store = try RecordStore(folder: folder, engine: HealthEngine(session: StubHTTP.session()), deviceId: "ios-test")
        let upload = UploadSession(engine: store.engine, store: store, sender: LabReadSender(attest: Kit.client()), frame: .milliseconds(1))
        let page = { () -> UploadView? in if case .drawn(let text) = upload.model.state { upload.page(text) } else { nil } }
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        try await Kit.until("read") { page()?.save.enabled == true }
        let saves = store.ownSaves
        upload.send(.save)
        try await Kit.until("done") { page()?.done != nil }
        XCTAssertEqual(page()?.done?.line, "Saved 1 value.")
        XCTAssertEqual(store.ownSaves, saves + 1)
        let saved = try JSONSerialization.jsonObject(with: Data(contentsOf: RecordStore.file(in: folder))) as? [String: Any]
        XCTAssertEqual(colorectal(saved), ["fit_annual", "2026-10-02", "normal"])
    }

    func testTheInboxReviewSavesTheFitAndIsNotOfferedAgain_US82() async throws {
        let kit = try InboxKit(record: person())
        defer { kit.cleanUp() }
        kit.cloud.answers = { _ in Kit.read(#"{"status":200,"body":{"success":true,"data":\#(Self.report("Positive"))}}"# + "\n") }
        let (_, sync, inbox) = try await kit.waiting(1)
        let review = try await kit.review(inbox)
        try await Kit.until("the review is drawn") { kit.page(review)?.save.enabled == true }
        XCTAssertEqual(kit.page(review)?.fits?.first?.screening?.result?.value, "abnormal")
        review.session.send(.save)
        try await Kit.until("saved") { kit.page(review)?.done != nil }
        inbox.finish(review, .closed)
        try await Kit.until("nothing is offered") { inbox.view?.line == nil && !inbox.busy }
        await sync.background()
        XCTAssertEqual(colorectal(kit.cloud.dropbox.record), ["fit_annual", "2026-10-02", "abnormal"])
    }

    private func colorectal(_ record: [String: Any]?) -> [String?] {
        let screenings = record?["screenings"] as? [String: Any]
        return ["colorectalMethod", "colorectalLastDate", "colorectalResult"].map { screenings?[$0] as? String }
    }

    func testShootTheFitRow() throws {
        guard let out = ProcessInfo.processInfo.environment["UPLOAD_SHOTS"] else { throw XCTSkip("no shots folder") }
        var wrong = try drive(Self.report(), ["colorectalMethod": "fit_annual", "colorectalLastDate": "2026-05", "colorectalResult": "normal"])
        wrong.step(UploadAction.documentDate(fileId: "Lab report", day: "2026-04-30").event(now: UploadPageTests.now))
        let pages = [("normal", try drive(Self.report())), ("wrong-day", wrong), ("symptoms", try drive(Self.report(symptoms: "Bleeding"))),
                     ("colonoscopy", try drive(Self.report("Positive"), colonoscopy)), ("unclear", try drive(Self.report("borderline")))]
        for (name, drive) in pages {
            try UploadReviewShots.shoot(drive.page(), to: "\(out)/fit-\(name)-light.png")
        }
        try UploadReviewShots.shoot(pages[0].1.page(), style: .dark, to: "\(out)/fit-normal-dark.png")
        try UploadReviewShots.shoot(pages[0].1.page(), size: .accessibility3, to: "\(out)/fit-normal-xxxl.png")
    }
}
