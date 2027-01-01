import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-13 AC33: a letter's screening row in the upload review and the Inbox review. Synthetic values only.
@MainActor
final class UploadLetterScreeningTests: XCTestCase, CloudFixtures {
    typealias Kit = UploadTestKit
    typealias Drive = UploadPageTests.Drive

    nonisolated static func scan(_ screening: String = "colorectal", _ type: String = "colonoscopy", date: String? = "2026-10-02") -> String {
        let day = date.map { "\"\($0)\"" } ?? "null"
        return ###"{"classification":"scan_result","reportDate":null,"values":[],"additionalValues":[],"document":{"classification":"scan_result","title":"Invented scan","documentDate":\###(day),"contentMarkdown":"Invented.","metadata":{"screeningType":"\###(screening)","scanType":"\###(type)"}}}"###
    }

    private func drive(_ scan: String, _ screenings: [String: String] = [:]) throws -> Drive {
        var drive = try Drive(record: EngineNatives.json(person(screenings)))
        drive.pick(["Scan report"])
        drive.read("Scan report", scan)
        return drive
    }

    private func reviewed(_ page: UploadView) throws -> [String]? {
        let event = try JSONSerialization.jsonObject(with: Data(UploadAction.saveEvent(promised: page.reviewed, fits: page.fits, letters: page.letters).utf8)) as? [String: Any]
        return event?["reviewedLetters"] as? [String]
    }

    func testALetterIsTickedAndSaveNamesItOnceItsResultIsAnswered() throws {
        var drive = try drive(Self.scan())
        let page = try drive.page(), row = try XCTUnwrap(page.letters?.first)
        XCTAssertEqual([row.title, row.day, row.dayLabel, row.line], ["Update colorectal screening date to 2 Oct 2026", "2026-10-02", "Document date", nil])
        XCTAssertEqual(row.screening?.checked, true)
        XCTAssertEqual(row.screening?.result?.options.map(\.label), ["Select...", "Normal", "Abnormal", "Awaiting results"])
        XCTAssertNotNil(row.screening?.result?.hint)
        XCTAssertEqual(try reviewed(page), [])

        drive.step(UploadAction.fitResult(fileId: "Scan report", value: "normal").event(now: UploadPageTests.now))
        XCTAssertEqual(try reviewed(drive.page()), ["Scan report"])
        drive.step(UploadAction.documentDate(fileId: "Scan report", day: "2026-09-20").event(now: UploadPageTests.now))
        XCTAssertEqual(try drive.page().letters?.first?.title, "Update colorectal screening date to 20 Sep 2026")
        drive.step(UploadAction.fitTick(fileId: "Scan report", on: false).event(now: UploadPageTests.now))
        XCTAssertEqual(try reviewed(drive.page()), [])
    }

    func testAnEarlierDayKeepsThePickerUntilTheDateIsCorrected() throws {
        var drive = try drive(Self.scan(), ["colorectalMethod": "colonoscopy_10yr", "colorectalLastDate": "2024-05"])
        drive.step(UploadAction.fitResult(fileId: "Scan report", value: "normal").event(now: UploadPageTests.now))
        XCTAssertEqual(try reviewed(drive.page()), ["Scan report"])
        for day in ["2024-05-01", "2024-04-30"] {
            drive.step(UploadAction.documentDate(fileId: "Scan report", day: day).event(now: UploadPageTests.now))
            let page = try drive.page(), row = try XCTUnwrap(page.letters?.first)
            XCTAssertEqual(row.day, day)
            XCTAssertEqual(row.dayLabel, "Document date")
            XCTAssertEqual(row.pickerLine, "Set the date")
            XCTAssertEqual(row.screening?.checked, false)
            XCTAssertEqual(row.screening?.disabled, true)
            XCTAssertNil(row.screening?.result)
            XCTAssertEqual(row.line, "The document date must be later than your saved screening date.")
            XCTAssertFalse(row.ready)
            XCTAssertEqual(try reviewed(page), [])
        }
        drive.step(UploadAction.documentDate(fileId: "Scan report", day: "2026-09-20").event(now: UploadPageTests.now))
        XCTAssertEqual(try reviewed(drive.page()), ["Scan report"])
    }

    func testVoiceOverIdentifiesEachLetterForTheSameScreening() throws {
        var drive = try Drive(record: EngineNatives.json(person()))
        drive.pick(["First", "Second"])
        for id in ["First", "Second"] {
            drive.read(id, Self.scan().replacingOccurrences(of: "Invented scan", with: "\(id) report"))
        }
        let page = try drive.page(), rows = try XCTUnwrap(page.letters)
        XCTAssertEqual(rows.count, 2)
        for row in rows {
            XCTAssertNotNil(row.screening?.result)
            XCTAssertNotNil(row.day)
            XCTAssertEqual(row.documentHint(in: page), "\(row.fileId) report")
        }
    }

    func testALetterThatNamesNoScreeningSendsNoList() throws {
        var drive = try Drive(record: EngineNatives.json(person()))
        drive.pick(["Letter"])
        drive.read("Letter", UploadPageTests.letter())
        XCTAssertNil(try drive.page().letters)
        XCTAssertNil(try reviewed(drive.page()))
    }

    func testTheInboxReviewSavesTheScreening_US82() async throws {
        let kit = try InboxKit(record: person())
        defer { kit.cleanUp() }
        kit.cloud.answers = { _ in Kit.read(#"{"status":200,"body":{"success":true,"data":\#(Self.scan("breast", "mammogram"))}}"# + "\n") }
        let (_, sync, inbox) = try await kit.waiting(1)
        let review = try await kit.review(inbox)
        try await Kit.until("the review is drawn") { kit.page(review)?.letters?.first?.screening?.checked == true }
        let file = try XCTUnwrap(kit.page(review)?.letters?.first?.fileId)
        review.session.send(.fitResult(fileId: file, value: "normal"))
        review.session.send(.save)
        try await Kit.until("saved") { kit.page(review)?.done != nil }
        inbox.finish(review, .closed)
        try await Kit.until("nothing is offered") { inbox.view?.line == nil && !inbox.busy }
        await sync.background()
        let screenings = kit.cloud.dropbox.record["screenings"] as? [String: Any]
        XCTAssertEqual(["breastFrequency", "breastLastDate", "breastResult"].map { screenings?[$0] as? String }, ["annual", "2026-10-02", "normal"])
    }

    func testShootTheLetterRow() throws {
        guard let out = ProcessInfo.processInfo.environment["UPLOAD_SHOTS"] else { throw XCTSkip("no shots folder") }
        var answered = try drive(Self.scan())
        answered.step(UploadAction.fitResult(fileId: "Scan report", value: "normal").event(now: UploadPageTests.now))
        let abnormal = ["colorectalMethod": "colonoscopy_10yr", "colorectalLastDate": "2024-05", "colorectalResult": "abnormal"]
        let first = try drive(Self.scan())
        for (name, drive) in [("first", first), ("answered", answered), ("undated", try drive(Self.scan(date: nil))), ("not-taken", try drive(Self.scan(), abnormal))] {
            try UploadReviewShots.shoot(drive.page(), to: "\(out)/letter-\(name)-light.png")
        }
        try UploadReviewShots.shoot(first.page(), style: .dark, to: "\(out)/letter-first-dark.png")
        try UploadReviewShots.shoot(first.page(), size: .accessibility3, to: "\(out)/letter-first-xxxl.png")
        try UploadReviewShots.shoot(answered.page(), open: ["Scan report"], to: "\(out)/letter-answered-open.png")
    }
}
