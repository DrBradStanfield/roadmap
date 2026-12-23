import os
import UIKit
import XCTest
@testable import HealthRoadmap

// Synthetic files only.
@MainActor
final class UploadSessionTests: XCTestCase, CloudFixtures {
    typealias Kit = UploadTestKit
    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!
    private var server = Kit.Server()

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Upload Session \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        dropbox = CloudSyncTests.FakeDropbox()
        server = Kit.Server()
        let (fake, server) = (dropbox!, server)
        StubHTTP.handler = { request in
            guard request.url.path == LabReadSender.path else { return fake.answer(request) }
            let n = server.seen.withLock { $0.append(""); return $0.count }
            let data = UploadPageTests.letter("Letter \(n)")
            let line = #"{"status":200,"body":{"success":true,"data":\#(data)}}"#
            return Kit.read("{\"accepted\":true}\n\(line)\n")
        }
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        try? FileManager.default.removeItem(at: folder)
    }

    private func phone() throws -> RecordStore {
        try RecordStore(folder: folder, engine: HealthEngine(session: StubHTTP.session()), deviceId: "ios-test")
    }

    private func session(_ store: RecordStore, save: (@Sendable (String, Int, Int) async -> String)? = nil) -> UploadSession {
        UploadSession(engine: store.engine, store: store, sender: LabReadSender(attest: Kit.client()), frame: .milliseconds(1), save: save)
    }

    private func page(_ session: UploadSession) -> UploadView? {
        if case .drawn(let text) = session.model.state { session.page(text) } else { nil }
    }

    private func until(_ what: String, line: UInt = #line, _ check: () async -> Bool) async throws { try await Kit.until(what, line: line, check) }

    private var recordOnDisk: String { (try? String(contentsOf: RecordStore.file(in: folder), encoding: .utf8)) ?? "" }

    func testOnThePhoneTheRecordIsWrittenBeforeSavedAndARepeatAddsNothing() async throws {
        let store = try phone()
        let files = Kit.pictures(2)
        var upload = session(store)
        _ = await upload.runner.pick(files, needsConsent: false)
        try await until("both read") { page(upload)?.save.enabled == true }
        XCTAssertEqual(page(upload)?.save.label, "Save 2 documents")
        var seenAtWrite: (done: Bool, onDisk: Bool)?
        store.onEdit = { [unowned self] in seenAtWrite = (page(upload)?.done != nil, recordOnDisk.contains("Letter 1") && recordOnDisk.contains("Letter 2")) }
        upload.send(.save)
        try await until("done") { page(upload)?.done != nil }
        XCTAssertEqual(seenAtWrite?.done, false, "the record was on disk before the page said saved")
        XCTAssertEqual(seenAtWrite?.onDisk, true)
        XCTAssertEqual(page(upload)?.done?.line, "Saved 2 documents.")
        upload.send(.close)

        upload = session(store)
        let before = store.recordJSON
        _ = await upload.runner.pick(files, needsConsent: false)
        try await until("known") { page(upload)?.summary == "Everything here is already in your record." }
        XCTAssertEqual(server.count, 2, "a known file is never sent")
        XCTAssertNil(page(upload)?.documents)
        XCTAssertEqual(page(upload)?.save.enabled, false)
        upload.send(.save)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(store.recordJSON, before, "a repeat writes nothing")
    }

    func testNothingIsSentBeforeConsentThenTheReadRuns() async throws {
        let store = try phone()
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: true)
        try await until("consent") { page(upload)?.phase == "consent" }
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(server.count, 0, "nothing leaves the phone before the agree")
        await upload.runner.consented()
        try await until("read") { page(upload)?.save.enabled == true }
        XCTAssertEqual(server.count, 1)
    }

    func testARefusedSaveIsOfferedAgainAndThenSaves() async throws {
        let store = try phone()
        let refusals = OSAllocatedUnfairLock(initialState: 1)
        let upload = session(store, save: { state, run, attempt in
            guard refusals.withLock({ let left = $0; $0 = max(0, $0 - 1); return left > 0 }) else {
                return UploadSession.event(await store.saveUpload(state: state, originals: [:], read: { _ in nil }, as: await store.screen), run: run, attempt: attempt)
            }
            return UploadSession.event(.failure(LabRefusal(message: "Not saved.")), run: run, attempt: attempt)
        })
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        try await until("read") { page(upload)?.save.enabled == true }
        upload.send(.save)
        try await until("refused") { page(upload)?.save.error == "Not saved." }
        XCTAssertEqual(page(upload)?.save.enabled, true)
        XCTAssertFalse(recordOnDisk.contains("Letter 1"))
        upload.send(.save)
        try await until("done") { page(upload)?.done != nil }
        XCTAssertTrue(recordOnDisk.contains("Letter 1"))
    }

    func testTheSaveDoorRefusesAStateNotSaving() async throws {
        let store = try phone()
        let before = store.recordJSON
        let state = #"{"phase":"choosing","platform":"phone","run":0}"#
        guard case .failure(let refusal) = await store.saveUpload(state: state, originals: [:], read: { _ in nil }, as: await store.screen) else { return XCTFail("saved") }
        XCTAssertEqual(refusal.message, "The upload is not saving.")
        XCTAssertEqual(store.recordJSON, before)
    }

    func testInTheCloudTheOriginalIsStoredAndTheRecordDrawnBeforeSaved() async throws {
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        dropbox.put(try record(days: [], device: "web"))
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        XCTAssertNotNil(store.cloudErase)
        let upload = session(store)
        let file = Kit.pictures(1)[0]
        _ = await upload.runner.pick([file], needsConsent: false)
        try await until("read") { page(upload)?.save.enabled == true }
        upload.send(.save)
        try await until("done") { page(upload)?.done != nil }
        XCTAssertTrue(store.recordJSON.contains("Letter 1"), "drawn before the page said saved")
        XCTAssertEqual(Array(dropbox.documents.values), [file.data], "the original stored")
        await sync.background()
        let row = try XCTUnwrap((dropbox.record["documents"] as? [[String: Any]])?.first)
        XCTAssertEqual(row["contentHash"] as? String, LabFileReader.contentHash(file.data))
        XCTAssertNil(page(upload)?.done?.unstored)
    }

    // Consent covers storing originals in the cloud only for reports picked from Files.
    func testInTheCloudAPhotoAndAScanStoreNoOriginal_US52_AC13e() async throws {
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        dropbox.put(try record(days: [], device: "web"))
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        XCTAssertNotNil(store.cloudErase)
        let shade = { (white: CGFloat) in UIGraphicsImageRenderer(size: CGSize(width: 300, height: 400)).image { context in
            UIColor(white: white, alpha: 1).setFill(); context.fill(CGRect(x: 0, y: 0, width: 300, height: 400))
        } }
        let jpeg = try XCTUnwrap(shade(0.5).jpegData(compressionQuality: 0.9))
        let pages = [shade(0.2), shade(0.4)]
        let sources: [(String, @Sendable () async throws -> [UploadRunner.Picked])] = [
            ("photo", { [try await LabFileReader.picked(photo: jpeg)] }),
            ("scan", { [try await LabFileReader.picked(scan: pages)] }),
        ]
        for (n, (name, read)) in sources.enumerated() {
            let upload = session(store)
            _ = await upload.start(read, needsConsent: false)
            try await until("\(name) read") { page(upload)?.save.enabled == true }
            upload.send(.save)
            try await until("\(name) saved") { page(upload)?.done != nil }
            XCTAssertEqual(page(upload)?.done?.line, "Saved 1 document.", name)
            XCTAssertNil(page(upload)?.done?.archived, name)
            XCTAssertNil(page(upload)?.done?.unstored, name)
            XCTAssertTrue(store.recordJSON.contains("Letter \(n + 1)"), "\(name): its letter saved")
            XCTAssertEqual(dropbox.documents.count, 0, "\(name): no original put")
            upload.send(.close)
            upload.end()
        }
        let repeated = session(store)
        _ = await repeated.start({ [try await LabFileReader.picked(photo: jpeg)] }, needsConsent: false)
        try await until("known") { page(repeated)?.summary == "Everything here is already in your record." }
        XCTAssertEqual(page(repeated)?.save.enabled, false)
        XCTAssertEqual(dropbox.documents.count, 0)
        repeated.end()
        let upload = session(store)
        defer { upload.end() }
        let file = Kit.pictures(1, from: 9)[0]
        _ = await upload.runner.pick([file], needsConsent: false)
        try await until("the file read") { page(upload)?.save.enabled == true }
        upload.send(.save)
        try await until("the file saved") { page(upload)?.done != nil }
        XCTAssertEqual(Array(dropbox.documents.values), [file.data])
    }

    // Save must never reread the source or rehash the reviewed bytes.
    func testTheOriginalStoredIsTheBytesReviewedNotTheSourceAtSave_US52_AC13d() async throws {
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        dropbox.put(try record(days: [], device: "web"))
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        let reviewed = Kit.pictures(1, from: 4)[0].data
        let source = folder.appending(path: "Letter.png")
        try reviewed.write(to: source)
        let upload = session(store)
        defer { upload.end() }
        _ = await upload.start({ try await LabFileReader.picked(source) { await engine.uploadRules(files: $0, members: $1) } }, needsConsent: false)
        try await until("read") { page(upload)?.save.enabled == true }
        try Kit.pictures(1, from: 7)[0].data.write(to: source)
        try FileManager.default.removeItem(at: source)
        upload.send(.save)
        try await until("saved") { page(upload)?.done != nil }
        XCTAssertEqual(Array(dropbox.documents.values), [reviewed], "the reviewed bytes stored")
        await sync.background()
        let row = try XCTUnwrap((dropbox.record["documents"] as? [[String: Any]])?.first)
        XCTAssertEqual(row["contentHash"] as? String, LabFileReader.contentHash(reviewed))
    }

    func testInTheCloudAPhotographedLabReportLeavesNoArchiveAndARepeatHasNothingNew_US52_AC13e() async throws {
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        dropbox.put(try record(days: [], device: "web"))
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        await sync.start()
        let (fake, server) = (dropbox!, server)
        StubHTTP.handler = { request in
            guard request.url.path == LabReadSender.path else { return fake.answer(request) }
            server.seen.withLock { $0.append("") }
            let line = #"{"status":200,"body":{"success":true,"data":\#(UploadPageTests.lab(values: UploadPageTests.ldl))}}"#
            return Kit.read("{\"accepted\":true}\n\(line)\n")
        }
        let photo = try await LabFileReader.picked(photo: try XCTUnwrap(UIGraphicsImageRenderer(size: CGSize(width: 300, height: 400)).image { context in
            UIColor.gray.setFill(); context.fill(CGRect(x: 0, y: 0, width: 300, height: 400))
        }.jpegData(compressionQuality: 0.9)))
        let first = session(store)
        _ = await first.start({ [photo] }, needsConsent: false)
        try await until("read") { page(first)?.save.enabled == true }
        XCTAssertEqual(page(first)?.save.label, "Save 1 value")
        first.send(.save)
        try await until("saved") { page(first)?.done != nil }
        first.send(.close)
        first.end()
        XCTAssertEqual(dropbox.documents.count, 0, "no original put")
        XCTAssertFalse(store.recordJSON.contains("labArchive"), "no hidden archive row")

        let again = session(store)
        defer { again.end() }
        _ = await again.start({ [UploadRunner.Picked(name: photo.name, data: photo.data, keepsOriginal: false)] }, needsConsent: false)
        try await until("read again") { page(again)?.save.why == "Nothing new to save" }
        XCTAssertFalse(page(again)?.save.label.contains("original") ?? true, page(again)?.save.label ?? "")
        XCTAssertEqual(page(again)?.save.enabled, false)
        await sync.background()
        XCTAssertEqual((dropbox.record["documents"] as? [Any])?.count ?? 0, 0, "no document row in the cloud's record")
    }

    func testAScanOverTheFileLimitIsRefusedInTheEnginesWords_US52_AC10() async throws {
        let store = try phone()
        // Noise keeps JPEGs large. The PDF can store a repeated picture just once.
        let noise = { () throws -> UIImage in
            var bytes = [UInt8](repeating: 0, count: 2000 * 2000 * 4)
            bytes.withUnsafeMutableBytes { arc4random_buf($0.baseAddress, $0.count) }
            let provider = try XCTUnwrap(CGDataProvider(data: Data(bytes) as CFData))
            let image = try XCTUnwrap(CGImage(width: 2000, height: 2000, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: 8000,
                                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                                              provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent))
            return UIImage(cgImage: image)
        }
        let scan = try await LabFileReader.picked(scan: try (0..<12).map { _ in try noise() })
        XCTAssertGreaterThan(scan.data.count, LabFileReader.maxFileBytes, "the synthetic scan is over the limit")
        let upload = session(store)
        defer { upload.end() }
        _ = await upload.start({ [scan] }, needsConsent: false)
        try await until("refused") { page(upload)?.files.rows.first?.status == "Too large to read" }
        XCTAssertEqual(page(upload)?.files.rows.map(\.name), ["Scanned report.pdf"])
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(server.count, 0, "nothing sent")
        let held = await upload.runner.heldBytes
        XCTAssertEqual(held, 0)
    }

    func testAnEighteenFileZipIsOnePageWithOneSaveAndKnownFilesNeverShown() async throws {
        let store = try phone()
        let pictures = Kit.pictures(18)
        let first = session(store)
        _ = await first.runner.pick(Array(pictures.prefix(7)), needsConsent: false)
        try await until("seven read") { page(first)?.save.enabled == true }
        first.send(.save)
        try await until("seven saved") { page(first)?.done != nil }
        first.send(.close)
        let sentBefore = server.count

        let upload = session(store)
        let zip = ZipLazyReadTests.zip(pictures.map { .init($0.name, $0.data, deflate: true) })
        _ = await upload.runner.pick([.init(id: "z", name: "records.zip", data: zip)], needsConsent: false)
        try await until("all settled") { page(upload)?.save.enabled == true }
        let page = try XCTUnwrap(page(upload))
        XCTAssertEqual(server.count - sentBefore, 11, "the 7 known files were never sent")
        XCTAssertTrue(page.summary.hasPrefix("18 files: 7 already in your record"), page.summary)
        XCTAssertEqual(page.documents?.rows.count, 11)
        XCTAssertEqual(page.files.rows.filter { $0.status == "Already in your record" }.count, 7)
        XCTAssertEqual(page.save.label, "Save 11 documents")
        upload.send(.save)
        try await until("done") { self.page(upload)?.done != nil }
        XCTAssertEqual(self.page(upload)?.done?.line, "Saved 11 documents.")
    }

    func testAnEngineWithoutTheDoorsLeavesTodaysFlow() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let without = "HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.uploadStartJson; delete o.uploadStepJson; delete o.uploadSavePlanJson; return o; })(HealthEngine);"
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + without, sourceURL: nil, session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let upload = session(store)
        let ran = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        XCTAssertFalse(ran)
        XCTAssertEqual(upload.model.state, .unavailable)
        XCTAssertEqual(server.count, 0)
        let letter = await upload.letter("f0")
        XCTAssertNil(letter)
    }

    func testALetterOpensToTheTextSaveWrites() async throws {
        let store = try phone()
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        try await until("read") { page(upload)?.documents != nil }
        let letter = await upload.letter("f0")
        XCTAssertEqual(letter, "## Plan\n\nWalk daily.")
    }

    func testARecordChangeWhileIdleRedrawsThePage() async throws {
        let store = try phone()
        let report = UploadPageTests.lab(values: UploadPageTests.ldl)
        StubHTTP.handler = { _ in Kit.read("{\"accepted\":true}\n{\"status\":200,\"body\":{\"success\":true,\"data\":\(report)}}\n") }
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        try await until("read") { page(upload)?.save.enabled == true }
        XCTAssertTrue(UploadPageTests.unsure(try XCTUnwrap(page(upload))).isEmpty, "no conflict yet")

        _ = await store.apply(.add(metric: "ldl", value: 2.0, day: "2026-10-01"))
        try await until("the conflict drawn") { page(upload).map(UploadPageTests.unsure)?.first?.replace != nil }
        let row = try XCTUnwrap(page(upload).map(UploadPageTests.unsure)?.first)
        XCTAssertEqual(row.held, "2.0 mmol/L", "the held value as its grid cell reads (US-13 AC3a)")
        XCTAssertNotNil(row.replaces)

        guard case .drawn(let before) = upload.model.state else { return XCTFail("no view") }
        _ = await store.apply(.add(metric: "hdl", value: 1.4, day: "2026-09-01"))
        try await Task.sleep(for: .milliseconds(300))
        guard case .drawn(let after) = upload.model.state else { return XCTFail("no view") }
        XCTAssertEqual(after, before, "a change the upload does not touch leaves the page as it was")
    }

    func testSaveWaitsForTheViewOfAChoiceJustMade() async throws {
        let store = try phone()
        _ = await store.apply(.add(metric: "ldl", value: 2.0, day: "2026-10-01"))
        let hdl = #"{"metric":"hdl","valueSI":1.2,"displayValue":1.2,"displayUnit":"mmol/L","displaySystem":"si","confidence":"high"}"#
        let report = UploadPageTests.lab(values: "\(UploadPageTests.ldl),\(hdl)")
        StubHTTP.handler = { _ in Kit.read("{\"accepted\":true}\n{\"status\":200,\"body\":{\"success\":true,\"data\":\(report)}}\n") }
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        try await until("read") { page(upload).map(UploadPageTests.unsure)?.first?.replaces != nil }
        let ldl = try XCTUnwrap(page(upload).map(UploadPageTests.unsure)?.first)
        upload.send(.replace(fileId: ldl.fileId, ref: ldl.ref, correctsId: ldl.replaces))
        XCTAssertTrue(upload.choicePending, "the choice's view is not drawn yet")
        upload.send(.save)
        XCTAssertTrue(upload.saveClaimed, "Close waits from the tap")
        try await until("done") { page(upload)?.done != nil }
        XCTAssertEqual(page(upload)?.done?.line, "Saved 2 values.")
    }

    func testOneSaveTapWithATitleStillTypedSavesIt_US13_AC23() async throws {
        let store = try phone()
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        try await until("read") { page(upload)?.save.enabled == true }
        let id = try XCTUnwrap(page(upload)?.documents?.rows.first?.fileId)
        // The Save button must commit unsubmitted titles before sending Save.
        upload.send(.title(fileId: id, title: "Heart clinic"))
        upload.send(.save)
        try await until("done") { page(upload)?.done != nil }
        XCTAssertTrue(store.recordJSON.contains("Heart clinic"))
        XCTAssertFalse(store.recordJSON.contains("Letter 1"))
    }

    func testSaveAfterTwoQueuedChoicesWritesTheLastChoicesView_US13_AC23() async throws {
        let store = try phone()
        let report = UploadPageTests.lab(reportDate: nil, values: UploadPageTests.ldl)
        StubHTTP.handler = { _ in Kit.read("{\"accepted\":true}\n{\"status\":200,\"body\":{\"success\":true,\"data\":\(report)}}\n") }
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        func undated() -> (fileId: String, chosen: String?)? {
            page(upload)?.sections.lazy.compactMap { if case .undated(let fileId, _, _, _, _, let chosen) = $0 { (fileId, chosen) } else { nil } }.first
        }
        try await until("the day asked") { undated() != nil }
        let file = try XCTUnwrap(undated()?.fileId)
        upload.send(.testDay(fileId: file, day: "2026-09-01"))
        try await until("the first day drawn") { undated()?.chosen == "2026-09-01" && page(upload)?.save.enabled == true }
        let hold = DispatchSemaphore(value: 0)
        store.engine.enqueue { _ in hold.wait() }
        upload.send(.testDay(fileId: file, day: "2026-09-02"))
        upload.send(.testDay(fileId: file, day: "2026-09-03"))
        upload.send(.save)
        XCTAssertTrue(upload.saveClaimed, "Close waits from the tap")
        hold.signal()
        try await until("done") { page(upload)?.done != nil }
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(store.recordJSON.utf8)) as? [String: Any])
        let ldl = ((record["labValues"] as? [[String: Any]]) ?? []).filter { $0["metricName"] as? String == "ldl" }
        XCTAssertEqual(ldl.map { String(($0["recordedAt"] as? String ?? "").prefix(10)) }, ["2026-09-03"])
    }

    private func twoFiles(second: StubHTTP.Answer) {
        let reads = OSAllocatedUnfairLock(initialState: 0)
        StubHTTP.handler = { request in
            guard request.url.path == LabReadSender.path else { return .init(body: Data(#"{"challenge":"c"}"#.utf8)) }
            switch reads.withLock({ $0 += 1; return $0 }) {
            case 1: return Kit.read("{\"accepted\":true}\n{\"status\":200,\"body\":{\"success\":true,\"data\":\(UploadPageTests.letter("Letter 1"))}}\n")
            case 2: return second
            default: return .init(hang: true)
            }
        }
    }

    func testSaveAfterTryAgainWaitsForTheRetrysView_US13_AC23() async throws {
        let store = try phone()
        twoFiles(second: .init(status: 503, headers: Kit.json, body: Data(#"{"error":"Busy","reason":"unavailable"}"#.utf8)))
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(2), needsConsent: false)
        try await until("one read, one failed") {
            page(upload)?.save.enabled == true && page(upload)?.sections.contains { if case .failed(_, _, let retry) = $0 { retry != nil } else { false } } == true
        }
        let before = store.recordJSON
        let hold = DispatchSemaphore(value: 0)
        store.engine.enqueue { _ in hold.wait() }
        upload.send(.retryAll)
        upload.send(.save)
        XCTAssertTrue(upload.saveClaimed, "Close waits from the tap")
        hold.signal()
        try await until("the claim let go") { !upload.saveClaimed && page(upload)?.save.enabled == false }
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(page(upload)?.save.why, "Wait for 1 file to finish")
        XCTAssertNil(page(upload)?.done)
        XCTAssertEqual(store.recordJSON, before, "nothing written")
        upload.end()
    }

    func testSaveAfterStopSavesTheStoppedPage_US13_AC23() async throws {
        let store = try phone()
        twoFiles(second: .init(hang: true))
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(2), needsConsent: false)
        try await until("one read, one in flight") { page(upload)?.stop != nil && page(upload)?.documents?.rows.count == 1 }
        let hold = DispatchSemaphore(value: 0)
        store.engine.enqueue { _ in hold.wait() }
        upload.send(.stop)
        upload.send(.save)
        XCTAssertTrue(upload.saveClaimed, "Close waits from the tap")
        hold.signal()
        try await until("done") { page(upload)?.done != nil }
        XCTAssertEqual(page(upload)?.done?.line, "Saved 1 document.")
        XCTAssertTrue(store.recordJSON.contains("Letter 1"))
    }

    func testSaveEndsWithoutWritingWhenTheAwaitedViewTurnsSaveOff_US13_AC23() async throws {
        let store = try phone()
        let report = UploadPageTests.lab(values: UploadPageTests.ldl)
        StubHTTP.handler = { _ in Kit.read("{\"accepted\":true}\n{\"status\":200,\"body\":{\"success\":true,\"data\":\(report)}}\n") }
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        try await until("read") { page(upload)?.save.label == "Save 1 value" && page(upload)?.save.enabled == true }
        let row = try XCTUnwrap(page(upload)?.sure?.rows.first)
        let before = store.recordJSON
        upload.send(.tick(fileId: row.fileId, ref: row.ref, on: false))
        upload.send(.save)
        XCTAssertTrue(upload.saveClaimed, "Close waits from the tap")
        try await until("the claim let go") { !upload.saveClaimed && page(upload)?.save.enabled == false }
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(page(upload)?.save.why, "Nothing new to save")
        XCTAssertNil(page(upload)?.done)
        XCTAssertNotEqual(page(upload)?.closeEnabled, false, "Close works")
        XCTAssertFalse(upload.saveClaimed)
        XCTAssertEqual(store.recordJSON, before, "nothing written")
    }

    // Never overwrite a value synced after the review page was drawn.
    func testSaveWritesWhatThePageShowedWhenTheRecordMovesBeforeTheTap() async throws {
        let store = try phone()
        let report = UploadPageTests.lab(values: UploadPageTests.ldl)
        StubHTTP.handler = { _ in Kit.read("{\"accepted\":true}\n{\"status\":200,\"body\":{\"success\":true,\"data\":\(report)}}\n") }
        let upload = session(store)
        _ = await upload.runner.pick(Kit.pictures(1), needsConsent: false)
        try await until("read") { page(upload)?.save.label == "Save 1 value" }
        _ = await store.apply(.add(metric: "ldl", value: 2.0, day: "2026-10-01"))
        upload.send(.save)
        try await until("done") { page(upload)?.done != nil }
        XCTAssertEqual(page(upload)?.done?.line, "Saved 0 values.")
        XCTAssertEqual(page(upload)?.done?.skipped, ["1 blood test value was not added. Check your blood test table: a value was already recorded for that date, or changed during review."])
    }
}
