import os
import XCTest
@testable import HealthRoadmap

/// A Dropbox with an Inbox folder in front of `FakeDropbox`, and a server that reads each report as one LDL (US-82 AC13).
@MainActor
final class InboxKit {
    final class Cloud: @unchecked Sendable {
        let dropbox = CloudSyncTests.FakeDropbox()
        var files: [(id: String, name: String, data: Data)] = []
        var bodies: [String] = []
        var listings = 0
        /// How the server answers; nil reads the report.
        var answers: ((Int) -> StubHTTP.Answer)?

        func answer(_ request: StubHTTP.Request) -> StubHTTP.Answer {
            let ok = { (object: [String: Any]) in StubHTTP.Answer(body: Data(EngineNatives.json(object).utf8)) }
            switch request.url.path {
            case "/2/files/create_folder_v2": return ok([:])
            case "/2/files/list_folder":
                if !dropbox.online { return .init(offline: true) }
                listings += 1
                return ok(["has_more": false, "cursor": "end", "entries": files.map { file in
                    [".tag": "file", "id": file.id, "name": file.name, "rev": "r-" + file.id, "size": file.data.count, "content_hash": ManifestCheck.sha256(file.data)]
                }])
            case LabReadSender.path:
                bodies.append(String(decoding: request.body, as: UTF8.self))
                if let answers { return answers(bodies.count) }
                let value = #"{"metric":"ldl","valueSI":3.\#(bodies.count),"displayValue":3.\#(bodies.count),"displayUnit":"mmol/L","displaySystem":"si","confidence":"high"}"#
                return UploadTestKit.read(#"{"status":200,"body":{"success":true,"data":{"classification":"lab_report","reportDate":"2026-10-1\#(bodies.count)","values":[\#(value)],"additionalValues":[],"unrecognized":[],"document":null}}}"# + "\n")
            case "/2/files/download":
                let path = request.headers["dropbox-api-arg"].flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }?["path"] as? String
                guard let file = files.first(where: { path == $0.id || path == "rev:r-" + $0.id }) else { return dropbox.answer(request) }
                return .init(headers: ["Dropbox-API-Result": #"{"id":"\#(file.id)","rev":"r-\#(file.id)"}"#, "Content-Type": "image/png"], body: file.data)
            default: return dropbox.answer(request)
            }
        }
    }

    let folder: URL
    let tokens = TokenStore(service: "test.\(UUID().uuidString)")
    let cloud = Cloud()
    /// The app keeps its parts alive, so the kit does too.
    private var launched: [(RecordStore, CloudSync, Inbox)] = []
    var list: URL { folder.appending(path: "inbox.json") }
    var hasList: Bool { FileManager.default.fileExists(atPath: list.path(percentEncoded: false)) }

    init(record: [String: Any]) throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Inbox \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        Self.forgetAnswers()
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        try Data("dbid:A".utf8).write(to: folder.appending(path: "sync-account"))
        cloud.dropbox.put(record)
        let cloud = cloud
        StubHTTP.handler = { cloud.answer($0) }
    }

    func add(_ ids: Int...) {
        for n in ids { cloud.files.append(("id:\(n)", "report \(n).png", UploadTestKit.pictures(1, from: n)[0].data)) }
    }

    /// One launch of the app on this folder.
    func launch(engine: HealthEngine? = nil) throws -> (store: RecordStore, sync: CloudSync, inbox: Inbox) {
        let engine = try engine ?? HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        let inbox = Inbox(engine: engine, store: store, sender: LabReadSender(attest: UploadTestKit.client()))
        launched.append((store, sync, inbox))
        return (store, sync, inbox)
    }

    /// Agreed with `count` reports there already, all read and waiting for a review.
    func waiting(_ count: Int) async throws -> (store: RecordStore, sync: CloudSync, inbox: Inbox) {
        for n in 1...count { add(n) }
        let app = try launch()
        await app.sync.start()
        await app.inbox.run(.auto)
        await app.inbox.run(.enable)
        return app
    }

    func review(_ inbox: Inbox) async throws -> Inbox.Review {
        await inbox.run(.line("show"))
        return try XCTUnwrap(inbox.review)
    }

    func page(_ review: Inbox.Review) -> UploadView? {
        if case .drawn(let text) = review.session.model.state { review.session.page(text) } else { nil }
    }

    /// The record's own setting, as the cloud holds it.
    var setting: Bool? { (cloud.dropbox.record["profile"] as? [String: Any])?["inbox"] as? Bool }

    private static func forgetAnswers() {
        AIConsent.labUpload.withdraw()
        Inbox.owesOff = false
    }

    func cleanUp() {
        Self.forgetAnswers()
        tokens.delete(.dropbox)
        try? FileManager.default.setAttributes([.immutable: false], ofItemAtPath: list.path(percentEncoded: false))
        try? FileManager.default.removeItem(at: folder)
    }

    func stick(_ on: Bool) throws {
        try FileManager.default.setAttributes([.immutable: on], ofItemAtPath: list.path(percentEncoded: false))
    }
}
