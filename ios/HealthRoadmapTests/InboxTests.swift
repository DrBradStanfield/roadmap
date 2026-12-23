import XCTest
@testable import HealthRoadmap

@MainActor
private final class SpySDK: AnalyticsSDK {
    var events: [String] = []
    func mask(_ view: UIView) {}
    func start(projectId: String) -> Bool { true }
    func screen(_ name: String) {}
    func event(_ name: String) { events.append(name) }
}

/// US-82 AC13: the app's side of the Inbox, over the real engine with a simulated Dropbox and server.
@MainActor
final class InboxTests: XCTestCase, CloudFixtures {
    private var kit: InboxKit!

    override func setUp() async throws { kit = try InboxKit(record: record(days: ["2026-10-01"], device: "web")) }
    override func tearDown() async throws { kit.cleanUp() }

    private func until(_ what: String, line: UInt = #line, _ check: () async -> Bool) async throws { try await UploadTestKit.until(what, line: line, check) }
    private var ldl: [Double] { ((kit.cloud.dropbox.record["labValues"] as? [[String: Any]]) ?? []).filter { $0["metricName"] as? String == "ldl" }.compactMap { $0["value"] as? Double } }

    func testOffItOffersTheCardAndAsksDropboxNothing() async throws {
        kit.add(1)
        let (_, sync, inbox) = try kit.launch()
        XCTAssertNil(inbox.view)
        await sync.start()
        await inbox.run(.auto)
        XCTAssertEqual(inbox.view?.settings.checked, false)
        XCTAssertEqual(inbox.view?.consent?.paragraphs.count, 3)
        XCTAssertNil(inbox.view?.line)
        XCTAssertFalse(kit.hasList)
    }

    func testABacklogIsReadReviewedAndSavedOnceAndARelaunchOffersNothing() async throws {
        kit.add(1, 2)
        let (_, sync, inbox) = try kit.launch()
        let sdk = SpySDK()
        inbox.analytics = Analytics(sdk: sdk, projectId: "abc", testing: false)
        inbox.analytics?.start(in: UIWindow())
        await sync.start()
        await inbox.run(.auto)
        await inbox.run(.enable)
        XCTAssertEqual(inbox.view?.settings.checked, true)
        XCTAssertEqual(inbox.view?.line, InboxLine(text: "2 files were already in your Inbox.", detail: "report 1.png, report 2.png", label: "Read them", command: "press"))
        XCTAssertTrue(kit.cloud.bodies.isEmpty, "nothing is read before the press")

        await inbox.run(.line("press"))
        XCTAssertEqual(kit.cloud.bodies.count, 2)
        XCTAssertTrue(kit.cloud.bodies.allSatisfy { $0.contains(#""inbox":true"#) && $0.contains(#""ownDates":true"#) && !$0.contains("undatedPrev") })
        XCTAssertEqual(inbox.view?.line?.label, "Review")

        let review = try await kit.review(inbox)
        XCTAssertEqual(review.decline, "Don't add these")
        try await until("the review is drawn") { kit.page(review)?.save.enabled == true }
        review.session.send(.save)
        try await until("saved") { kit.page(review)?.done != nil }
        inbox.finish(review, .closed)
        XCTAssertNil(inbox.review)
        try await until("nothing is offered") { inbox.view?.line == nil && !inbox.busy }
        try await until("the save is named") { sdk.events.count >= 3 }
        XCTAssertEqual(sdk.events, ["Inbox turned on", "Inbox file read", "Inbox results saved"])
        await sync.background()
        XCTAssertEqual(ldl.sorted(), [3.1, 3.2])
        XCTAssertEqual(kit.cloud.dropbox.documents.count, 2, "each original is filed")

        let again = try kit.launch()
        await again.sync.start()
        await again.inbox.run(.auto)
        XCTAssertEqual(again.inbox.view?.settings.checked, true)
        XCTAssertNil(again.inbox.view?.line)
        XCTAssertEqual(kit.cloud.bodies.count, 2, "no file is read twice")
    }

    func testClosingKeepsTheResultsAndDecliningNeverOffersThemAgain() async throws {
        let (store, _, inbox) = try await kit.waiting(1)
        let line = inbox.view?.line
        let first = try await kit.review(inbox)
        inbox.finish(first, .closed)
        inbox.finish(first, .declined)
        try await until("offered again") { inbox.view?.line == line && !inbox.busy }
        XCTAssertNil(store.pinned, "the review let the record go")

        let second = try await kit.review(inbox)
        XCTAssertFalse(first === second)
        inbox.finish(second, .declined)
        try await until("gone") { inbox.view?.line == nil && !inbox.busy }
        await inbox.run(.open)
        XCTAssertNil(inbox.view?.line)
        XCTAssertTrue(ldl.isEmpty)
    }

    func testTurningItOffDeletesTheListAndClosesTheReview() async throws {
        let (store, _, inbox) = try await kit.waiting(1)
        _ = try await kit.review(inbox)
        XCTAssertNotNil(store.pinned)
        await inbox.run(.off)
        try await until("the review closed") { inbox.review == nil }
        XCTAssertFalse(kit.hasList)
        XCTAssertEqual(inbox.view?.settings.checked, false)
        XCTAssertNil(store.pinned)
    }

    func testStopSharingTurnsTheInboxOffEvenBeforeTheCloudOpens() async throws {
        for opened in [true, false] {
            let kit = try InboxKit(record: record(days: ["2026-10-01"], device: "web"))
            defer { kit.cleanUp() }
            let first = try await kit.waiting(1)
            XCTAssertTrue(kit.hasList)
            let app = opened ? first : try kit.launch()
            await app.inbox.stopSharing()
            XCTAssertFalse(kit.hasList)

            kit.add(2)
            let next = try kit.launch()
            await next.sync.start()
            await next.inbox.run(.auto)
            XCTAssertEqual(next.inbox.view?.settings.checked, false)
            XCTAssertEqual(kit.cloud.bodies.count, 1, "no new file is sent")
        }
    }

    func testADisconnectHidesTheInboxClosesItsReviewAndDeletesTheList() async throws {
        let (_, sync, inbox) = try await kit.waiting(1)
        _ = try await kit.review(inbox)
        let outcome = await sync.disconnectOutcome()
        XCTAssertEqual(outcome, .done(copied: true))
        try await until("hidden") { inbox.review == nil && inbox.view == nil }
        XCTAssertFalse(kit.hasList)
    }

    func testAReadIsCancelledWhenTheInboxIsTurnedOff() async throws {
        kit.add(1)
        let (_, sync, inbox) = try kit.launch()
        kit.cloud.answers = { _ in .init(hang: true) }
        await sync.start()
        await inbox.run(.auto)
        await inbox.run(.enable)
        let reading = Task { await inbox.run(.line("press")) }
        try await until("reading") { kit.cloud.bodies.count == 1 && inbox.busy }
        XCTAssertEqual(inbox.view?.line?.text, "Reading your new files…", "progress shows while it reads")
        let stopped = StubHTTP.stopped
        await inbox.run(.off)
        await reading.value
        try await until("the request stopped") { StubHTTP.stopped > stopped }
        XCTAssertFalse(kit.hasList)
    }

    func testAFileThisPhoneCannotOpenIsNamedOnceAndNeverSent() async throws {
        kit.cloud.files = [("id:1", "broken.pdf", Data("not a pdf".utf8))]
        let (_, sync, inbox) = try kit.launch()
        await sync.start()
        await inbox.run(.auto)
        await inbox.run(.enable)
        await inbox.run(.line("press"))
        XCTAssertEqual(inbox.view?.line, InboxLine(text: "We couldn't read broken.pdf.", detail: nil, label: "OK", command: "acknowledge"))
        XCTAssertTrue(kit.cloud.bodies.isEmpty)
        await inbox.run(.line("acknowledge"))
        XCTAssertNil(inbox.view?.line)
    }

    func testAnEngineWithoutTheInboxShowsNothing() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + "\n;HealthEngine = Object.fromEntries(Object.entries(HealthEngine).filter(([name]) => !name.startsWith('inbox')));"
        let (_, sync, inbox) = try kit.launch(engine: HealthEngine(source: source, sourceURL: nil, session: StubHTTP.session()))
        await sync.start()
        XCTAssertTrue(sync.recordOpen)
        await inbox.run(.auto)
        XCTAssertNil(inbox.view)
    }

    func testTheReviewSheetOpensOverNothingAndIsClosedOnlyByItsOwnEvent() async throws {
        let (_, _, inbox) = try await kit.waiting(1)
        let review = try await kit.review(inbox)
        typealias P = MyDataView.Presented
        let up = MyDataView.transition(P(), .show(.inboxReview(review)))
        XCTAssertEqual(up.up.shown, .inboxReview)
        XCTAssertTrue(up.sheetUp)
        XCTAssertEqual(MyDataView.transition(P(up: .sheet(.settings)), .show(.inboxReview(review))).up.shown, .sheet(.settings))
        XCTAssertEqual(MyDataView.transition(up, .closed(.sheet(.labs))).up.shown, .inboxReview)
        XCTAssertEqual(MyDataView.transition(up, .refused("Held")).held, "Held")
        XCTAssertNil(MyDataView.transition(up, .closed(.inboxReview)).up.shown)
        inbox.finish(review, .closed)
    }

    func testTheLineHoldsStillUntilNothingIsInTheWay() async {
        var sheets = 3
        let settled = await InboxLineHold.still(checking: .milliseconds(1)) { sheets -= 1; return sheets > 0 }
        XCTAssertTrue(settled)
        XCTAssertEqual(sheets, 0, "it waited for the sheet")
        let replaced = Task { await InboxLineHold.still(checking: .milliseconds(1)) { true } }
        replaced.cancel()
        let value = await replaced.value
        XCTAssertFalse(value, "a newer line takes the turn")
    }
}
