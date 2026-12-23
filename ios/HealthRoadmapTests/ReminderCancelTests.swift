import os
import XCTest
@testable import HealthRoadmap

/// US-25 AC16c (US-11 AC4c): an iPhone cloud erase that stands asks Brad's server once to stop
/// the email reminders the record had opted into, as the web's erase does. A refused erase and a
/// phone-only erase send nothing; a cancel that fails changes nothing the person sees.
@MainActor
final class ReminderCancelTests: XCTestCase {
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!
    /// The cancel requests, as the server would read them. StubHTTP answers off the main thread.
    private final class Server: @unchecked Sendable {
        private let lock = NSLock()
        private var bodies: [[String: Any]] = []
        var status = 200
        var arrived: XCTestExpectation?
        var sent: [[String: Any]] { lock.withLock { bodies } }
        func answer(_ request: StubHTTP.Request) -> StubHTTP.Answer {
            lock.withLock { bodies.append((try? JSONSerialization.jsonObject(with: request.body) as? [String: Any]) ?? [:]) }
            arrived?.fulfill()
            return .init(status: status, body: Data(#"{"success":true,"count":1}"#.utf8))
        }
    }
    private var server: Server!
    private var sent: [[String: Any]] { server.sent }
    private var cancelStatus: Int { get { server.status } set { server.status = newValue } }
    private var cancelArrived: XCTestExpectation? { get { server.arrived } set { server.arrived = newValue } }

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Reminder Cancel \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        dropbox = CloudSyncTests.FakeDropbox()
        server = Server()
        let (fake, server) = (dropbox!, server!)
        StubHTTP.handler = { request in
            request.url.path == ReminderCancelClient.path ? server.answer(request) : fake.answer(request)
        }
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        try? FileManager.default.removeItem(at: folder)
    }

    private func eraser(connected: Bool) async throws -> (DataEraser, RecordStore) {
        if connected { try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider")) }
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let client = ReminderCancelClient(attest: AppAttestClient(session: StubHTTP.session()))
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()), emailReminders: client)
        let chat = ChatHistoryStore(engine: engine, folder: folder, deviceId: "ios-test")
        let eraser = DataEraser(store: store, sync: sync, chat: chat, reminders: nil, health: nil, live: nil, emailReminders: client)
        if connected { await sync.start() }
        return (eraser, store)
    }

