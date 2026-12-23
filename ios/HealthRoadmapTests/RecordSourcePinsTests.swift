import XCTest
@testable import HealthRoadmap

@MainActor
final class RecordSourcePinsTests: XCTestCase, CloudFixtures {
    private var folder: URL!
    private var tokens: TokenStore!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Record Source \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    /// The cloud record must have the phone's eraseEpoch.
    private func cloudRecord(from phone: String, day: String, engine: HealthEngine) throws -> String {
        try XCTUnwrap(engine.blocking { try $0.apply(.add(metric: "weight", value: 80, day: day), to: phone, now: .now, deviceId: "web") }.record)
    }

    private func phoneFileDays() -> [String] {
        (try? String(contentsOf: RecordStore.file(in: folder), encoding: .utf8)).map(activeDays) ?? []
    }

    private func holdEngine(_ engine: HealthEngine) -> () -> Void {
        let held = DispatchSemaphore(value: 0)
        engine.enqueue { _ in held.wait() }
        return { held.signal() }
    }

    private func sourceChanges(_ store: RecordStore) -> XCTestExpectation {
        let changed = XCTestExpectation(description: "the source changes")
        withObservationTracking { _ = store.source } onChange: { changed.fulfill() }
        return changed
    }


    func testShowPhoneReportsTheCloudUntilThePhoneRecordLands() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let phone = store.recordJSON
        let cloud = try cloudRecord(from: phone, day: "2026-10-02", engine: engine)
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)).value
        XCTAssertEqual(store.screen.erase, "e-1")
        let drawsOnCloud = store.draws

        let release = holdEngine(engine)
        let leaving = sourceChanges(store)
        let showing = store.showPhone()
        await fulfillment(of: [leaving], timeout: 10)
        XCTAssertEqual(store.screen.erase, "e-1", "the screen still reports the cloud")
        XCTAssertEqual(store.mark.erase, "e-1")
        XCTAssertNil(store.recordSource, "no source for Apple Health while it moves")
        XCTAssertEqual(store.recordJSON, cloud, "the record is still the cloud's")
        XCTAssertEqual(store.draws, drawsOnCloud, "and so is the drawing")
        let seen = store.screen
        let asked = Task { await store.apply(.add(metric: "weight", value: 82, day: "2026-10-07"), as: seen) }
        release()
        await showing.value
        XCTAssertNil(store.screen.erase, "the phone's record once its read lands")
        XCTAssertEqual(store.recordJSON, phone)
        XCTAssertEqual(store.draws, drawsOnCloud + 1)
        let result = await asked.value
        XCTAssertEqual(result, .refused(message: "Your record changed while this was open, so this was not saved. Close this and enter the value again.", existingId: nil))
        XCTAssertFalse(phoneFileDays().contains("2026-10-07"), "the edit never reaches the phone's file")
        XCTAssertEqual(store.recordJSON, phone)
    }

    private func leavingTheCloud(_ store: RecordStore, engine: HealthEngine) async throws -> (release: () -> Void, showing: Task<Void, Never>) {
        let cloud = try cloudRecord(from: store.recordJSON, day: "2026-10-02", engine: engine)
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)).value
        let release = holdEngine(engine)
        let leaving = sourceChanges(store)
        let showing = store.showPhone()
        await fulfillment(of: [leaving], timeout: 10)
        XCTAssertEqual(store.screen.erase, "e-1", "leaving: the screen still reports the cloud")
        return (release, showing)
    }

    func testAnUploadSavedWhileLeavingTheCloudIsRefused() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let (release, showing) = try await leavingTheCloud(store, engine: engine)
        store.pinScreen()
        defer { store.unpinScreen() }
        let opened = store.pinned ?? store.screen
        var drive = try UploadPageTests.Drive()
        drive.pick(["lab", "letter"])
        drive.read("lab", UploadPageTests.lab(values: UploadPageTests.ldl))
        drive.read("letter", UploadPageTests.letter())
        drive.step(UploadAction.saveEvent(promised: try drive.page().reviewed))
        let state = drive.state
        let asked = Task { await store.saveUpload(state: state, originals: [:], read: { _ in nil }, as: opened) }
        release()
        await showing.value
        let result = await asked.value
        XCTAssertEqual(result, .failure(LabRefusal(message: "Your record changed while this was open, so this was not saved. Close this and enter the value again.")))
        let onDisk = (try? Data(contentsOf: RecordStore.file(in: folder))).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        XCTAssertEqual((onDisk?["labValues"] as? [Any])?.count ?? 0, 0, "nothing reaches the phone's file")
        XCTAssertEqual((onDisk?["documents"] as? [Any])?.count ?? 0, 0, "nothing reaches the phone's file")
        XCTAssertFalse(store.recordJSON.contains("Cardiology follow-up"))
    }


    func testShowPhoneDropsTheCloudSession() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        XCTAssertEqual(store.source, .phone(link: nil), "no cloud record yet")
        let cloud = try cloudRecord(from: store.recordJSON, day: "2026-10-02", engine: engine)
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)).value
        XCTAssertEqual(store.source, .cloud(.init(erase: "e-1", session: 7, link: nil, drawnAccount: nil)))
        await store.showPhone().value
        XCTAssertEqual(store.source, .phone(link: nil), "the phone's file, and no session")
        XCTAssertEqual(store.recordSource, "phone")
    }

    func testADisconnectDropsTheCloudSession() async throws {
        let dropbox = CloudSyncTests.FakeDropbox()
        StubHTTP.handler = { dropbox.answer($0) }
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        guard case .cloud(let open) = store.source else { return XCTFail("the cloud record is open: \(store.source)") }
        XCTAssertEqual(sync.connection.shownSession, open.session)
        let copied = await sync.disconnect()
        XCTAssertTrue(copied)
        XCTAssertEqual(sync.status, .onPhone)
        XCTAssertEqual(store.source, .phone(link: nil), "no link and no session")
        XCTAssertEqual(store.recordSource, "phone")
    }


    func testTheLinkMovesWithTheSourceAndOnlyCloudSyncSetsIt() async throws {
        let dropbox = CloudSyncTests.FakeDropbox()
        StubHTTP.handler = { dropbox.answer($0) }
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        dropbox.put(try record(days: ["2026-10-01"], device: "web"))
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        guard case .cloud(let open) = store.source, let link = open.link else { return XCTFail("a linked cloud record: \(store.source)") }
        XCTAssertTrue(link.account.hasPrefix("dropbox"), link.account)
        XCTAssertEqual(store.recordSource, link.account)
        await store.showPhone().value
        XCTAssertEqual(store.source, .phone(link: link), "a bare showPhone keeps the link")
        XCTAssertNil(store.recordSource, "so the phone's file has no source while connected")
        _ = await sync.disconnect()
        XCTAssertEqual(store.source, .phone(link: nil), "Disconnect clears it")
        XCTAssertEqual(store.recordSource, "phone")
    }

    func testTheSourceIsTheAccountTheShownRecordWasDrawnUnder() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let pending = PhoneFiles(record: nil, pending: nil)
        store.link(.init(account: "dropbox:A", pending: pending))
        let cloud = try cloudRecord(from: store.recordJSON, day: "2026-10-02", engine: engine)
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)).value
        XCTAssertEqual(store.recordSource, "dropbox:A")

        let release = holdEngine(engine)
        let held = store.redraw()
        store.link(.init(account: "googleDrive:B", pending: pending))
        XCTAssertNil(store.recordSource, "the shown record is A's: no source while the link says B")
        release()
        await held.value
        XCTAssertNil(store.recordSource, "still A's record on screen")

        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-2", session: 8)).value
        XCTAssertEqual(store.recordSource, "googleDrive:B", "B's own record names B")
    }

    func testASameSessionReReadAfterARelinkKeepsTheDrawnAccount() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let pending = PhoneFiles(record: nil, pending: nil)
        let a = RecordStore.Source.Link(account: "dropbox:A", pending: pending)
        let b = RecordStore.Source.Link(account: "googleDrive:B", pending: pending)
        store.link(a)
        let cloud = try cloudRecord(from: store.recordJSON, day: "2026-10-02", engine: engine)
        let view = HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)
        await store.showCloud(view).value
        XCTAssertEqual(store.recordSource, "dropbox:A")

        let release = holdEngine(engine)
        let reread = store.showCloud(view)
        store.link(b)
        release()
        await reread.value
        XCTAssertEqual(store.source, .cloud(.init(erase: "e-1", session: 7, link: b, drawnAccount: "dropbox:A")))
        XCTAssertNil(store.recordSource, "A's record is shown: no source while the link says B")

        await store.showPhone().value
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-2", session: 8)).value
        XCTAssertEqual(store.recordSource, "googleDrive:B", "B's own record names B")
    }


    func testACloudMarkDoesNotLandOnThePhoneRecord() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let cloud = try cloudRecord(from: store.recordJSON, day: "2026-10-02", engine: engine)
        await store.showCloud(HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)).value
        let onCloud = store.mark
        XCTAssertEqual(onCloud.erase, "e-1")
        await store.showPhone().value
        XCTAssertNil(store.mark.erase)
        XCTAssertTrue(onCloud.holds(at: store.mark), "Mark.holds is unchanged: the chat sees no erase")
        let result = await store.applyNow(.add(metric: "weight", value: 81, day: "2026-10-05"), on: onCloud)
        XCTAssertNil(result, "the batch read on the cloud writes nothing on the phone")
        XCTAssertFalse(phoneFileDays().contains("2026-10-05"))
        XCTAssertFalse(activeDays(store.recordJSON).contains("2026-10-05"))
    }

    func testAPhoneMarkDoesNotLandOnTheCloudRecord() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let onPhone = store.mark
        XCTAssertNil(onPhone.erase)
        let cloud = try cloudRecord(from: store.recordJSON, day: "2026-10-02", engine: engine)
        let shown = await store.handOver(to: HealthEngine.CloudView(record: cloud, erase: "e-1", session: 7)) { true }
        XCTAssertTrue(shown)
        XCTAssertEqual(store.mark.erase, "e-1")
        XCTAssertTrue(onPhone.holds(at: store.mark), "Mark.holds is unchanged: the chat sees no erase")
        let result = await store.applyNow(.add(metric: "weight", value: 81, day: "2026-10-05"), on: onPhone)
        XCTAssertNil(result, "the batch read on the phone writes nothing on the cloud record")
        XCTAssertEqual(store.recordJSON, cloud)
        XCTAssertFalse(phoneFileDays().contains("2026-10-05"))
    }
}
