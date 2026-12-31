import XCTest
@testable import HealthRoadmap

/// The table health-core's cloud-leave.ts generates, through the phone's own ask and its own Disconnect.
@MainActor
final class CloudLeaveTableTests: XCTestCase, CloudFixtures {
    private typealias Ask = DisconnectAsk
    private typealias Row = [String: Any]
    /// Check the port against each changed row before updating these pins.
    static let tableSHA256 = "a0f9c43dd6d0c2e0b89b60b197a80e5ae41042dd32d44b982fc91b5ac8b498c0"
    private let ported = (cases: 385, presses: 99, leaves: 48)

    private enum Unknown: Error { case name(String), fields(String) }

    private func table() throws -> Fields {
        let data = try RuleTable.data(in: Bundle(for: Self.self), named: "cloud-leave-cases", sha256: Self.tableSHA256)
        return try Fields(JSONSerialization.jsonObject(with: data))
    }

    /// One object of the table. A field no reader asked for fails, so a field the port lacks cannot pass unseen.
    private final class Fields {
        let row: Row
        private var unread: Set<String>

        init(_ value: Any?) throws {
            row = try XCTUnwrap(value as? Row, "an object")
            unread = Set(row.keys)
        }

        func get<T>(_ name: String, as type: T.Type = T.self) throws -> T {
            unread.remove(name)
            guard let value = row[name] as? T else { throw Unknown.fields("\(name) in \(row)") }
            return value
        }

        func orNull<T>(_ name: String, _ read: (Any) throws -> T) throws -> T? {
            let value: Any = try get(name)
            return value is NSNull ? nil : try read(value)
        }

        func done<T>(_ made: T) throws -> T {
            guard unread.isEmpty else { throw Unknown.fields("\(unread.sorted()) in \(row)") }
            return made
        }
    }

    private func string(_ value: Any) throws -> String { try XCTUnwrap(value as? String, "text") }

    private func provider(_ value: Any) throws -> CloudProvider {
        guard let provider = CloudProvider(rawValue: try string(value)) else { throw Unknown.name("provider \(value)") }
        return provider
    }

