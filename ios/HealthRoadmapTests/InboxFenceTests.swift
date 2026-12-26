import XCTest
@testable import HealthRoadmap

/// US-82 AC13: whatever engine asks, Dropbox is listed in the Inbox folder only.
@MainActor
final class InboxFenceTests: XCTestCase {
    private var engine: HealthEngine!
    private let port = TokenPort()
    private let log = RequestLog()
    private var folder: URL!
    private var files: SyncFiles { SyncFiles(folder: folder) }

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Inbox Fence \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try files.write("account-a", to: files.account)
        engine = try HealthEngine(session: StubHTTP.session())
        let files = files
        engine.blocking { [port] in $0.attach(port, phone: PhoneFiles(record: nil, pending: nil, sync: files)) }
        answer(#"{"entries":[],"has_more":true,"cursor":"page-2"}"#)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    private func answer(status: Int = 200, _ body: String) {
        let log = log
        StubHTTP.handler = { request in
            log.requests.append(request)
            return .init(status: status, body: Data(body.utf8))
        }
    }

    private func post(_ path: String, _ body: String?, headers: String = "'Content-Type': 'application/json'", token: String = "dropbox") async throws -> String {
        let sent = body.map { ", body: \(EngineNatives.json(["b": $0])).b" } ?? ""
        return try await engine.settleScript("""
            fetch('https://api.dropboxapi.com/2/files/\(path)', { method: 'POST', headers: { Authorization: 'Bearer native-token:\(token)', \(headers) }\(sent) })
              .then((r) => String(r.status), () => 'refused')
            """)
    }

    private func sent(_ at: Int) -> String { String(decoding: log.requests[at].body, as: UTF8.self) }

