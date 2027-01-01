import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-25 AC92: a newer engine takes over while the app is open.
@MainActor
final class RelaunchTests: XCTestCase, CloudFixtures {
    private var folder: URL!
    private var engines: EngineFolder!
    private var fixture: EngineReleaseFixture!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!
    private var suite: String!
    private let health = FakeHealthStore()
    private let center = FakeNotificationCenter()
    private let deliveries = HealthDeliveries()

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Relaunch \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        engines = try EngineReleaseFixture.folder()
        fixture = try EngineReleaseFixture()
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        dropbox = CloudSyncTests.FakeDropbox()
        suite = "RelaunchTests-\(UUID().uuidString)"
        let fake = dropbox!
        StubHTTP.handler = { fake.answer($0) }
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        UserDefaults.standard.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: folder)
        try? FileManager.default.removeItem(at: engines.url)
    }

    // MARK: Pieces

    private var file: URL { RecordStore.file(in: folder) }
    private func marker(_ name: String) -> URL { folder.appending(path: name) }
    private func exists(_ name: String) -> Bool { FileManager.default.fileExists(atPath: marker(name).path(percentEncoded: false)) }

    private func parts(connected: Bool = false, updater: EngineUpdater? = nil) async throws -> AppParts {
        if connected { try Data("dropbox".utf8).write(to: marker("sync-provider")) }
        let boot = EngineBoot(folder: engines, bundled: fixture.bundled, keys: fixture.keys, appBuild: 5, session: StubHTTP.session(), foreground: true)
        let files = LaunchFiles(boot: boot, record: folder, deviceId: "ios-test")
        let choice = try await boot.start()
        let store = try await RecordStore.open(folder: folder, engine: choice.engine, deviceId: files.deviceId)
        let outside = AppParts.Outside(oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()), center: center, sender: LabReadSender(),
                                       reminderTaps: ReminderTaps(), health: health, deliveries: deliveries,
                                       healthMemory: HealthSyncMemory(defaults: UserDefaults(suiteName: suite)!))
        let parts = AppParts(choice: choice, store: store, files: files, outside: outside, updater: updater)
        onScreen(parts)
        return parts
    }

    private func onScreen(_ parts: AppParts) {
        parts.open.onList = true
        parts.open.quiet = { true }
        parts.open.atTop = { true }
        parts.open.seen(at: .now - .seconds(30))
    }

    private func launch(_ parts: AppParts) async -> Launch {
        let launch = Launch(deliveries: deliveries, inFront: { true }) { parts }
        _ = await landed(launch)
        return launch
    }

    /// The parts in use once no build or relaunch runs.
    private func landed(_ launch: Launch) async -> AppParts? {
        for _ in 0..<1000 {
            if case .ready(let parts) = launch.state { return parts }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("the launch never landed")
        return nil
    }

    private func until(_ what: String, _ done: () -> Bool) async {
        for _ in 0..<5000 where !done() { try? await Task.sleep(for: .milliseconds(1)) }
        XCTAssertTrue(done(), what)
    }

    @discardableResult
    private func stage(daysAfter days: Int = 2, throwsOnRealRecords: Bool = false) throws -> Int {
        let release = fixture.staged(daysAfterBundled: days, throwsOnRealRecords: throwsOnRealRecords)
        try engines.stage(release)
        return release.version
    }

    /// A release whose engine also runs `change`.
    @discardableResult
    private func stage(daysAfter days: Int = 2, with change: String) throws -> Int {
        let (version, date) = fixture.version(daysAfterBundled: days)
        let bundle = fixture.bundle(version: version) + Data((change + "\n").utf8)
        let manifest = fixture.manifest(version: version, issued: date, bundle: bundle)
        try engines.stage(.init(version: version, bundle: bundle, manifest: manifest, signature: fixture.signatureFile(manifest)))
        return version
    }

    private func save(_ value: Double, _ day: String, in store: RecordStore) async -> RecordStore.ApplyResult {
        await store.apply(.add(metric: "weight", value: value, day: day))
    }

    // MARK: The swap

    func testANewerEngineTakesOverWithTheSameRecord_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        await XCTAssertSaved(await save(80, "2026-10-01", in: old.store))
        XCTAssertFalse(launch.relaunch(), "no newer engine")

        let version = try stage()
        XCTAssertTrue(launch.relaunch())
        XCTAssertTrue(launch.state.relaunching, "covered in the same turn")
        XCTAssertFalse(launch.relaunch(), "one at a time")
        let landed = await landed(launch)
        let new = try XCTUnwrap(landed)

        XCTAssertEqual(new.version, version)
        let running = try await new.engine.perform { try $0.evaluate("HealthEngine.engineVersion").toNumber()?.intValue }
        XCTAssertEqual(running, version)
        XCTAssertTrue(old.engine.gate.retired)
        XCTAssertEqual(launch.putBacks, 0)
        XCTAssertEqual(activeDays(new.store.recordJSON), ["2026-10-01"])
        XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), new.store.recordJSON)
        XCTAssertEqual(try engines.readState(bundled: 0).proven, [version], "its own drawing ended the trial")
        XCTAssertTrue(new.updater === old.updater)

        await XCTAssertSaved(await save(81, "2026-10-02", in: new.store))
        let late = await save(99, "2026-10-03", in: old.store)
        XCTAssertNotEqual(late, .saved())
        XCTAssertEqual(activeDays(try String(contentsOf: file, encoding: .utf8)), ["2026-10-01", "2026-10-02"])
        onScreen(new)
        XCTAssertFalse(launch.relaunch(), "nothing newer than the one running")
    }

    func testAnUnsentEditCrossesOnce_US25_AC92() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let old = try await parts(connected: true)
        let launch = await launch(old)
        await old.sync.start()
        dropbox.online = false
        await XCTAssertSaved(await save(81, "2026-10-02", in: old.store))
        try stage()
        await until("idle") { old.facts.ready }
        XCTAssertTrue(launch.relaunch())
        let landed = await landed(launch)
        let new = try XCTUnwrap(landed)
        XCTAssertFalse(new.engine === old.engine)
        XCTAssertEqual(activeDays(new.store.recordJSON), ["2026-10-01", "2026-10-02"], "drawn from the phone, with no cloud")
        XCTAssertTrue(exists("sync-pending"))

        dropbox.online = true
        await new.sync.start()
        await new.sync.syncNow()
        XCTAssertEqual(activeDays(dropbox.record), ["2026-10-01", "2026-10-02"])
        XCTAssertEqual(activeDays(new.store.recordJSON), ["2026-10-01", "2026-10-02"])
        XCTAssertFalse(exists("sync-pending"))
    }

    func testWorkAskedForRightAfterTheClaimNeverReachesTheOldEngine_US25_AC92() async throws {
        HealthSyncMemory(defaults: UserDefaults(suiteName: suite)!).connected = true
        let old = try await parts()
        let launch = await launch(old)
        try stage()
        health.pending[.weight] = [HealthSample(id: UUID(), metric: "weight", value: 79, at: try! Date("2026-10-05T08:00:00Z", strategy: .iso8601))]
        XCTAssertTrue(launch.relaunch())

        let delivered = Task { await deliveries.current?()?.delivered() }
        let edit = await save(99, "2026-10-03", in: old.store)
        XCTAssertNotEqual(edit, .saved())
        do {
            try await old.sync.connect(.dropbox, authenticate: signIn())
            XCTFail("a sign-in started")
        } catch {}
        await delivered.value

        let landed = await landed(launch)
        let new = try XCTUnwrap(landed)
        XCTAssertFalse(new.engine === old.engine)
        XCTAssertEqual(activeDays(new.store.recordJSON), ["2026-10-05"], "the delivery waited for the new parts, and landed once")
        XCTAssertFalse(exists("sync-provider"))
    }

    func testARelaunchKeepsRemindersOn_US25_AC92() async throws {
        try Data("0".utf8).write(to: marker(ReminderScheduler.optInName))
        let old = try await parts()
        let launch = await launch(old)
        try stage()
        XCTAssertTrue(launch.relaunch())
        let landed = await landed(launch)
        await landed?.reminders.refresh()
        XCTAssertEqual(landed?.reminders.optedIn, true)
        XCTAssertTrue(exists(ReminderScheduler.optInName))
    }

    // MARK: Given up

    /// The old parts are open again: they save, and the cloud opens.
    private func assertOpenAgain(_ old: AppParts, _ launch: Launch, file: StaticString = #filePath, line: UInt = #line) async {
        let landed = await landed(launch)
        XCTAssertTrue(landed?.engine === old.engine, file: file, line: line)
        XCTAssertEqual(launch.putBacks, 1, file: file, line: line)
        await old.sync.foreground() // What the app's own screen does when the parts are put back.
        await XCTAssertSaved(await save(82, "2026-10-09", in: old.store), file: file, line: line)
    }

    func testAnEngineThatCannotPlanTheRecordIsMarkedBadAndTheOldOneStays_US25_AC92() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let old = try await parts(connected: true)
        let launch = await launch(old)
        await old.sync.start()
        let version = try stage(throwsOnRealRecords: true)
        await until("idle") { old.facts.ready }
        XCTAssertTrue(launch.relaunch())
        await assertOpenAgain(old, launch)
        let state = try engines.readState(bundled: 0)
        XCTAssertEqual(state.bad, [version])
        XCTAssertNil(state.trying)
        XCTAssertFalse(launch.relaunch(), "never tried again")

        await old.sync.foreground()
        XCTAssertTrue(old.sync.recordOpen)
        await old.sync.syncNow()
        XCTAssertEqual(activeDays(dropbox.record), ["2026-10-01", "2026-10-09"], "the edit made after it reaches the cloud")
    }

    /// The phone's file reads well, so a screen that throws or cannot be decoded is the engine's fault.
    func testAnEngineWithNoScreenForTheRecordIsMarkedBad_US25_AC92() async throws {
        for (days, body) in [(2, "throw new Error('no screen');"), (3, "return { ok: true, value: '{}' };")] {
            let old = try await parts()
            let launch = await launch(old)
            let release = fixture.staged(daysAfterBundled: days, screenOnRealRecords: body)
            try engines.stage(release)
            XCTAssertTrue(launch.relaunch(), body)
            let landed = await landed(launch)
            XCTAssertTrue(landed?.engine === old.engine, body)
            let state = try engines.readState(bundled: 0)
            XCTAssertTrue(state.bad.contains(release.version), body)
            XCTAssertNil(state.trying, body)
            XCTAssertFalse(launch.relaunch(), body)
        }
    }

    func testLeavingTheScreenTriesNoEngine_US25_AC92() async throws {
        let old = try await parts()
        var inFront = true
        let launch = Launch(deliveries: deliveries, inFront: { inFront }) { old }
        _ = await landed(launch)
        let version = try stage()
        XCTAssertTrue(launch.relaunch())
        inFront = false
        let landed = await landed(launch)
        XCTAssertTrue(landed?.engine === old.engine)
        XCTAssertEqual(launch.putBacks, 1)
        let state = try engines.readState(bundled: 0)
        XCTAssertEqual([state.trying, state.proven.first, state.bad.first], [nil, nil, nil], "never tried")
        XCTAssertEqual(engines.stagedVersions(), [version], "kept for the next return")
        XCTAssertEqual(launch.request, .waiting(pulled: nil), "leaving is nobody's fault")
        inFront = true
        await until("back in front") { launch.changes == 1 }
    }

    func testAFailingDiskBlamesNoEngine_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        await XCTAssertSaved(await save(80, "2026-10-01", in: old.store))
        let version = try stage()
        let path = file.path(percentEncoded: false)
        XCTAssertTrue(launch.relaunch())
        // The trial is written down after the old file is proven and before the new engine reads it.
        await until("on trial") { (try? engines.readState(bundled: 0).trying) == version }
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: path)
        let landed = await landed(launch)
        XCTAssertTrue(landed?.engine === old.engine)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: path)
        let state = try engines.readState(bundled: 0)
        XCTAssertEqual(state.bad, [])
        XCTAssertNil(state.trying, "no crash to answer for at the next launch")

        XCTAssertTrue(launch.relaunch(), "tried again")
        let next = await self.landed(launch)
        XCTAssertEqual(next?.version, version)
        XCTAssertEqual(next.map { activeDays($0.store.recordJSON) }, ["2026-10-01"])
    }

    func testAPhoneFileThatLacksARowStopsTheRelaunch_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        let before = try Data(contentsOf: file)
        await XCTAssertSaved(await save(80, "2026-10-01", in: old.store))
        try before.write(to: file)
        try stage()
        XCTAssertTrue(launch.relaunch())
        await assertOpenAgain(old, launch)
        XCTAssertNil(try engines.readState(bundled: 0).trying, "no engine was tried")
        XCTAssertEqual(activeDays(old.store.recordJSON), ["2026-10-01", "2026-10-09"])
    }

    func testASaveThatHangsGivesTheOldPartsBack_US25_AC92() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let old = try await parts(connected: true)
        await old.sync.start()
        let (fake, upload, asked) = (dropbox!, StubHTTP.Gate(), CloudSyncTests.Counter())
        StubHTTP.handler = { request in
            var answer = fake.answer(request)
            if request.url.path.hasSuffix("/files/upload") { asked.add(); answer.gate = upload }
            return answer
        }
        await XCTAssertSaved(await save(81, "2026-10-02", in: old.store))
        try stage()
        await until("idle") { old.facts.ready }
        old.engine.gate.freeze()
        let next = await old.relaunched(limit: .milliseconds(500)) { true }
        XCTAssertNil(next)
        XCTAssertFalse(old.engine.gate.retired)
        upload.open()
        await old.sync.foreground()
        await old.sync.syncNow()
        XCTAssertTrue(old.sync.recordOpen)
        XCTAssertEqual(activeDays(old.store.recordJSON), ["2026-10-01", "2026-10-02"])
        XCTAssertEqual(activeDays(dropbox.record), ["2026-10-01", "2026-10-02"])
    }

    // MARK: When

    func testOnlyAQuietAppIsReady_US25_AC92() {
        let quiet = RelaunchFacts(idle: true, proven: true, recordReads: true, onMyHealth: true, chatDone: true, unitSwitches: 0,
                                  connection: .phone(attempt: 0), erase: .idle, inboxDone: true, days: .idle(nil),
                                  untouched: .seconds(20), atTop: true, cardOpen: false)
        XCTAssertTrue(quiet.ready)
        let open = CloudConnection.Open(provider: .dropbox, attempt: 1, connectedAt: 1, session: 1, save: .saving)
        let rows: [(String, Bool, (inout RelaunchFacts) -> Void)] = [
            ("work admitted before", false, { $0.idle = false }),
            ("an engine still on trial", false, { $0.proven = false }),
            ("a record that cannot be read", false, { $0.recordReads = false }),
            ("a page, a sheet, a tour or typing", false, { $0.onMyHealth = false }),
            ("a question, a review or an Undo in Chat", false, { $0.chatDone = false }),
            ("a units switch", false, { $0.unitSwitches = 1 }),
            ("a cloud closed", true, { $0.connection = .closed(.init(provider: .dropbox, attempt: 1, connectedAt: 1)) }),
            ("a cloud open, its own save waiting", true, { $0.connection = .open(open) }),
            ("a cloud opening", false, { $0.connection = .opening(.init(provider: .dropbox, attempt: 1, connectedAt: 1, firstConnect: false)) }),
            ("a Disconnect", false, { $0.connection = .closing(.init(provider: .dropbox, attempt: 1)) }),
            ("an erase", false, { $0.erase = .erasing }),
            ("an erase's words unread", false, { $0.erase = .done(.refused("")) }),
            ("an Inbox check or review", false, { $0.inboxDone = false }),
            ("a saved-days question", false, { $0.days = .asking(.save) }),
        ]
        for (why, ready, change) in rows {
            var facts = quiet
            change(&facts)
            XCTAssertEqual(facts.ready, ready, why)
            XCTAssertEqual(facts.ready(for: .pull), ready, why)
            XCTAssertEqual(facts.ready(for: .app), ready, why)
        }
        let reading: [(String, Bool, (inout RelaunchFacts) -> Void)] = [
            ("a touch a moment ago", false, { $0.untouched = .zero }),
            ("a touch just under 20 seconds ago", false, { $0.untouched = .milliseconds(19_999) }),
            ("a touch 20 seconds ago", true, { $0.untouched = .seconds(20) }),
            ("scrolled down", false, { $0.atTop = false }),
            ("a card open", false, { $0.cardOpen = true }),
            ("scrolled down, still for an hour", false, { ($0.atTop, $0.untouched) = (false, .seconds(3600)) }),
        ]
        for (why, ready, change) in reading {
            var facts = quiet
            change(&facts)
            XCTAssertTrue(facts.ready(for: .pull), "\(why): a pull swaps at once")
            XCTAssertEqual(facts.ready(for: .app), ready, why)
        }
    }

    func testWhoAsksForANewerEngine_US25_AC92() {
        let (now, later) = (ContinuousClock.now, ContinuousClock.now + .seconds(30))
        let (app, pull) = (EngineRequest.waiting(pulled: nil), EngineRequest.waiting(pulled: now))
        let rows: [(EngineRequest, EngineRequest.Event, EngineRequest)] = [
            (.none, .pulled(until: now), pull), (.none, .returned, app), (.none, .cameBack, .none), (.none, .checked(staged: false), app), (.none, .settled, .none), (.none, .gaveUp, .gaveUp),
            (app, .pulled(until: now), pull), (app, .returned, app), (app, .cameBack, app), (app, .checked(staged: true), app), (app, .settled, .none), (app, .gaveUp, .gaveUp),
            (pull, .pulled(until: later), .waiting(pulled: later)), (.waiting(pulled: later), .pulled(until: now), .waiting(pulled: later)),
            (pull, .returned, pull), (pull, .checked(staged: false), pull), (pull, .settled, .none),
            (.gaveUp, .pulled(until: now), pull), (.gaveUp, .returned, app), (.gaveUp, .cameBack, .none), (.gaveUp, .checked(staged: false), .gaveUp), (.gaveUp, .checked(staged: true), app), (.gaveUp, .settled, .gaveUp), (.gaveUp, .gaveUp, .gaveUp),
        ]
        for (request, event, next) in rows { XCTAssertEqual(EngineRequest.transition(request, event), next, "\(request) \(event)") }
        XCTAssertNil(EngineRequest.none.asker(at: now))
        XCTAssertNil(EngineRequest.gaveUp.asker(at: now))
        XCTAssertEqual(app.asker(at: now), .app)
        XCTAssertEqual(EngineRequest.waiting(pulled: later).asker(at: now), .pull)
        XCTAssertEqual(EngineRequest.waiting(pulled: later).asker(at: later), .app, "a pull long past never interrupts")
    }

    func testTheAppsOwnCheckWaitsForAReaderToStop_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        try stage()
        old.open.touched(at: .now - .milliseconds(17_500))
        launch.ask(.checked(staged: false))
        try await Task.sleep(for: .milliseconds(1500))
        XCTAssertFalse(launch.state.relaunching, "touched under 20 seconds ago")
        XCTAssertEqual(launch.changes, 0)
        await until("still for 20 seconds") { launch.changes == 1 }
    }

    /// The phone's file lacks what the screen holds, so the change is given up and no engine is to blame.
    func testAfterAChangeIsGivenUpOnlyAPersonAsksAgain_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        let before = try Data(contentsOf: file)
        await XCTAssertSaved(await save(80, "2026-10-01", in: old.store))
        let kept = try Data(contentsOf: file)
        try before.write(to: file)
        try stage()
        launch.ask(.checked(staged: false))
        await until("given up") { launch.putBacks == 1 }
        XCTAssertEqual(launch.request, .gaveUp)
        launch.ask(.checked(staged: false))
        try await Task.sleep(for: .milliseconds(1500))
        XCTAssertEqual([launch.putBacks, launch.changes], [1, 0])
        try kept.write(to: file)
        launch.ask(.pulled(until: .now + .seconds(30)))
        await until("the pull runs it") { launch.changes == 1 }
    }

    func testAnInboxReadInFlightHoldsARelaunch_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        try stage()
        let ticket = try XCTUnwrap(old.engine.gate.admit())
        XCTAssertFalse(launch.relaunch())
        XCTAssertFalse(launch.state.relaunching)
        old.engine.gate.end(ticket)
        XCTAssertTrue(launch.relaunch())
        _ = await landed(launch)
    }

    func testTheNewEnginesWordsComeWithIt_US25_AC94() async throws {
        let old = try await parts()
        let launch = await launch(old)
        let window = try await screen(launch, CountingSDK())
        defer { window.isHidden = true }
        await until("the tab") { ResolvedWordsTests.tabs(window).contains("Chat") }
        try stage(with: "const wordsBefore = HealthEngine.phoneWordsJson; HealthEngine = Object.assign({}, HealthEngine, { phoneWordsJson: () => { const w = JSON.parse(wordsBefore().value); w.chat.chat = 'Ask'; return { ok: true, value: JSON.stringify(w) }; } });")
        XCTAssertEqual(old.words, .packaged)
        XCTAssertTrue(launch.relaunch())
        let landed = await landed(launch)
        let new = try XCTUnwrap(landed)
        XCTAssertEqual([new.words.chat.chat, new.words.common.save], ["Ask", "Save"])
        await until("the new tab") { ResolvedWordsTests.tabs(window).contains("Ask") }
        XCTAssertFalse(ResolvedWordsTests.tabs(window).contains("Chat"))
    }

    // The request is made under a ticket, as from work a pull started: that ticket's own end is waited for.
    func testARequestWaitsForAQuietMoment_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        try stage()
        old.open.onList = false
        try await old.engine.gate.run { launch.ask(.pulled(until: .now + .seconds(30))) }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertFalse(launch.state.relaunching)
        old.open.onList = true
        await until("relaunching") { launch.state.relaunching }
        let new = await landed(launch)
        XCTAssertFalse(new?.engine === old.engine)
    }

    func testASecondRequestMovesTheEnd_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        try stage()
        // The app itself may not run it here: only the pull.
        old.open.atTop = { false }
        old.open.onList = false
        launch.ask(.pulled(until: .now + .milliseconds(200)))
        launch.ask(.pulled(until: .now + .seconds(20)))
        try await Task.sleep(for: .milliseconds(1500))
        old.open.onList = true
        await until("relaunching") { launch.state.relaunching }
        _ = await landed(launch)
    }

    func testAPickHoldsARelaunchFromTheTap_US25_AC92() async throws {
        let old = try await parts()
        let list = MyDataView(engine: old.engine, store: old.store, sync: old.sync)
        XCTAssertTrue(old.facts.ready)
        list.binding("si") { _ in .add(metric: "weight", value: 80, day: "2026-10-01") }.wrappedValue = "conventional"
        XCTAssertFalse(old.facts.ready, "in the tap's own turn")
        await until("saved") { old.facts.ready }
        XCTAssertEqual(activeDays(old.store.recordJSON), ["2026-10-01"])
    }

    func testChatHoldsARelaunchForWhatHistoryLacks_US25_AC92() {
        var chat = ChatTranscript()
        let answer = chat.ask("What is ApoB?")
        _ = chat.finish(answer, content: "A protein.")
        XCTAssertTrue(chat.allInHistory)
        var failed = chat
        failed.fail(ChatClient.ContextRefused(), in: ChatTurn.transition(.idle(turn: 0), .send))
        XCTAssertNotNil(failed.retryQuestion)
        XCTAssertFalse(failed.allInHistory, "a question with Try again")
        chat.lines[answer].settle(.failed)
        XCTAssertFalse(chat.allInHistory, "a reply only on this screen")
    }

    func testNoEngineIsChosenWhileOneIsDownloading_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        try stage()
        let updater = try XCTUnwrap(old.updater)
        let hold = ClinicalHold()
        let download = Task { await updater.alone { await hold.pause() } }
        await hold.waitForPause()
        XCTAssertFalse(launch.relaunch())
        hold.release()
        await download.value
        XCTAssertTrue(launch.relaunch())
        await until("choosing") { updater.running }
        let check = await updater.checkIfDue()
        XCTAssertEqual(check, .busy)
        _ = await landed(launch)
    }

    func testFiveMinutesAwayAsksForTheNewestEngine_US25_AC92() async throws {
        let launch = await launch(try await parts())
        let left = Date.now
        launch.returned(at: left)
        XCTAssertEqual(launch.request, .none, "the first time on screen")
        launch.left(at: left)
        launch.returned(at: left + 299)
        XCTAssertEqual(launch.request, .none)
        launch.left(at: left)
        launch.returned(at: left + 300)
        XCTAssertEqual(launch.request, .waiting(pulled: nil))
        await until("no newer engine") { launch.request == .none }
        launch.returned(at: left + 900)
        XCTAssertEqual(launch.request, .none, "counted once")
    }

    /// The app's own screen over these parts: its views, not the test, say when nothing is in progress.
    func testMyHealthIsCoveredThenDrawnAgain_US25_AC92() async throws {
        let old = try await parts()
        await XCTAssertSaved(await old.store.apply(.profile(sex: "male", birthYear: 1975, birthMonth: 6, height: 178)))
        let launch = await launch(old)
        let window = try await screen(launch, CountingSDK())
        defer { window.isHidden = true }

        let sheet = UIViewController()
        window.rootViewController?.present(sheet, animated: false)
        await until("a sheet") { !old.facts.ready }
        window.rootViewController?.dismiss(animated: false)
        await until("ready again") { old.facts.ready }

        func lists(_ view: UIView) -> [UICollectionView] { [view as? UICollectionView].compactMap(\.self) + view.subviews.flatMap(lists) }
        func watches() -> [TouchWatch] { (window.gestureRecognizers ?? []).compactMap { $0 as? TouchWatch } }
        let list = try XCTUnwrap(lists(window).first { $0.contentSize.height > $0.bounds.height })
        let top = list.contentOffset
        XCTAssertTrue(old.facts.atTop)
        list.setContentOffset(CGPoint(x: 0, y: top.y + 600), animated: false)
        await until("scrolled") { !old.facts.atTop }
        list.setContentOffset(top, animated: false)
        await until("the top again") { old.facts.atTop }
        XCTAssertGreaterThan(old.facts.untouched, .zero)
        XCTAssertEqual(watches().count, 1)
        watches().first?.touchesBegan([], with: UIEvent())
        XCTAssertEqual(old.facts.untouched, .zero, "a finger on the screen")
        XCTAssertFalse(old.facts.ready(for: .app))

        try stage()
        XCTAssertTrue(launch.relaunch())
        await until("on trial") { (try? engines.readState(bundled: 0).trying) != nil }
        let landed = await landed(launch)
        let new = try XCTUnwrap(landed)
        XCTAssertFalse(new.engine === old.engine)
        await until("the new screen says it is ready") { new.facts.ready }
        await until("one listener") { watches().count == 1 }
    }

    /// A card on the real My health, opened and closed as VoiceOver does; then a cover that takes the whole screen.
    func testAnOpenCardHoldsTheAppsOwnChange_US25_AC92() async throws {
        let old = try await parts()
        await XCTAssertSaved(await old.store.apply(.profile(sex: "male", birthYear: 1975, birthMonth: 6, height: 178)))
        let launch = await launch(old)
        let window = try await screen(launch, CountingSDK())
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertTrue(old.facts.ready(for: .pull))
        XCTAssertFalse(old.facts.ready(for: .app), "it came on screen a moment ago")
        old.open.seen(at: .now - .seconds(60))
        await until("ready for the app's own change") { old.facts.ready(for: .app) }

        // Tall enough to draw every card at the list's top.
        window.frame.size.height = 3000
        try Automation.on(self)
        var found: NSObject?
        for _ in 0..<20 where found == nil {
            try await Task.sleep(for: .milliseconds(250))
            found = Automation.find(value: "Collapsed", in: window)
        }
        let card = try XCTUnwrap(found, "a card")
        XCTAssertTrue(card.accessibilityActivate())
        await until("open") { old.facts.cardOpen }
        XCTAssertFalse(old.facts.ready(for: .app))
        XCTAssertTrue(old.facts.ready(for: .pull))
        XCTAssertEqual(card.accessibilityValue, "Expanded")
        XCTAssertTrue(card.accessibilityActivate())
        await until("closed") { old.facts.ready(for: .app) }

        let cover = UIViewController()
        cover.modalPresentationStyle = .fullScreen
        window.rootViewController?.present(cover, animated: false)
        await until("covered") { !old.facts.ready }
        try await Task.sleep(for: .milliseconds(300))
        window.rootViewController?.dismiss(animated: false)
        await until("ready after a full-screen cover") { old.facts.ready }
        XCTAssertFalse(old.facts.ready(for: .app), "My health came back a moment ago")
        old.open.seen(at: .now - .seconds(60))
        await until("the top again") { old.facts.ready(for: .app) }
    }

    private func all<T: UIView>(_ type: T.Type, in view: UIView) -> [T] { [view as? T].compactMap(\.self) + view.subviews.flatMap { all(type, in: $0) } }

    /// Opens a tab of the app's own bar, as a tap does.
    private func select(_ tab: Int, in window: UIWindow) throws {
        let bar = try XCTUnwrap(all(UITabBar.self, in: window).first)
        let tabs = try XCTUnwrap(bar.delegate as? UITabBarController)
        tabs.selectedIndex = tab
        tabs.delegate?.tabBarController?(tabs, didSelect: try XCTUnwrap(tabs.viewControllers?[tab]))
    }

    /// Before the screen is made: Chat reads the consent once.
    private func agreeToChat() {
        let consented = AIConsent.chat.given
        AIConsent.chat.give()
        addTeardownBlock { if !consented { await AIConsent.chat.withdraw() } }
    }

    private func openChat(in window: UIWindow) async throws {
        try select(1, in: window)
        await until("Chat") { !all(UITextView.self, in: window).isEmpty }
    }

    /// A cover makes every screen say again what it holds, and Chat is not on screen to say it.
    func testAnUnsentQuestionOutlastsACover_US25_AC92() async throws {
        let old = try await parts()
        await XCTAssertSaved(await old.store.apply(.profile(sex: "male", birthYear: 1975, birthMonth: 6, height: 178)))
        let launch = await launch(old)
        agreeToChat()
        let window = try await screen(launch, CountingSDK())
        defer { window.isHidden = true }

        try await openChat(in: window)
        all(UITextView.self, in: window).first?.insertText("What is ApoB?")
        await until("a draft") { !old.facts.chatDone }
        all(UITextView.self, in: window).first?.resignFirstResponder()
        try select(0, in: window)
        await until("My health") { old.facts.onMyHealth }

        let cover = UIViewController()
        cover.modalPresentationStyle = .fullScreen
        window.rootViewController?.present(cover, animated: false)
        await until("covered") { !old.facts.onMyHealth }
        window.rootViewController?.dismiss(animated: false)
        await until("My health again") { old.facts.onMyHealth && old.facts.atTop }
        old.open.seen(at: .now - .seconds(60))
        await until("nothing but Chat holds it") {
            var others = old.facts
            others.chatDone = true
            return others.ready(for: .app)
        }
        XCTAssertFalse(old.facts.ready(for: .app))
        XCTAssertFalse(old.facts.ready(for: .pull))
    }

    func testAFingerOnTheScreenIsNotStill_US25_AC92() {
        let open = OpenWork()
        XCTAssertEqual(open.untouched, .zero, "not on screen yet")
        open.seen(at: .now - .seconds(20))
        XCTAssertGreaterThanOrEqual(open.untouched, .seconds(20))

        let watch = TouchWatch(held: { open.held() }, lifted: { open.seen(at: .now - .seconds(20)) })
        let (one, two) = (UITouch(), UITouch())
        for end in [watch.touchesEnded, watch.touchesCancelled] {
            watch.touchesBegan([one], with: UIEvent())
            watch.touchesBegan([two], with: UIEvent())
            XCTAssertEqual(open.untouched, .zero)
            open.touched(at: .now - .seconds(20))
            XCTAssertEqual(open.untouched, .zero, "a VoiceOver step lifts no finger")
            end([one], UIEvent())
            XCTAssertEqual(open.untouched, .zero, "one finger still down")
            end([two], UIEvent())
            XCTAssertGreaterThanOrEqual(open.untouched, .seconds(20))
        }
        watch.touchesBegan([one], with: UIEvent())
        watch.reset()
        XCTAssertGreaterThanOrEqual(open.untouched, .seconds(20), "a lift never heard")
        open.held()
        open.seen(at: .now - .seconds(20))
        XCTAssertGreaterThanOrEqual(open.untouched, .seconds(20), "nor does one from before a return")
    }

    func testNobodyAsksWhileTheAppIsAway_US25_AC92() async throws {
        let old = try await parts()
        let launch = await launch(old)
        try stage()
        old.open.atTop = { false }
        launch.ask(.checked(staged: true))
        launch.left()
        old.open.atTop = { true }
        try await Task.sleep(for: .milliseconds(2_500))
        XCTAssertEqual([launch.changes, launch.putBacks], [0, 0])
        XCTAssertEqual(launch.request, .waiting(pulled: nil))
        launch.returned()
        await until("asked again") { launch.changes == 1 }
    }

    func testACardHoldsOnlyWhileItIsOpen_US25_AC92() {
        let open = OpenWork()
        var card: OpenCard? = OpenCard()
        autoreleasepool { open.opened(card!) }
        XCTAssertTrue(autoreleasepool { open.cardOpen })
        card = nil
        XCTAssertFalse(open.cardOpen)
        open.productOpen = { true }
        XCTAssertTrue(open.cardOpen)
        open.forget()
        XCTAssertFalse(open.cardOpen)
    }

    /// The app's screen, once it says nothing is in progress.
    private func screen(_ launch: Launch, _ sdk: CountingSDK, phase: ScenePhase? = nil) async throws -> UIWindow {
        // The backup offer counts saves across tests, and its sheet would cover My health.
        for key in ["welcomed", "onboarded", "backup.promptShown"] {
            let before = UserDefaults.app.object(forKey: key)
            UserDefaults.app.set(true, forKey: key)
            addTeardownBlock { UserDefaults.app.set(before, forKey: key) }
        }
        guard case .ready(let parts) = launch.state else { throw CancellationError() }
        (parts.open.onList, parts.open.quiet) = (false, { false })
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene))
        let analytics = Analytics(sdk: sdk, projectId: "p", testing: false)
        // A window made by hand has no scene phase of its own to follow.
        let root = LaunchScreen(launch: launch, analytics: analytics)
        window.rootViewController = phase.map { UIHostingController(rootView: AnyView(root.environment(\.scenePhase, $0))) }
            ?? UIHostingController(rootView: AnyView(root))
        window.makeKeyAndVisible()
        await until("ready, as the screen says") { parts.facts.ready }
        if phase == nil { launch.returned() }
        return window
    }

    // MARK: The pull

    /// An updater whose release, two days newer, waits behind `hold`. It checked `ago` seconds ago by `clock`, which
    /// starts an hour after the release.
    private func released(behind hold: StubHTTP.Gate, checked ago: TimeInterval = 60, clock: TestClock = TestClock()) throws -> (EngineUpdater, version: Int) {
        let release = fixture.staged(daysAfterBundled: 2)
        let now = ManifestCheck.versionDate(release.version)!.addingTimeInterval(3600)
        var state = EngineFolder.State()
        clock.now = now
        state.lastCheck = now - ago
        try engines.write(state)
        let fake = dropbox!
        StubHTTP.handler = { request in
            guard request.url.host() == EngineRelease.baseURL.host() else { return fake.answer(request) }
            clock.requests.append(request.url.lastPathComponent)
            return switch request.url.lastPathComponent {
            case "manifest.json": .init(body: release.manifest, gate: hold)
            case "manifest.sig": .init(body: release.signature)
            default: .init(body: release.bundle)
            }
        }
        return (EngineUpdater(folder: engines, bundled: fixture.bundled.facts, session: StubHTTP.session(configuration: EngineHTTP.configuration()),
                              keys: fixture.keys, appBuild: 5, now: { clock.now }), release.version)
    }

    func testAPullReadsTheCloudAndAppleHealthThenDrawsTheNewestEngine_US25_AC93() async throws {
        HealthSyncMemory(defaults: UserDefaults(suiteName: suite)!).connected = true
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let hold = StubHTTP.Gate()
        let (updater, version) = try released(behind: hold)
        let old = try await parts(connected: true, updater: updater)
        let (launch, sdk) = (await launch(old), CountingSDK())
        let window = try await screen(launch, sdk)
        defer { window.isHidden = true }

        dropbox.put(try record(days: ["2026-10-01", "2026-10-02"], device: "web"))
        health.pending[.weight] = [HealthSample(id: UUID(), metric: "weight", value: 79, at: try! Date("2026-10-05T08:00:00Z", strategy: .iso8601))]
        await old.open.refresh()
        await drawn(old.store) { self.activeDays(old.store.recordJSON) == ["2026-10-01", "2026-10-02", "2026-10-05"] }
        XCTAssertFalse(launch.state.relaunching, "the pull never waits for a download")
        XCTAssertEqual(launch.changes, 0)

        hold.open()
        await until("the new engine draws") { launch.changes == 1 }
        let landed = await landed(launch)
        XCTAssertEqual(landed?.version, version)
        XCTAssertEqual(landed.map { activeDays($0.store.recordJSON) }, ["2026-10-01", "2026-10-02", "2026-10-05"])
        await until("both are counted") { sdk.events.contains("New engine without restart") }
        XCTAssertEqual(sdk.events.filter { $0 != "Record plan shown" }, ["My health refreshed by hand", "New engine without restart"])
    }

    func testAnEngineThatArrivesLateWaitsForTheNextRequest_US25_AC93() async throws {
        let hold = StubHTTP.Gate()
        let (updater, version) = try released(behind: hold)
        let old = try await parts(updater: updater)
        let launch = await launch(old)
        await launch.refresh(old, within: .seconds(3))
        try await Task.sleep(for: .milliseconds(3200))
        hold.open()
        await until("staged") { !updater.running && engines.stagedVersions() == [version] }
        old.open.touched()
        try await Task.sleep(for: .milliseconds(2200))
        XCTAssertFalse(launch.state.relaunching)
        XCTAssertEqual(launch.changes, 0)
        launch.ask(.pulled(until: .now + .seconds(20)))
        await until("the next request runs it") { launch.changes == 1 }
    }

    // MARK: While the app stays in front

    func testAReleaseReachesAnAppThatStaysInFront_US25_AC93() async throws {
        let (gate, clock) = (StubHTTP.Gate(), TestClock())
        let (updater, version) = try released(behind: gate, clock: clock)
        gate.open()
        let old = try await parts(updater: updater)
        let launch = await launch(old)
        var waits: [Duration] = []
        await launch.stayCurrent(old, in: .active) { time in
            waits.append(time)
            clock.now += TimeInterval(time.components.seconds)
            if waits.count == 1 { XCTAssertEqual(clock.requests, [], "checked a minute ago") }
            if waits.count == 2 { throw CancellationError() }
        }
        XCTAssertEqual(waits, [.seconds(240), .seconds(300)])
        XCTAssertEqual(clock.requests.prefix(2), ["manifest.json", "manifest.sig"])
        await until("the new engine draws") { launch.changes == 1 }
        let landed = await landed(launch)
        XCTAssertEqual(landed?.version, version)
    }

    func testAnEngineThatFoundNoQuietMomentIsAskedForUntilOneComes_US25_AC92() async throws {
        let (gate, clock) = (StubHTTP.Gate(), TestClock())
        let (updater, version) = try released(behind: gate, checked: 300, clock: clock)
        gate.open()
        let old = try await parts(updater: updater)
        let launch = await launch(old)
        old.open.atTop = { false }
        await launch.stayCurrent(old, in: .active) { _ in throw CancellationError() }
        XCTAssertEqual(engines.stagedVersions(), [version])
        try await Task.sleep(for: .milliseconds(2200))
        XCTAssertEqual(launch.changes, 0)
        old.open.atTop = { true }
        await until("back at the top") { launch.changes == 1 }
        _ = await landed(launch)
    }

    func testACheckCutShortAsksForNothing_US25_AC93() async throws {
        let (gate, clock) = (StubHTTP.Gate(), TestClock())
        let (updater, _) = try released(behind: gate, checked: 300, clock: clock)
        try stage(daysAfter: 1)
        let old = try await parts(updater: updater)
        let launch = await launch(old)
        try stage(daysAfter: 2)
        // A request would be left waiting here.
        old.open.atTop = { false }
        let front = Task { await launch.stayCurrent(old, in: .active) { _ in } }
        await until("a check") { !clock.requests.isEmpty }
        front.cancel()
        gate.open()
        await front.value
        XCTAssertEqual(launch.request, .none)
    }

    func testOnlyANewReleaseOrAReturnAsksAgainAfterAChangeIsGivenUp_US25_AC92() async throws {
        let (gate, clock) = (StubHTTP.Gate(), TestClock())
        let (updater, version) = try released(behind: gate, checked: 0, clock: clock)
        gate.open()
        let old = try await parts(updater: updater)
        try stage(daysAfter: 1)
        let launch = await launch(old)
        launch.ask(.gaveUp)
        old.open.atTop = { false }
        await launch.stayCurrent(old, in: .active) { _ in throw CancellationError() }
        XCTAssertEqual(launch.request, .gaveUp, "no new release: the same engine is not tried again")

        launch.left()
        launch.returned()
        await launch.stayCurrent(old, in: .active) { _ in throw CancellationError() }
        XCTAssertEqual(launch.request, .waiting(pulled: nil), "back from Control Centre, before a check is due")

        launch.ask(.gaveUp)
        clock.now += 300
        await launch.stayCurrent(old, in: .active) { _ in throw CancellationError() }
        XCTAssertEqual(engines.stagedVersions().max(), version)
        XCTAssertEqual(launch.request, .waiting(pulled: nil), "a fix was published")
        old.open.atTop = { true }
        await until("the fix runs") { launch.changes == 1 }
        let landed = await landed(launch)
        XCTAssertEqual(landed?.version, version)
    }

    func testAnAppThatIsNotInFrontNeverChecks_US25_AC93() async throws {
        let (gate, clock) = (StubHTTP.Gate(), TestClock())
        let (updater, _) = try released(behind: gate, checked: 86_400, clock: clock)
        gate.open()
        let old = try await parts(updater: updater)
        let launch = await launch(old)
        for phase in [ScenePhase.background, .inactive] {
            await launch.stayCurrent(old, in: phase) { _ in XCTFail("waited for a check") }
        }
        let delivery = await deliveries.current?()
        XCTAssertTrue(delivery === old.health)
        await old.health.start()
        await old.sync.background()
        XCTAssertEqual(clock.requests, [])

        let front = Task { await launch.stayCurrent(old, in: .active, wait: { _ in try await Task.sleep(for: .seconds(60)) }) }
        await until("a check in front") { !clock.requests.isEmpty }
        front.cancel()
        await front.value
    }

    func testTheEngineInUseSetsTheTimeBetweenChecks_US25_AC93() async throws {
        let version = try stage(daysAfter: 1, with: "HealthEngine = Object.assign({}, HealthEngine, { updateCheckMinutes: 7 });")
        let (updater, _) = try released(behind: StubHTTP.Gate(), checked: 0)
        let parts = try await parts(updater: updater)
        XCTAssertEqual(parts.version, version)
        let launch = await launch(parts)
        await launch.stayCurrent(parts, in: .active) { time in
            XCTAssertEqual(time, .seconds(420))
            throw CancellationError()
        }
    }

    /// The app's own screen starts the checks: nothing here asks.
    func testTheScreenChecksByItself_US25_AC93() async throws {
        let (gate, clock) = (StubHTTP.Gate(), TestClock())
        let (updater, version) = try released(behind: gate, checked: 300, clock: clock)
        let old = try await parts(updater: updater)
        let launch = await launch(old)
        let window = try await screen(launch, CountingSDK(), phase: .active)
        defer { window.isHidden = true }
        await until("a check") { !clock.requests.isEmpty }
        old.open.seen(at: .now - .seconds(60))
        gate.open()
        await until("the new engine draws") { launch.changes == 1 }
        let landed = await landed(launch)
        XCTAssertEqual(landed?.version, version)
    }

    func testAPullWithNoNewerEngineKeepsTheScreen_US25_AC93() async throws {
        let old = try await parts()
        let (launch, sdk) = (await launch(old), CountingSDK())
        let window = try await screen(launch, sdk)
        defer { window.isHidden = true }
        await old.open.refresh()
        try await Task.sleep(for: .milliseconds(1500))
        guard case .ready(let same) = launch.state else { return XCTFail("rebuilt") }
        XCTAssertTrue(same.engine === old.engine)
        XCTAssertEqual([launch.changes, launch.putBacks], [0, 0])
        XCTAssertFalse(sdk.events.contains("New engine without restart"))
    }

    // A phone keeps one engine in memory however many it changes to.
    func testTheOldPartsAreFreed_US25_AC92() async throws {
        weak var engine: HealthEngine?
        weak var store: RecordStore?
        weak var sync: CloudSync?
        var first: AppParts? = try await parts()
        (engine, store, sync) = (first?.engine, first?.store, first?.sync)
        let launch = Launch(deliveries: deliveries, inFront: { true }) { defer { first = nil }; return first! }
        await until("built") { if case .ready = launch.state { true } else { false } }
        agreeToChat()
        // On screen, with Chat opened once: the views' own closures must not hold the old parts.
        let window = try await screen(launch, CountingSDK())
        defer { window.isHidden = true }
        try await openChat(in: window)
        try select(0, in: window)
        await until("My health again") { if case .ready(let parts) = launch.state { parts.facts.ready } else { false } }
        try stage()
        XCTAssertTrue(launch.relaunch())
        await until("relaunched") { !launch.state.relaunching }
        await until("the old engine is freed") { engine == nil }
        await until("the old record is freed") { store == nil }
        await until("the old sync is freed") { sync == nil }
    }

    /// An engine swapped in an open app lays My health out its own way.
    func testANewEnginesOrderIsDrawnInTheOpenApp_US73_AC33() async throws {
        let old = try await parts()
        await XCTAssertSaved(await save(80, "2026-10-01", in: old.store))
        let before = HealthPage(old.store).order.map(\.topic)
        XCTAssertEqual(before.first, .weight)
        let launch = await launch(old)
        try stage(with: """
        HealthEngine = Object.assign({}, HealthEngine, { screenJson: (screen => (...args) => {
          const answer = screen(...args), sent = JSON.parse(answer.value);
          sent.layout?.topics.reverse();
          return { ...answer, value: JSON.stringify(sent) };
        })(HealthEngine.screenJson) });
        """)
        XCTAssertTrue(launch.relaunch())
        let landed = await landed(launch)
        XCTAssertEqual(HealthPage(try XCTUnwrap(landed).store).order.map(\.topic), before.reversed())
    }

    func testARelaunchCountsThePlanShownOnce_US25_AC92() {
        let sdk = CountingSDK()
        let analytics = Analytics(sdk: sdk, projectId: "p", testing: false)
        analytics.start(in: UIWindow())
        analytics.planShown()
        analytics.planShown()
        XCTAssertEqual(sdk.events, [Analytics.Event.recordPlanShown.rawValue])
    }
}

/// The phone's clock, and what was asked of the release folder.
private final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var held = (now: Date.now, requests: [String]())
    var now: Date {
        get { lock.withLock { held.now } }
        set { lock.withLock { held.now = newValue } }
    }
    var requests: [String] {
        get { lock.withLock { held.requests } }
        set { lock.withLock { held.requests = newValue } }
    }
}

@MainActor
private final class CountingSDK: AnalyticsSDK {
    var events: [String] = []
    func mask(_ view: UIView) {}
    func start(projectId: String) -> Bool { true }
    func screen(_ name: String) {}
    func event(_ name: String) { events.append(name) }
}
