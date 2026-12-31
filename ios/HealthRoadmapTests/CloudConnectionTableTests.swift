import CryptoKit
import XCTest
@testable import HealthRoadmap

/// The whole state-by-event grid health-core's cloud-connection.ts generates, through the phone's own transition.
final class CloudConnectionTableTests: XCTestCase {
    private typealias C = CloudConnection
    private typealias Row = [String: Any]
    private let portedCases = 1008
    /// Check the port against each changed case before updating this pin.
    static let tableSHA256 = "6135ef340d3a4000f5fb40295239e5e409685b397377a6c54fd69104ef9eb361"

    private enum Unknown: Error { case name(String), fields(String) }

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "cloud-connection-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the port against each changed case, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    /// One object of the table. A field no reader asked for fails, so a field the port lacks cannot pass unseen.
    private final class Fields {
        private let row: Row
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

        func date(_ name: String) throws -> Date { Date(timeIntervalSince1970: Double(try get(name, as: Int.self)) / 1_000) }

        func done<T>(_ made: T) throws -> T {
            guard unread.isEmpty else { throw Unknown.fields("\(unread.sorted()) in \(row)") }
            return made
        }
    }

    private func provider(_ value: Any) throws -> CloudProvider {
        guard let provider = (value as? String).flatMap(CloudProvider.init(rawValue:)) else { throw Unknown.name("provider \(value)") }
        return provider
    }

    private func json(_ value: Any, holds names: Set<String>) throws -> Data {
        let row = try XCTUnwrap(value as? Row, "an object")
        guard names.isSuperset(of: row.keys) else { throw Unknown.fields("\(row)") }
        return try JSONSerialization.data(withJSONObject: row)
    }

    private func problem(_ value: Any) throws -> SyncProblem {
        let data = try json(value, holds: ["kind", "eraseEpoch", "phase", "eraseHeldWords"])
        let kind = (value as? Row)?["kind"] as? String ?? "nil"
        guard let known = SyncProblem.Kind(rawValue: kind) else { throw Unknown.name("problem \(kind)") }
        // The engine never sends busy, so the event reader does not know it.
        return known == .busy ? SyncProblem(kind: .busy) : SyncProblem(json: String(decoding: data, as: UTF8.self))
    }

    private func view(_ value: Any) throws -> HealthEngine.CloudView {
        try JSONDecoder().decode(HealthEngine.CloudView.self, from: json(value, holds: ["record", "erase", "session", "order", "eraseEpoch"]))
    }

    private func bySession<T>(_ value: Any, _ read: (Any) throws -> T) throws -> [Int: T] {
        let row = try XCTUnwrap(value as? Row, "values by session")
        return try Dictionary(uniqueKeysWithValues: row.map { (try XCTUnwrap(Int($0.key), "a session"), try read($0.value)) })
    }

    private func held(_ value: Any) throws -> C.Held {
        let row = try Fields(value)
        return try row.done(C.Held(news: bySession(row.get("news"), view), failures: bySession(row.get("failures"), problem)))
    }