    func testTheInboxIsMadeAndListedWithABodySwiftBuilt_US82_AC13() async throws {
        let made = try await post("create_folder_v2", #"{ "path" : "/Inbox" }"#)
        let listed = try await post("list_folder", #"{"recursive":true,"path":"\/Inbox"}"#, headers: "'Content-Type': 'text/plain', 'Dropbox-API-Arg': '{\"path\":\"\"}', 'Content-Length': '2'")
        let next = try await post("list_folder/continue", #"{ "cursor": "page-2" }"#)
        XCTAssertEqual([made, listed, next], ["200", "200", "200"])
        XCTAssertEqual((0..<3).map(sent), [#"{"path":"/Inbox"}"#, #"{"path":"/Inbox","recursive":true}"#, #"{"cursor":"page-2"}"#])
        for request in log.requests {
            XCTAssertEqual(request.headers["content-type"], "application/json")
            XCTAssertEqual(request.headers["authorization"], "Bearer real-token")
            XCTAssertNil(request.headers["dropbox-api-arg"])
            XCTAssertNotEqual(request.headers["content-length"], "2")
        }
    }

    func testAnOlderEngineMayStillListTheInboxAlone_US82_AC2() async throws {
        let listed = try await post("list_folder", #"{"path":"/Inbox","recursive":false}"#)
        XCTAssertEqual(listed, "200")
        XCTAssertEqual(sent(0), #"{"path":"/Inbox","recursive":false}"#)
    }

    func testEveryOtherBodyIsRefused_US82_AC13() async throws {
        let refused: [(String, String?)] = [
            ("list_folder", nil), ("list_folder", ""), ("list_folder", "[]"), ("list_folder", "{}"),
            ("list_folder", #"{"path":"","recursive":true}"#), ("list_folder", #"{"path":"/Inbox/..","recursive":true}"#),
            ("list_folder", #"{"path":"/inbox","recursive":true}"#), ("list_folder", #"{"path":["/Inbox"],"recursive":true}"#),
            ("list_folder", #"{"path":"/Inbox","recursive":1}"#), ("list_folder", #"{"path":"/Inbox/Pine","recursive":true}"#),
            ("list_folder", #"{"path":"/Inbox"}"#),
            ("list_folder", #"{"path":"/Inbox","recursive":true,"include_deleted":true}"#),
            ("create_folder_v2", #"{"path":"/Other"}"#), ("create_folder_v2", #"{"path":"/Inbox","autorename":true}"#),
            ("list_folder/continue", #"{"cursor":"made-up"}"#), ("list_folder/continue", #"{"cursor":1}"#), ("list_folder/continue", "{}"),
        ]
        for (path, body) in refused {
            let answer = try await post(path, body)
            XCTAssertEqual(answer, "refused", "\(path) \(body ?? "no body")")
        }
        let otherToken = try await post("list_folder", #"{"path":"/Inbox","recursive":true}"#, token: "google-drive")
        XCTAssertEqual(otherToken, "refused")
        let otherCall = try await post("get_metadata", #"{"path":"/Inbox"}"#)
        XCTAssertEqual(otherCall, "refused")
        XCTAssertTrue(log.requests.isEmpty)
    }

    private func list() async throws {
        let listed = try await post("list_folder", #"{"path":"/Inbox","recursive":true}"#)
        XCTAssertEqual(listed, "200")
    }

    private func assertTheCursorIsRefused(extraKey: Bool = false, _ why: String, line: UInt = #line) async throws {
        let before = log.requests.count
        let next = try await post("list_folder/continue", extraKey ? #"{"cursor":"page-2","path":""}"# : #"{"cursor":"page-2"}"#)
        XCTAssertEqual(next, "refused", why, line: line)
        XCTAssertEqual(log.requests.count, before, line: line)
    }

    func testACursorBelongsToItsAccountAndCloudSession_US82_AC13() async throws {
        try await list()
        try await assertTheCursorIsRefused(extraKey: true, "with another key")
        try files.write("account-b", to: files.account)
        try await assertTheCursorIsRefused("another account")
        try files.write("account-a", to: files.account)
        let again = try await post("list_folder/continue", #"{"cursor":"page-2"}"#)
        XCTAssertEqual(again, "200")
        _ = try? await engine.cloudClose(copyDown: false)
        try await assertTheCursorIsRefused("a new cloud session")
        files.remove(files.account)
        let nobody = try await post("list_folder", #"{"path":"/Inbox","recursive":true}"#)
        XCTAssertEqual(nobody, "refused", "no account")
    }

    func testACursorFromAFailedOrLateListingIsNotKept_US82_AC13() async throws {
        answer(status: 500, #"{"cursor":"page-2"}"#)
        _ = try await post("list_folder", #"{"path":"/Inbox","recursive":true}"#)
        try await assertTheCursorIsRefused("a failed listing")

        let gate = StubHTTP.Gate()
        StubHTTP.handler = { _ in .init(body: Data(#"{"cursor":"page-2"}"#.utf8), gate: gate) }
        let late = Task { try await post("list_folder", #"{"path":"/Inbox","recursive":true}"#) }
        try await Task.sleep(for: .milliseconds(200))
        _ = try? await engine.cloudClose(copyDown: false)
        gate.open()
        _ = try await late.value
        try await assertTheCursorIsRefused("a listing that answered after its session closed")
    }

    func testAnInboxCallWaitingForItsTokenDiesWithItsSession_US82_AC13() async throws {
        let slow = SlowTokenPort()
        engine.blocking { [files] in $0.attach(slow, phone: PhoneFiles(record: nil, pending: nil, sync: files)) }
        let listed = Task { try await post("list_folder", #"{"path":"/Inbox","recursive":true}"#) }
        await slow.asked()
        _ = try? await engine.cloudClose(copyDown: false)
        slow.release()
        let answer = try await listed.value
        XCTAssertEqual(answer, "refused")
        XCTAssertTrue(log.requests.isEmpty)
    }
}

@MainActor
private final class SlowTokenPort: CloudPort {
    private let asks = AsyncStream.makeStream(of: Void.self), answers = AsyncStream.makeStream(of: Void.self)
    func asked() async { for await _ in asks.stream { break } }
    func release() { answers.continuation.yield() }
    func accessToken(provider: String, force: Bool) async -> TokenAnswer {
        asks.continuation.yield()
        for await _ in answers.stream { break }
        return .token("real-token")
    }
    func notify(_ news: HealthEngine.CloudNews, session: Int) {}
}