    private func purpose(_ value: Any) throws -> Ask.Purpose {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "disconnect": return try row.done(.disconnect)
        case "switchTo": return try row.done(.switchTo(provider(row.get("provider"))))
        case let kind: throw Unknown.name("purpose \(kind)")
        }
    }

    private func state(_ value: Any) throws -> Ask {
        let row = try Fields(value), kind = try row.get("kind", as: String.self)
        if kind == "idle" { return try row.done(.idle) }
        let cloud = try provider(row.get("provider")), purpose = try purpose(row.get("purpose"))
        switch kind {
        case "checking": return try row.done(.checking(cloud, for: purpose))
        case "confirm": return try row.done(.confirm(cloud, for: purpose))
        case "notErased": return try row.done(.notErased(cloud, for: purpose))
        case "closing": return try row.done(.closing(cloud, for: purpose))
        default: throw Unknown.name("state \(kind)")
        }
    }

    private func held(_ value: Any) throws -> EraseHeldAnswer {
        let answer = EraseHeldAnswer(rawValue: try string(value))
        guard EraseHeldAnswer.allCases.contains(answer) else { throw Unknown.name("held \(value)") }
        return answer
    }

    private func outcome(_ value: Any) throws -> CloudSync.DisconnectOutcome {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "done": return try row.done(.done(copied: row.get("copied")))
        case "refused": return try row.done(.refused)
        case "failed": return try row.done(.failed)
        case "unreachable": return try row.done(.unreachable)
        case "eraseUnsent": return try row.done(.eraseUnsent)
        case "eraseRefused": return try row.done(.eraseRefused)
        case let kind: throw Unknown.name("outcome \(kind)")
        }
    }

    private func event(_ value: Any) throws -> Ask.Event {
        let row = try Fields(value)
        switch try row.get("type", as: String.self) {
        case "tapped": return try row.done(.tapped(provider(row.get("provider")), for: purpose(row.get("purpose"))))
        case "answered": return try row.done(.answered(row.orNull("held", held), connected: row.orNull("connected", provider)))
        case "confirmed": return try row.done(.confirmed)
        case "cancelled": return try row.done(.cancelled)
        case "ended":
            return try row.done(.ended(outcome(row.get("outcome")), from: provider(row.get("from")), for: purpose(row.get("purpose"))))
        case "providerChanged": return try row.done(.providerChanged(row.orNull("connected", provider)))
        case let type: throw Unknown.name("event \(type)")
        }
    }

    private func step(_ value: Any) throws -> Ask.Step {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "ask": return try row.done(.ask)
        case "run": return try row.done(.run(acknowledging: row.get("acknowledging")))
        case "nothing": return try row.done(.nothing)
        case let kind: throw Unknown.name("press \(kind)")
        }
    }

    func testEveryStateByEveryEventAndPress_US25_AC35_AC36() throws {
        let table = try table()
        _ = try table.get("reference", as: String.self)
        let states = try table.get("states", as: Row.self).mapValues(state)
        let cases = try table.get("cases", as: [Row].self), presses = try table.get("presses", as: [Row].self)
        let leaves = try table.get("leaves", as: [Row].self)
        try table.done(())
        XCTAssertEqual(cases.count, ported.cases)
        XCTAssertEqual(presses.count, ported.presses)
        XCTAssertEqual(leaves.count, ported.leaves)
        for value in cases {
            let row = try Fields(value), name = "\(value)"
            let next = Ask.transition(try XCTUnwrap(states[row.get("state")], name), try event(row.get("event")))
            XCTAssertEqual(next, try state(row.get("next")), name)
            XCTAssertEqual(next.working, try row.get("working"), name)
            XCTAssertEqual(next.question, try row.orNull("question", purpose), name)
            try row.done(())
        }
        for value in presses {
            let row = try Fields(value), name = "\(value)"
            let does = Ask.step(try XCTUnwrap(states[row.get("state")], name), connected: try row.orNull("connected", provider),
                                for: try purpose(row.get("purpose")))
            XCTAssertEqual(does, try step(row.get("press")), name)
            try row.done(())
        }
    }

    /// Each row runs a whole Disconnect over an engine scripted to answer the row's words.
    func testWhatALeaveEndsWith_US25_AC11n_AC16i_AC35_AC36() async throws {
        let tokens = TokenStore(service: "test.\(UUID().uuidString)")
        defer { tokens.delete(.dropbox) }
        let source = try String(contentsOf: XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js")), encoding: .utf8)
        let cloud = try record(days: ["2026-10-01"], device: "web")
        for value in try table().get("leaves", as: [Row].self) {
            let row = try Fields(value), name = "\(value)"
            let held = try row.orNull("held", string), close = try row.orNull("close", string)
            let forSwitch: Bool = try row.get("forSwitch"), acknowledging: Bool = try row.get("acknowledging")
            let ends = try outcome(row.get("outcome"))
            try row.done(())

            let folder = FileManager.default.temporaryDirectory.appending(path: "Cloud Leave \(UUID().uuidString)")
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: folder) }
            try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
            try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
            let dropbox = CloudSyncTests.FakeDropbox()
            dropbox.put(cloud)
            StubHTTP.handler = { dropbox.answer($0) }
            let sync = try open(source + "\n" + script(held: held, close: close), folder: folder, tokens: tokens)
            await sync.start()
            XCTAssertTrue(sync.recordOpen, name)

            let outcome = await sync.disconnectOutcome(forSwitch: forSwitch, acknowledging: acknowledging)
            XCTAssertEqual(outcome, ends, name)
            let left = if case .done = ends { true } else { false }
            XCTAssertEqual(sync.provider, left ? nil : .dropbox, name)
        }
    }

    private func open(_ source: String, folder: URL, tokens: TokenStore) throws -> CloudSync {
        let engine = try HealthEngine(source: source, sourceURL: nil, session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        return CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
    }

    /// An envelope with no value makes the app's call throw. The real session still closes.
    private func script(held: String?, close: String?) -> String {
        func answer(_ word: String?) -> String { word.map { "{ ok: true, value: '\($0)' }" } ?? "{ ok: true }" }
        return """
            HealthEngine = (function (e) {
                var o = Object.assign({}, e);
                o.cloudEraseHeld = function () { return Promise.resolve(\(answer(held))); };
                o.cloudClose = function (copyDown) {
                    var closed = e.cloudClose(false);
                    return copyDown ? closed.then(function () { return \(answer(close)); }) : closed;
                };
                return o;
            })(HealthEngine);
            """
    }
}