    /// A record with one weight and an active email-reminders opt-in.
    private func optedIn() throws -> [String: Any] {
        let engine = try HealthEngine()
        var json = try engine.blocking { try $0.newRecord(now: .now, deviceId: "web", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        json = try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 80, day: "2026-10-01"), to: json, now: .now, deviceId: "web") }.record)
        var record = try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any]
        record["reminderOptIn"] = ["status": "active", "token": "test-token-good", "email": "user@example.com", "provider": "dropbox", "updatedAt": "2026-10-01T00:00:00.000Z", "lamport": 1]
        return record
    }

    /// The cancel arrived once and, a while after the erase finished, no second one came.
    private func assertSentOnce(file: StaticString = #filePath, line: UInt = #line) async throws {
        await fulfillment(of: [cancelArrived!], timeout: 10)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(sent.count, 1, "sent once, never again", file: file, line: line)
        XCTAssertEqual(sent.first?["tokens"] as? [String], ["test-token-good"], file: file, line: line)
    }

    func testCloudEraseWithActiveOptInSendsOneCancel() async throws {
        dropbox.put(try optedIn())
        let (eraser, _) = try await eraser(connected: true)
        cancelArrived = expectation(description: "the cancel is sent")

        guard case .erased = await eraser.eraseAll() else { return XCTFail("the erase was refused") }
        try await assertSentOnce()
    }

    /// An erase the cloud could not take is held for the next save; its erased copy stands, so
    /// the cancel goes now, once, as the web's does.
    func testHeldCloudEraseSendsOneCancel() async throws {
        dropbox.put(try optedIn())
        let (eraser, _) = try await eraser(connected: true)
        dropbox.uploadsWork = false
        cancelArrived = expectation(description: "the cancel is sent")

        guard case .notSent = await eraser.eraseAll() else { return XCTFail("the erase is made here but not sent") }
        try await assertSentOnce()
    }

    /// The phone's own rows came from a cloud record copied down, which may still stand with the
    /// person's consent on the web: a phone-only erase leaves those reminders alone.
    func testPhoneEraseWithActiveOptInSendsNoCancel() async throws {
        try JSONSerialization.data(withJSONObject: try optedIn()).write(to: folder.appending(path: "health-roadmap.json"))
        let (eraser, _) = try await eraser(connected: false)
        cancelArrived = expectation(description: "no cancel is sent")
        cancelArrived!.isInverted = true

        guard case .erased = await eraser.eraseAll() else { return XCTFail("the erase was refused") }
        await fulfillment(of: [cancelArrived!], timeout: 2)

        XCTAssertTrue(sent.isEmpty)
    }

    func testRefusedEraseSendsNoCancel() async throws {
        dropbox.put(try optedIn())
        let (eraser, _) = try await eraser(connected: true)
        dropbox.online = false
        cancelArrived = expectation(description: "no cancel is sent")
        cancelArrived!.isInverted = true

        guard case .refused = await eraser.eraseAll() else { return XCTFail("nothing may be erased") }
        await fulfillment(of: [cancelArrived!], timeout: 2)

        XCTAssertTrue(sent.isEmpty)
    }

    /// US-11 AC4c, US-81 AC6: the cancel is asked before this file is, and the file is then emptied.
    func testTheCancelGoesBeforeTheAppleHealthFileIsTouched_US11_AC4c() async throws {
        dropbox.put(try optedIn())
        dropbox.health = (#"{"schemaVersion":1,"meta":{"lamport":1,"eraseEpoch":0,"erasedAt":null},"sharing":{"on":true,"generation":1,"floor":0,"writer":"ios-test","from":null},"days":{"2026-10-01":{"g":1,"w":"ios-test","n":1,"at":"2026-10-01T09:00:00Z","steps":10}}}"#, 1)
        let (eraser, _) = try await eraser(connected: true)
        cancelArrived = expectation(description: "the cancel is sent")
        let (fake, server) = (dropbox!, server!)
        let healthBefore = OSAllocatedUnfairLock<Int?>(initialState: nil)
        StubHTTP.handler = { request in
            guard request.url.path == ReminderCancelClient.path else { return fake.answer(request) }
            let asked = fake.healthRequests
            healthBefore.withLock { $0 = asked }
            return server.answer(request)
        }

        guard case .erased = await eraser.eraseAll() else { return XCTFail("the erase was refused") }
        try await assertSentOnce()

        XCTAssertEqual(healthBefore.withLock { $0 }, 0, "nothing asked of the file before the cancel")
        let file = try JSONSerialization.jsonObject(with: Data(try XCTUnwrap(dropbox.health).text.utf8)) as! [String: Any]
        XCTAssertEqual((file["days"] as? [String: Any])?.count, 0)
        XCTAssertEqual((file["sharing"] as? [String: Any])?["on"] as? Bool, false)
    }

    func testAnAppleHealthFileThatCannotBeReachedIsSaidInTheErasesWords_US81_AC6() async throws {
        dropbox.put(try optedIn())
        dropbox.healthWorks = false
        let (eraser, _) = try await eraser(connected: true)

        guard case .erased(let words) = await eraser.eraseAll() else { return XCTFail("the erase was refused") }
        XCTAssertTrue(words.contains("Any Apple Health data saved in your cloud folder could not be deleted just now."), words)
    }

    func testFailedCancelStillFinishesErase() async throws {
        dropbox.put(try optedIn())
        cancelStatus = 503
        let (eraser, store) = try await eraser(connected: true)
        cancelArrived = expectation(description: "the cancel is sent")

        guard case .erased(let words) = await eraser.eraseAll() else { return XCTFail("the erase was refused") }
        try await assertSentOnce() // no retry

        XCTAssertEqual(eraser.outcome, .erased(words), "the person is told nothing of the failed cancel")
        XCTAssertFalse(words.localizedCaseInsensitiveContains("email"))
        XCTAssertEqual(store.erasures, 1)
        XCTAssertEqual((dropbox.record["meta"] as? [String: Any])?["eraseEpoch"] as? Int, 1)
    }
}
