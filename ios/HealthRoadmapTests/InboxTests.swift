import SwiftUI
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

    func testItStartsOnAndAsksBeforeItReadsAnything_US82_AC10() async throws {
        kit.add(1)
        let (_, sync, inbox) = try kit.launch()
        XCTAssertNil(inbox.view)
        await sync.start()
        await inbox.run(.auto)
        let view = try XCTUnwrap(inbox.view)
        XCTAssertTrue(view.settings.checked)
        XCTAssertTrue(view.ask)
        XCTAssertEqual(view.consent?.accept, "Agree")
        XCTAssertNil(view.line)
        XCTAssertNotNil(view.picker)
        XCTAssertTrue(kit.cloud.bodies.isEmpty)
        XCTAssertFalse(kit.hasList)
        XCTAssertNil(kit.setting)
    }

    func testAnEmptyInboxAsksNothing_US82_AC10() async throws {
        let (_, sync, inbox) = try kit.launch()
        await sync.start()
        await inbox.run(.auto)
        XCTAssertEqual(inbox.view?.settings.checked, true)
        XCTAssertEqual(inbox.view?.ask, false)
    }

    func testAnEarlierUploadLabsAgreementReadsAtOnce_US82_AC14() async throws {
        kit.add(1)
        AIConsent.labUpload.give()
        let (_, sync, inbox) = try kit.launch()
        await sync.start()
        await inbox.run(.auto)
        XCTAssertEqual(inbox.view?.ask, false)
        XCTAssertEqual(kit.cloud.bodies.count, 1)
        XCTAssertEqual(inbox.view?.line?.label, "Review")
    }

    func testNotNowStaysOffAfterARelaunch_US82_AC14() async throws {
        kit.add(1)
        let first = try kit.launch()
        await first.sync.start()
        await first.inbox.run(.auto)
        await first.inbox.run(.off)
        XCTAssertEqual(first.inbox.view?.settings.checked, false)
        XCTAssertNil(first.inbox.view?.picker)
        await first.sync.background()
        XCTAssertEqual(kit.setting, false)

        let next = try kit.launch()
        await next.sync.start()
        await next.inbox.run(.auto)
        XCTAssertEqual(next.inbox.view?.settings.checked, false)
        XCTAssertEqual(next.inbox.view?.ask, false)
        XCTAssertEqual(kit.cloud.listings, 1)
        XCTAssertTrue(kit.cloud.bodies.isEmpty)

        await next.inbox.run(.open)
        XCTAssertEqual(next.inbox.view?.ask, true, "the switch asks again")
        XCTAssertEqual(next.inbox.view?.settings.checked, false, "and stays off until the answer")
        XCTAssertTrue(kit.cloud.bodies.isEmpty)
        await next.inbox.run(.enable)
        XCTAssertEqual(next.inbox.view?.settings.checked, true)
        XCTAssertEqual(kit.cloud.bodies.count, 1)
    }

    func testTheAnswerIsSavedAsAnyEditIsAndTheNextEditKeepsIt_US82_AC14() async throws {
        kit.add(1)
        let (store, sync, inbox) = try kit.launch()
        await sync.start()
        await inbox.run(.auto)
        await inbox.run(.enable)
        let kept = { (json: String) in ((try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])?["profile"] as? [String: Any])?["inbox"] as? Bool }
        XCTAssertEqual(kept(try String(contentsOf: store.file, encoding: .utf8)), true, "the phone's copy")
        await sync.background()
        XCTAssertEqual(kit.setting, true, "the cloud")
        for _ in 0..<100 where kept(store.recordJSON) != true { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(kept(store.recordJSON), true, "the store, before any edit")
        let edited = await store.apply(.add(metric: "weight", value: 79, day: "2026-10-02"))
        XCTAssertEqual(edited, .saved())
        XCTAssertEqual(kept(store.recordJSON), true, "an edit from the store never drops it")
        await sync.background()
        XCTAssertEqual(kit.setting, true)
    }

    func testARecordWithOnlyThePermissionStillNeedsItsQuestions_US82_AC14() async throws {
        let kit = try InboxKit(record: record(days: [], device: "web"))
        defer { kit.cleanUp() }
        let first = try kit.launch()
        await first.sync.start()
        await first.inbox.run(.auto)
        await first.inbox.run(.off)
        await first.sync.background()
        XCTAssertEqual(kit.setting, false)

        let (store, sync, _) = try kit.launch()
        await sync.start()
        let data = try XCTUnwrap(store.myData)
        XCTAssertTrue(OnboardingSteps.needsFlow(data.profile))
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "inbox-only"))
        defer { defaults.removePersistentDomain(forName: "inbox-only") }
        XCTAssertEqual(FirstRunKeys(defaults: defaults).launch(needsFlow: OnboardingSteps.needsFlow(data.profile), erasedElsewhere: false).needsQuestions, true)
    }

    func testAgreeReadsReviewsAndSavesOnceAndARelaunchOffersNothing() async throws {
        kit.add(1, 2)
        let (_, sync, inbox) = try kit.launch()
        let sdk = SpySDK()
        inbox.analytics = Analytics(sdk: sdk, projectId: "abc", testing: false)
        inbox.analytics?.start(in: UIWindow())
        await sync.start()
        await inbox.run(.auto)
        XCTAssertTrue(kit.cloud.bodies.isEmpty, "nothing is read before the yes")
        await inbox.run(.enable)
        XCTAssertEqual(inbox.view?.settings.checked, true)
        XCTAssertEqual(inbox.view?.ask, false)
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
        XCTAssertEqual(kit.setting, true, "saving the review keeps the permission")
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

    func testStopSharingTurnsTheInboxOffAtOnceWhileTheRecordIsOpen_US82_AC13() async throws {
        let (_, sync, inbox) = try await kit.waiting(1)
        await inbox.stopSharing().value
        XCTAssertFalse(kit.hasList)
        XCTAssertFalse(Inbox.owesOff)
        XCTAssertEqual(inbox.view?.settings.checked, false)
        await sync.background()
        XCTAssertEqual(kit.setting, false)
    }

    func testStopSharingWithTheCloudClosedIsSentBeforeTheNextCheck_US82_AC13() async throws {
        let first = try await kit.waiting(1)
        await first.sync.background()
        kit.add(2)
        let (_, sync, inbox) = try kit.launch()
        inbox.stopSharing()
        XCTAssertTrue(Inbox.owesOff, "kept before anything waits")
        await inbox.stopSharing().value
        XCTAssertFalse(kit.hasList)
        XCTAssertTrue(Inbox.owesOff, "no record is open to take it")

        kit.cloud.dropbox.online = false
        let offline = try kit.launch()
        await offline.sync.start()
        for command in [Inbox.Command.auto, .open, .line("open")] { await offline.inbox.run(command) }
        XCTAssertTrue(Inbox.owesOff)

        kit.cloud.dropbox.online = true
        let listings = kit.cloud.listings
        await sync.start()
        await inbox.run(.auto)
        XCTAssertFalse(Inbox.owesOff)
        XCTAssertEqual(inbox.view?.settings.checked, false)
        XCTAssertEqual(kit.cloud.listings, listings, "the folder is not even listed")
        XCTAssertEqual(kit.cloud.bodies.count, 1, "no new file is sent")
        await sync.background()
        XCTAssertEqual(kit.setting, false)
    }

    func testAFailureHasWordsForSettingsAndTheSwitchKeepsTheRecordsAnswer_US82_AC12() async throws {
        let first = try kit.launch()
        await first.sync.start()
        await first.inbox.run(.off)
        await first.sync.background()
        let (_, sync, inbox) = try kit.launch()
        await sync.start()
        kit.cloud.dropbox.online = false
        await inbox.run(.auto)
        XCTAssertEqual(inbox.view?.settings.checked, false, "offline too")
        await inbox.run(.open)
        XCTAssertEqual(inbox.view?.settings.checked, false)
        XCTAssertNotNil(inbox.view?.message)
    }

    func testAgreeingToTheQuestionEndsAnOwedOff_US82_AC13() async throws {
        kit.add(1)
        let (_, sync, inbox) = try kit.launch()
        await sync.start()
        await inbox.run(.auto)
        Inbox.owesOff = true
        await inbox.run(.enable)
        XCTAssertFalse(Inbox.owesOff)
        XCTAssertEqual(inbox.view?.settings.checked, true)
    }

    func testUploadLabsAgreedToAgainEndsAnOwedOff_US82_AC13() async throws {
        kit.add(1)
        let (_, sync, inbox) = try kit.launch()
        await inbox.stopSharing().value
        XCTAssertTrue(Inbox.owesOff)
        AIConsent.labUpload.give()
        await sync.start()
        await inbox.run(.auto)
        XCTAssertFalse(Inbox.owesOff)
        XCTAssertEqual(inbox.view?.settings.checked, true)
        await sync.background()
        XCTAssertEqual(kit.setting, true)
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
        let reading = Task { await inbox.run(.enable) }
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
        XCTAssertEqual(inbox.view?.line, InboxLine(text: "We couldn't read broken.pdf.", label: "OK", command: "acknowledge"))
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

    func testTheQuestionWaitsForASheetAndOpensOnceAnAppOpen_US82_AC10() async throws {
        kit.add(1)
        let (_, sync, inbox) = try kit.launch()
        await sync.start()
        await inbox.run(.auto)
        final class Screen { var sheet = true, asked: [String] = [] }
        let screen = Screen()
        func show() throws -> UIWindow {
            let page = Color.clear.modifier(InboxLineHold(inbox: inbox, shown: .constant(nil), question: inbox.view?.consent, presenting: { screen.sheet }) { screen.asked.append($0.title) })
            let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene))
            window.rootViewController = UIHostingController(rootView: page)
            window.isHidden = false
            return window
        }
        let window = try show()
        defer { window.isHidden = true }
        try await Task.sleep(for: .seconds(1))
        XCTAssertEqual(screen.asked, [], "a sheet is up")
        screen.sheet = false
        try await until("it opens when the sheet closes") { screen.asked.count == 1 }
        XCTAssertEqual(screen.asked, ["Read files from your Inbox?"])

        let again = try show()
        defer { again.isHidden = true }
        try await Task.sleep(for: .seconds(1))
        XCTAssertEqual(screen.asked.count, 1, "once per app open")
    }
}