    private func save(_ value: Any) throws -> C.Save {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "clean": return try row.done(.clean(row.date("at")))
        case "saving": return try row.done(.saving)
        case "failed": return try row.done(.failed(problem(row.get("problem"))))
        case let kind: throw Unknown.name("save \(kind)")
        }
    }

    private func state(_ value: Any?) throws -> C {
        let row = try Fields(value)
        let kind = try row.get("kind", as: String.self), attempt = try row.get("attempt", as: Int.self)
        if kind == "phone" { return try row.done(.phone(attempt: attempt, copiedFrom: row.orNull("copiedFrom", provider))) }
        let cloud = try provider(row.get("provider"))
        if kind == "closing" { return try row.done(.closing(.init(provider: cloud, attempt: attempt))) }
        let connectedAt = try row.get("connectedAt", as: Int.self)
        switch kind {
        case "closed":
            return try row.done(.closed(.init(provider: cloud, attempt: attempt, connectedAt: connectedAt, problem: row.orNull("problem", problem))))
        case "opening":
            return try row.done(.opening(.init(provider: cloud, attempt: attempt, connectedAt: connectedAt, firstConnect: row.get("firstConnect"),
                                               tries: row.get("tries"), editsSince: row.get("editsSince"), held: held(row.get("held")))))
        case "open":
            return try row.done(.open(.init(provider: cloud, attempt: attempt, connectedAt: connectedAt, session: row.get("session"), save: save(row.get("save")))))
        default: throw Unknown.name("state \(kind)")
        }
    }

    private func outcome(_ value: Any) throws -> C.Outcome {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "done": return try row.done(.done)
        case "waiting": return try row.done(.waiting)
        case "failed": return try row.done(.failed(problem(row.get("problem"))))
        case let kind: throw Unknown.name("outcome \(kind)")
        }
    }

    private func news(_ value: Any) throws -> HealthEngine.CloudNews {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "saving": return try row.done(.saving)
        case "saved": return try row.done(.saved)
        case "synced": return try row.done(.synced)
        case "syncedRead": return try row.done(.syncedRead)
        case "failed": return try row.done(.failed(problem(row.get("problem"))))
        case "changed": return try row.done(.changed(view(row.get("view"))))
        case "other": return try row.done(.other)
        case let kind: throw Unknown.name("news \(kind)")
        }
    }

    private func close(_ value: Any) throws -> CloudCloseAnswer {
        let answer = CloudCloseAnswer(rawValue: try XCTUnwrap(value as? String, "a close answer"))
        guard CloudCloseAnswer.allCases.contains(answer) else { throw Unknown.name("close \(value)") }
        return answer
    }

    private func event(_ value: Any?) throws -> C.Event {
        let row = try Fields(value)
        let attempt = { try row.get("attempt", as: Int.self) }, session = { try row.get("session", as: Int.self) }
        switch try row.get("type", as: String.self) {
        case "launched": return try row.done(.launched(row.orNull("provider", provider)))
        case "signInStarted": return try row.done(.signInStarted(provider(row.get("provider"))))
        case "signInReturned":
            return try row.done(.signInReturned(key: row.get("key"), provider: provider(row.get("provider")), otherAccount: row.get("otherAccount")))
        case "keepFailed": return try row.done(.keepFailed(attempt: attempt(), problem(row.get("problem")), onFile: row.get("onFile")))
        case "openStarted": return try row.done(.openStarted)
        case "edited": return try row.done(.edited)
        case "opened": return try row.done(.opened(attempt: attempt(), session: session(), at: row.date("at")))
        case "openFailed": return try row.done(.openFailed(attempt: attempt(), problem(row.get("problem"))))
        case "news": return try row.done(.news(session: session(), news(row.get("news")), at: row.date("at")))
        case "syncStarted": return try row.done(.syncStarted)
        case "syncEnded": return try row.done(.syncEnded(session: session(), outcome(row.get("outcome")), at: row.date("at")))
        case "eraseEnded": return try row.done(.eraseEnded(session: session(), outcome(row.get("outcome")), at: row.date("at")))
        case "disconnectStarted": return try row.done(.disconnectStarted)
        case "disconnectEnded": return try row.done(.disconnectEnded(attempt: attempt(), close: row.orNull("close", close)))
        case "closeFailed": return try row.done(.closeFailed(attempt: attempt()))
        case let type: throw Unknown.name("event \(type)")
        }
    }

    private func effect(_ value: Any) throws -> C.Effect {
        let row = try Fields(value)
        switch try row.get("type", as: String.self) {
        case "refuse": return try row.done(.refuse(row.get("message")))
        case "cancel": return try row.done(.cancel)
        case "keep": return try row.done(.keep)
        case "unkeep": return try row.done(.unkeep)
        case "showPhone": return try row.done(.showPhone)
        case "showCloud": return try row.done(.showCloud(view(row.get("view"))))
        case "remember": return try row.done(.remember(provider(row.get("provider"))))
        case "open": return try row.done(.open(attempt: row.get("attempt")))
        case "closeSession": return try row.done(.closeSession(attempt: row.get("attempt")))
        case let type: throw Unknown.name("effect \(type)")
        }
    }

    private func status(_ value: Any?) throws -> CloudSync.Status {
        let row = try Fields(value)
        switch try row.get("kind", as: String.self) {
        case "onPhone": return try row.done(.onPhone)
        case "connecting": return try row.done(.connecting)
        case "synced": return try row.done(.synced(row.date("at")))
        case "saving": return try row.done(.saving)
        case "problem": return try row.done(.problem(problem(row.get("problem"))))
        case "disconnecting": return try row.done(.disconnecting)
        case let kind: throw Unknown.name("status \(kind)")
        }
    }

    func testEveryCaseOfTheSharedTable_US25_AC11m_US52_AC18() throws {
        let table = try table()
        let cases = try XCTUnwrap(table["cases"] as? [Row])
        let states = try XCTUnwrap(table["states"] as? Row).mapValues(state)
        let events = try XCTUnwrap(table["events"] as? Row).mapValues(event)
        XCTAssertEqual(cases.count, states.count * events.count, "the table is the whole state-by-event grid")
        XCTAssertEqual(cases.count, portedCases, "the table changed: check the port against it, then update portedCases")
        XCTAssertEqual(Set(cases.map { "\($0["state"] ?? "")+\($0["event"] ?? "")" }).count, cases.count, "every pair once")
        for value in cases {
            let row = try Fields(value)
            let from = try row.get("state", as: String.self), on = try row.get("event", as: String.self), name = "\(from) + \(on)"
            let step = C.transition(try XCTUnwrap(states[from], name), try XCTUnwrap(events[on], name))
            XCTAssertEqual(step.next, try state(row.get("next")), name)
            XCTAssertEqual(step.effects, try row.get("effects", as: [Any].self).map(effect), name)
            XCTAssertEqual(C.status(step.next, pending: false), try status(row.get("status")), name)
            XCTAssertEqual(C.status(step.next, pending: true), try status(row.get("statusPending")), name)
            XCTAssertEqual(step.next.signInKey, try row.get("signInKey", as: Int.self), name)
            try row.done(())
        }
    }
}
