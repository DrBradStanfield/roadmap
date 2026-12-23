import XCTest
@testable import HealthRoadmap

/// US-82 AC8 on the iPhone: where the list lives, and every way the app deletes it.
@MainActor
final class InboxFileTests: XCTestCase, CloudFixtures {
    private var kit: InboxKit!

    override func setUp() async throws { kit = try InboxKit(record: record(days: ["2026-10-01"], device: "web")) }
    override func tearDown() async throws { kit.cleanUp() }

    private func keepAList() throws { try InboxFile(folder: kit.folder).save("a list") }
    private func exists(_ name: String) -> Bool { FileManager.default.fileExists(atPath: kit.folder.appending(path: name).path(percentEncoded: false)) }

    func testTheListIsKeptAsTheRecordIs() throws {
        let folder = try RecordStore.appFolder(in: kit.folder, named: "Kept")
        let file = InboxFile(folder: folder)
        XCTAssertNil(try file.load(), "no list is not an error")
        try file.save("a list")
        XCTAssertEqual(try file.load(), "a list")
        XCTAssertEqual(try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        try RecordStore.write("{}", to: RecordStore.file(in: folder))
        let protection = { (url: URL) in try FileManager.default.attributesOfItem(atPath: url.path(percentEncoded: false))[.protectionKey] as? FileProtectionType }
        XCTAssertEqual(try protection(file.url), try protection(RecordStore.file(in: folder)), "the same protection as the record")
        try file.remove()
        XCTAssertNil(try file.load())
        XCTAssertNoThrow(try file.remove(), "nothing to remove is not an error")
    }

    func testAListThatCannotBeReadNeverLooksGone() throws {
        try keepAList()
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: kit.list.path(percentEncoded: false))
        XCTAssertThrowsError(try InboxFile(folder: kit.folder).load())
    }

    func testADisconnectDeletesTheListAndOneItCannotDeleteKeepsTheCloud() async throws {
        let (_, sync, _) = try kit.launch()
        await sync.start()
        try keepAList()
        try kit.stick(true)
        let stopped = await sync.disconnectOutcome()
        XCTAssertEqual(stopped, .failed)
        XCTAssertEqual(sync.provider, .dropbox, "still connected")
        XCTAssertTrue(exists("sync-provider"), "the list goes before the provider file")
        XCTAssertTrue(sync.recordOpen, "the record opened again")
        try kit.stick(false)
        Inbox.owesOff = true
        let done = await sync.disconnectOutcome()
        XCTAssertEqual(done, .done(copied: true))
        XCTAssertFalse(kit.hasList)
        XCTAssertTrue(Inbox.owesOff, "a no still owed goes first when a cloud connects again")
    }

    func testAnEraseInTheCloudEndsAnOwedOff_US82_AC13() async throws {
        let (_, sync, _) = try kit.launch()
        await sync.start()
        Inbox.owesOff = true
        let result = try await sync.erase(chatHistory: nil, keepChat: { _ in true })
        XCTAssertEqual(result?.erased, true)
        XCTAssertFalse(Inbox.owesOff)
    }

    func testASwitchDeletesTheListBeforeAnotherCloudConnects() async throws {
        let (_, sync, _) = try kit.launch()
        await sync.start()
        try keepAList()
        try kit.stick(true)
        guard case .stopped(.failed) = try await sync.switchTo(.googleDrive, authenticate: { _, _ in XCTFail("no sign-in starts"); throw OAuthClient.Failure.cancelled })
        else { return XCTFail("it switched") }
        try kit.stick(false)
        guard case .failed = try await sync.switchTo(.googleDrive, authenticate: { [kit] _, _ in
            let left = kit!.hasList
            XCTAssertFalse(left, "gone before the sign-in")
            throw OAuthClient.Failure.cancelled
        }) else { return XCTFail("the sign-in was cancelled") }
    }

    func testConnectStartsOnlyOnceALeftoverIsGone() async throws {
        SyncFiles(folder: kit.folder).remove(SyncFiles(folder: kit.folder).provider)
        let (_, sync, _) = try kit.launch()
        try keepAList()
        try kit.stick(true)
        do {
            try await sync.connect(.dropbox) { _, _ in XCTFail("no sign-in starts"); throw OAuthClient.Failure.cancelled }
            XCTFail("connected")
        } catch { XCTAssertEqual(error.localizedDescription, "Couldn't connect to Dropbox. Try again.") }
        try kit.stick(false)
        try await sync.connect(.dropbox, authenticate: signIn())
        XCTAssertFalse(kit.hasList)
    }

    func testSigningInAgainToTheSameAccountKeepsTheList() async throws {
        let (_, sync, inbox) = try kit.launch()
        kit.add(1)
        await sync.start()
        await inbox.run(.auto)
        await inbox.run(.enable)
        XCTAssertTrue(kit.hasList)
        try await sync.connect(.dropbox, authenticate: signIn())
        XCTAssertTrue(sync.recordOpen)
        XCTAssertTrue(kit.hasList)
    }

    func testALaunchWithNoCloudDeletesALeftover() throws {
        SyncFiles(folder: kit.folder).remove(SyncFiles(folder: kit.folder).provider)
        try keepAList()
        _ = try kit.launch()
        XCTAssertFalse(kit.hasList)
    }

    func testDeletingAllMyDataOnThePhoneDeletesTheListOrSaysItDidNot() async throws {
        SyncFiles(folder: kit.folder).remove(SyncFiles(folder: kit.folder).provider)
        let (store, _, _) = try kit.launch()
        try keepAList()
        try kit.stick(true)
        let before = store.recordJSON
        guard case .notWritten = await store.erasePhone(historyJSON: nil, keepChat: { _ in true }) else { return XCTFail("it said it erased everything") }
        XCTAssertEqual(store.recordJSON, before)
        try kit.stick(false)
        Inbox.owesOff = true
        let erased = await store.erasePhone(historyJSON: nil, keepChat: { _ in true })
        XCTAssertEqual(erased, .erased(chatErased: true))
        XCTAssertFalse(kit.hasList)
        XCTAssertFalse(Inbox.owesOff)
    }
}
