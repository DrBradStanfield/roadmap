import XCTest
@testable import HealthRoadmap

@MainActor
final class CloudDisconnectTests: XCTestCase, CloudFixtures {
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Cloud Disconnect \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        dropbox = CloudSyncTests.FakeDropbox()
        let fake = dropbox!
        StubHTTP.handler = { fake.answer($0) }
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        tokens.delete(.googleDrive)
        for name in ["sync-provider", "sync-account", "sync-account-email", "sync-pending"] { stick(name, false) }
        try? FileManager.default.removeItem(at: folder)
    }

    private func app(connected: Bool = true, tokens kept: TokenStore? = nil, oauth: OAuthClient? = nil) throws -> (store: RecordStore, sync: CloudSync) {
        if connected { try write("dropbox", "sync-provider") }
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let client = oauth ?? OAuthClient(tokens: kept ?? tokens, session: StubHTTP.session())
        return (store, CloudSync(engine: engine, store: store, oauth: client))
    }

    private func answerGoogleToo() {
        let fake = dropbox!
        let scope = CloudProvider.driveFileScope
        StubHTTP.handler = { request in
            switch (request.url.host, request.url.path) {
            case ("oauth2.googleapis.com", "/token"):
                .init(body: Data(#"{"access_token":"token-g","refresh_token":"r-g","expires_in":3600,"scope":"\#(scope)"}"#.utf8))
            case ("www.googleapis.com", "/drive/v3/about"):
                .init(body: Data(#"{"user":{"permissionId":"test-account-b"}}"#.utf8))
            default:
                fake.answer(request)
            }
        }
    }

    private func connectDrive(_ sync: CloudSync) async throws {
        answerGoogleToo()
        let drive = heldSignIn()
        drive.release()
        try await sync.connect(.googleDrive, authenticate: drive.authenticate)
        XCTAssertEqual(sync.provider, .googleDrive)
    }

    // The Keychain still refuses deletes. The caller switches it back.
    private func dropboxTokenLeftByADisconnect() async throws -> (CloudSync, OAuthClient) {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        try write("dbid:A", "sync-account")
        var keeping = tokens!
        keeping.failsDeletes = true
        let oauth = OAuthClient(tokens: keeping, session: StubHTTP.session())
        let (_, sync) = try app(oauth: oauth)
        await sync.start()
        _ = await sync.disconnectOutcome()
        XCTAssertNil(sync.provider)
        XCTAssertTrue(tokens.load(.dropbox) != nil, "the Keychain kept it")
        return (sync, oauth)
    }

    private func relaunch() throws -> CloudSync {
        try app(connected: false).sync
    }

    private func write(_ text: String, _ name: String) throws {
        try Data(text.utf8).write(to: folder.appending(path: name))
    }

    private func text(_ name: String) -> String? {
        try? String(contentsOf: folder.appending(path: name), encoding: .utf8)
    }

    private func exists(_ name: String) -> Bool {
        FileManager.default.fileExists(atPath: folder.appending(path: name).path(percentEncoded: false))
    }

    private func stick(_ name: String, _ on: Bool) {
        let path = folder.appending(path: name).path(percentEncoded: false)
        guard FileManager.default.fileExists(atPath: path) else { return }
        try? FileManager.default.setAttributes([.immutable: on], ofItemAtPath: path)
    }

    private func assertARelaunchReadsTheSame(_ sync: CloudSync, opens: Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        if let onFile = text("sync-provider").flatMap(CloudProvider.init(rawValue:)) {
            XCTAssertNotNil(tokens.load(onFile), "never a provider file without tokens", file: file, line: line)
        }
        let next = try relaunch()
        XCTAssertEqual(next.provider, sync.provider, "a relaunch reads the same cloud", file: file, line: line)
        await next.start()
        XCTAssertEqual(next.recordOpen, opens, file: file, line: line)
    }


    func testADisconnectWhoseProviderFileStaysKeepsTheCloud_US25_AC11m() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        try write("dbid:A", "sync-account")
        try write("person@example.com", "sync-account-email")
        let (_, sync) = try app()
        await sync.start()
        XCTAssertTrue(sync.recordOpen)
        stick("sync-provider", true)
        let outcome = await sync.disconnectOutcome()
        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(sync.provider, .dropbox, "still connected")
        XCTAssertTrue(sync.recordOpen, "the record opened again")
        XCTAssertNotNil(tokens.load(.dropbox), "the tokens stay")
        XCTAssertEqual(text("sync-account"), "dbid:A", "nothing else was removed")
        XCTAssertEqual(sync.accountEmail, "person@example.com")
        XCTAssertEqual(SyncStatusText.disconnectFailed(.dropbox), "Couldn't disconnect from Dropbox. Try again.")
        stick("sync-provider", false)
        try await assertARelaunchReadsTheSame(sync, opens: true)
    }

    func testADisconnectWhoseCleanupFailsEndsOnThePhoneAndTheNextLaunchFinishesIt_US25_AC11m() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        try write("dbid:A", "sync-account")
        let (_, sync) = try app()
        await sync.start()
        stick("sync-account", true)
        let outcome = await sync.disconnectOutcome()
        XCTAssertEqual(outcome, .done(copied: true))
        XCTAssertNil(sync.provider)
        XCTAssertEqual(sync.status, .onPhone)
        XCTAssertFalse(exists("sync-provider"))
        XCTAssertTrue(exists("sync-account"), "the removal failed")
        try await assertARelaunchReadsTheSame(sync, opens: false)
        stick("sync-account", false)
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        try write("1", "sync-pending")
        _ = try relaunch()
        XCTAssertFalse(exists("sync-account"), "the next launch removed it")
        XCTAssertFalse(exists("sync-pending"))
        XCTAssertNil(tokens.load(.dropbox), "and the token left behind")
    }

    func testASecondDisconnectWhileTheFirstClosesChangesNothing_US25_AC11m() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        try write("dbid:A", "sync-account")
        let (_, sync) = try app()
        await sync.start()
        let gate = StubHTTP.Gate()
        dropbox.downloadGate = gate
        let copyDown = nextDownload()
        let first = Task { await sync.disconnectOutcome() }
        await arrive(copyDown)
        let second = await sync.disconnectOutcome()
        XCTAssertEqual(second, .refused, "a Disconnect is already closing")
        XCTAssertEqual(sync.status, .disconnecting)
        let dropped = XCTestExpectation(description: "a connect while closing returns at once")
        let reconnect = Task {
            defer { dropped.fulfill() }
            try await sync.connect(.dropbox, authenticate: signIn())
        }
        let returned = await XCTWaiter().fulfillment(of: [dropped], timeout: 5)
        XCTAssertEqual(returned, .completed, "a connect while closing is dropped at once")
        dropbox.downloadGate = nil
        gate.open()
        let outcome = await first.value
        _ = try? await reconnect.value
        XCTAssertEqual(outcome, .done(copied: true))
        XCTAssertNil(sync.provider)
        XCTAssertEqual(text("sync-provider"), sync.provider?.rawValue, "the files agree with the state")
        XCTAssertEqual(tokens.load(.dropbox) != nil, sync.provider == .dropbox, "the Keychain agrees with the state")
    }

    // The account file marks a token left after a failed delete.
    func testATokenTheKeychainKeptIsRemovedAtTheNextLaunch_US25_AC11m() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        try write("dbid:A", "sync-account")
        var keeping = tokens!
        keeping.failsDeletes = true
        let (_, sync) = try app(tokens: keeping)
        await sync.start()
        _ = await sync.disconnectOutcome()
        XCTAssertNil(sync.provider)
        XCTAssertNotNil(tokens.load(.dropbox), "the Keychain kept it")
        _ = try relaunch()
        XCTAssertNil(tokens.load(.dropbox), "the next launch removed it")
        XCTAssertFalse(exists("sync-account"))
    }

    private func nextDownload() -> XCTestExpectation {
        let arrived = XCTestExpectation(description: "a record download arrives")
        dropbox.onDownload = { [weak dropbox] in
            dropbox?.onDownload = nil
            arrived.fulfill()
        }
        return arrived
    }

    private func arrive(_ expectation: XCTestExpectation, file: StaticString = #filePath, line: UInt = #line) async {
        let result = await XCTWaiter().fulfillment(of: [expectation], timeout: 10)
        XCTAssertEqual(result, .completed, expectation.description, file: file, line: line)
    }

    // A failed copy does not stop Disconnect. Changes on other devices may be missing.
    func testACopyDownThatFailsStillEndsOnThePhone_US25_AC11m() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let (store, sync) = try app()
        await sync.start()
        XCTAssertTrue(sync.recordOpen)
        dropbox.online = false
        let outcome = await sync.disconnectOutcome()
        XCTAssertEqual(outcome, .done(copied: false))
        XCTAssertNil(sync.provider)
        XCTAssertEqual(sync.status, .onPhone)
        XCTAssertNil(store.cloudErase)
        XCTAssertFalse(exists("sync-provider"))
        XCTAssertNil(tokens.load(.dropbox))
    }

    func testATokenLeftByAFailedDeleteGoesWithTheNextCloudsDisconnect_US25_AC11m() async throws {
        let (sync, oauth) = try await dropboxTokenLeftByADisconnect()
        try await connectDrive(sync)
        XCTAssertTrue(tokens.load(.dropbox) != nil, "the connect's sweep met the same refusal")
        oauth.tokens.failsDeletes = false
        _ = await sync.disconnectOutcome()
        XCTAssertNil(sync.provider)
        XCTAssertTrue(tokens.load(.dropbox) == nil, "Drive's Disconnect removed Dropbox's left token")
        XCTAssertTrue(tokens.load(.googleDrive) == nil, "and Drive's")
    }

    func testDisconnectRemovesALeftoverTokenOfAnotherCloud_US25_AC11m() async throws {
        tokens.delete(.dropbox)
        try write("google-drive", "sync-provider")
        try tokens.save(OAuthTokens(accessToken: "token-g", refreshToken: "r-g", expiresAt: .distantFuture), for: .googleDrive)
        let (_, sync) = try app(connected: false)
        XCTAssertEqual(sync.provider, .googleDrive)
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        _ = await sync.disconnectOutcome()
        XCTAssertNil(sync.provider)
        XCTAssertTrue(tokens.load(.dropbox) == nil, "the leftover Dropbox token is gone")
        XCTAssertTrue(tokens.load(.googleDrive) == nil, "and Drive's")
    }

    func testATokenLeftByAFailedDeleteGoesOnceAnotherCloudConnects_US25_AC11m() async throws {
        let (sync, oauth) = try await dropboxTokenLeftByADisconnect()
        oauth.tokens.failsDeletes = false
        try await connectDrive(sync)
        XCTAssertTrue(tokens.load(.dropbox) == nil, "Dropbox's left token is gone")
        XCTAssertTrue(tokens.load(.googleDrive) != nil, "Drive's is kept")
    }

    func testAFailedFirstConnectRemovesEveryCloudsTokens_US25_AC11m() async throws {
        var refusing = tokens!
        refusing.failsSaves = true
        let (_, sync) = try app(connected: false, tokens: refusing)
        XCTAssertTrue(tokens.load(.dropbox) != nil, "a stale token with no cloud on file")
        answerGoogleToo()
        let drive = heldSignIn()
        drive.release()
        do {
            try await sync.connect(.googleDrive, authenticate: drive.authenticate)
            XCTFail("a sign-in the Keychain refused cannot connect")
        } catch {
            XCTAssertTrue(error is KeychainError, "\(error)")
        }
        XCTAssertNil(sync.provider)
        XCTAssertTrue(tokens.load(.dropbox) == nil, "the stale token went with the unkeep")
        XCTAssertTrue(tokens.load(.googleDrive) == nil)
        XCTAssertFalse(exists("sync-account"), "every delete worked, so the mark went")
    }

    func testAConnectSweepsOtherCloudsTokensAndKeepsItsOwn_US25_AC11m() async throws {
        let (_, sync) = try app(connected: false)
        XCTAssertNotNil(tokens.load(.dropbox), "a stale token with no cloud on file")
        try await connectDrive(sync)
        XCTAssertNil(tokens.load(.dropbox), "the stale token is gone")
        XCTAssertEqual(tokens.load(.googleDrive)?.refreshToken, "r-g", "the connected cloud's token is kept")
        let next = try relaunch()
        XCTAssertEqual(next.provider, .googleDrive)
        XCTAssertEqual(tokens.load(.googleDrive)?.refreshToken, "r-g")
    }


    func testAFirstConnectWhoseTokensCannotBeKeptLeavesNothing_US25_AC11m() async throws {
        tokens.delete(.dropbox)
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        var refusing = tokens!
        refusing.failsSaves = true
        let (_, sync) = try app(connected: false, tokens: refusing)
        do {
            try await sync.connect(.dropbox, authenticate: signIn())
            XCTFail("a sign-in the Keychain refused cannot connect")
        } catch {
            XCTAssertTrue(error is KeychainError, "\(error)")
        }
        XCTAssertNil(sync.provider)
        XCTAssertEqual(sync.status, .onPhone)
        XCTAssertNil(tokens.load(.dropbox))
        for name in ["sync-provider", "sync-account", "sync-account-email"] { XCTAssertFalse(exists(name), name) }
        try await assertARelaunchReadsTheSame(sync, opens: false)
    }

    func testAFirstConnectWhoseFileWriteFailsRemovesItsTokens_US25_AC11m() async throws {
        tokens.delete(.dropbox)
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let (_, sync) = try app(connected: false)
        try FileManager.default.createDirectory(at: folder.appending(path: "sync-account-email"), withIntermediateDirectories: false)
        do {
            try await sync.connect(.dropbox, authenticate: signIn())
            XCTFail("a connect whose files cannot be written cannot connect")
        } catch {}
        XCTAssertNil(sync.provider)
        XCTAssertNil(tokens.load(.dropbox), "the kept tokens went again")
        XCTAssertFalse(exists("sync-provider"))
        try await assertARelaunchReadsTheSame(sync, opens: false)
        XCTAssertFalse(exists("sync-account"))
        XCTAssertFalse(exists("sync-account-email"), "the next launch removed the leftover")
    }

    func testASecondSignInWhoseTokensCannotBeKeptStaysConnected_US25_AC11m() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        var refusing = tokens!
        refusing.failsSaves = true
        let (store, sync) = try app(tokens: refusing)
        await sync.start()
        XCTAssertTrue(sync.recordOpen)
        do {
            try await sync.connect(.dropbox, authenticate: signIn())
            XCTFail("a sign-in the Keychain refused cannot connect")
        } catch {
            XCTAssertTrue(error is KeychainError, "\(error)")
        }
        XCTAssertEqual(sync.provider, .dropbox, "still connected")
        XCTAssertFalse(sync.recordOpen, "closed, nothing behind the phone's record")
        // showPhone is queued. The screen reports the cloud until the phone's record lands.
        await drawn(store) { store.cloudErase == nil }
        XCTAssertNil(store.cloudErase)
        XCTAssertEqual(tokens.load(.dropbox)?.refreshToken, "r", "the old tokens stay")
        XCTAssertEqual(text("sync-provider"), "dropbox")
        try await assertARelaunchReadsTheSame(sync, opens: true)
    }


    private func eraseNotSent(engine: HealthEngine? = nil) async throws -> CloudSync {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        try write("dbid:A", "sync-account")
        if engine != nil { try write("dropbox", "sync-provider") }
        let sync = try engine.map { engine in
            CloudSync(engine: engine, store: try RecordStore(folder: folder, engine: engine, deviceId: "ios-test"), oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        } ?? app().sync
        await sync.start()
        XCTAssertTrue(sync.recordOpen)
        dropbox.uploadsWork = false
        let erased = try await sync.erase(chatHistory: nil) { _ in true }
        XCTAssertEqual(erased?.success, false)
        XCTAssertEqual(erased?.erased, true, "made here, not sent")
        return sync
    }

    private func cloudEpoch() -> Int? {
        (dropbox.record["meta"] as? [String: Any])?["eraseEpoch"] as? Int
    }

    func testOfflineRelaunchKeepsTheErase_US25_AC16i() async throws {
        _ = try await eraseNotSent()
        dropbox.online = false
        let next = try relaunch()
        await next.start()
        XCTAssertFalse(next.recordOpen)
        let outcome = await next.disconnectOutcome()
        XCTAssertEqual(outcome, .eraseUnsent)
        XCTAssertNotNil(tokens.load(.dropbox))
        XCTAssertTrue(exists("sync-pending"))
        XCTAssertEqual(text("sync-provider"), "dropbox")
    }

    func testAnOfflineRelaunchSendsTheEraseAtTheAsk_US25_AC16i() async throws {
        _ = try await eraseNotSent()
        dropbox.online = false
        let next = try relaunch()
        await next.start()
        XCTAssertFalse(next.recordOpen)
        dropbox.online = true
        dropbox.uploadsWork = true
        let outcome = await next.disconnectOutcome()
        guard case .done = outcome else { return XCTFail("expected done, got \(outcome)") }
        XCTAssertEqual(cloudEpoch(), 1)
    }

    func testADisconnectWaitsWhileAnEraseIsUnsentOverAPassingFailure_US25_AC16i() async throws {
        let sync = try await eraseNotSent()
        let held = await sync.disconnectOutcome()
        XCTAssertEqual(held, .eraseUnsent)
        XCTAssertEqual(EraseText.unsent(.dropbox), "Your record is erased on this iPhone, but the erase may not have reached Dropbox yet. The app sends it again when Dropbox answers.")
        guard case .open = sync.connection else { return XCTFail("the Disconnect went ahead: \(sync.connection)") }
        XCTAssertEqual(sync.provider, .dropbox)
        XCTAssertEqual(text("sync-provider"), "dropbox", "the provider file stays")
        XCTAssertNotNil(tokens.load(.dropbox), "the tokens stay")
        XCTAssertNotEqual(cloudEpoch(), 1, "the erase is still unsent")

        dropbox.uploadsWork = true
        let outcome = await sync.disconnectOutcome()
        XCTAssertEqual(outcome, .done(copied: true))
        XCTAssertNil(sync.provider)
        XCTAssertEqual(cloudEpoch(), 1, "the ask sent the erase before the Disconnect")
        XCTAssertNil(text("sync-provider"))
    }

    func testAnEngineWithoutTheDoorDisconnectsAsBefore_US25_AC16i() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let without = "HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.cloudEraseHeld; return o; })(HealthEngine);"
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + without, sourceURL: nil, session: StubHTTP.session())
        let sync = try await eraseNotSent(engine: engine)
        let outcome = await sync.disconnectOutcome()
        XCTAssertEqual(outcome, .done(copied: true))
        XCTAssertNil(sync.provider)
        XCTAssertNil(text("sync-provider"))
        XCTAssertNotEqual(cloudEpoch(), 1, "today's residual: the erase is still unsent")
    }

    // Disconnect can proceed 24 hours after the first failed send, even with the erase unsent.
    func testADisconnectGoesAheadAsTodayOnceTheUnsentErase24HoursOld_US25_AC16i() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let later = "HealthEngine = (function (e) { var o = Object.assign({}, e), real = Date.now; o.cloudEraseHeld = function () { Date.now = function () { return real() + 86400000; }; return e.cloudEraseHeld(); }; return o; })(HealthEngine);"
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + later, sourceURL: nil, session: StubHTTP.session())
        let sync = try await eraseNotSent(engine: engine)
        let outcome = await sync.disconnectOutcome()
        XCTAssertEqual(outcome, .done(copied: true), "past the bound the unsent erase no longer holds")
        XCTAssertNil(sync.provider)
        XCTAssertNil(text("sync-provider"))
        XCTAssertNotEqual(cloudEpoch(), 1, "as today: the erase is still unsent")
    }

    func testAClearRefusalKeepsSayingTheCopyIsUnchanged_US25_AC16i() throws {
        XCTAssertEqual(EraseText.notSent(provider: .dropbox, refused: true, chatErased: true, cloudChat: .erased),
                       "Your record is erased on this iPhone, but Dropbox could not take the erase just now. The app sends it when Dropbox answers; until then the copy there is unchanged. Your chat history and reminders are deleted. Any website chat history in Dropbox is deleted too.")
        XCTAssertTrue(try HealthEngine.readCloudErase(#"{"success":false,"erased":true,"refused":true}"#).refused)
        XCTAssertFalse(try HealthEngine.readCloudErase(#"{"success":false,"erased":true}"#).refused, "an older engine, or an unknown result")
    }

    func testTheNotSentWordsSayWhatIsNotKnown_US25_AC16i() {
        XCTAssertEqual(EraseText.notSent(provider: .dropbox, refused: false, chatErased: true, cloudChat: .erased),
                       "Your record is erased on this iPhone, but the erase may not have reached Dropbox yet. The app sends it again when Dropbox answers. Your chat history and reminders are deleted. Any website chat history in Dropbox is deleted too.")
        XCTAssertEqual(EraseText.notSent(provider: .googleDrive, refused: false, chatErased: false, cloudChat: .unreachable),
                       "Your record is erased on this iPhone, but the erase may not have reached Google Drive yet. The app sends it again when Google Drive answers. Your reminders are deleted. Your chat history could not be deleted, so it is still on this iPhone. Your website conversations in Google Drive may not have been deleted. Try again to delete them.")
    }


    func testTheStatusIsReadFromTheConnectionOnly_US25_AC11m() async throws {
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let (store, sync) = try app()
        let derived = { CloudConnection.status(sync.connection, pending: self.exists("sync-pending")) }
        XCTAssertEqual(sync.connection, .closed(.init(provider: .dropbox, attempt: 0, connectedAt: 0)))
        XCTAssertEqual(sync.status, derived())
        await sync.start()
        guard case .open = sync.connection else { return XCTFail("start opened nothing: \(sync.connection)") }
        XCTAssertEqual(sync.status, derived())
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-02")))
        XCTAssertEqual(sync.status, derived())
        await sync.background()
        XCTAssertEqual(sync.status, derived())
        await sync.disconnect()
        XCTAssertEqual(sync.connection, .phone(attempt: 2, copiedFrom: .dropbox))
        XCTAssertEqual(sync.status, derived())
    }
}
