import Foundation
import JavaScriptCore

/// Answers the engine's Inbox requests (ios/engine/inbox-device.ts) on the engine's queue. Never wait on the main thread,
/// and never log a request: it holds file names and read values.
final class InboxPort {
    struct Setup: Sendable {
        let file: InboxFile
        let files: SyncFiles
        let sender: LabReadSender
        let unitSystem: @MainActor @Sendable () -> String
        /// Each with the engine's stamp, since an answer to a command can arrive out of order with these.
        let show: @MainActor @Sendable (InboxAnswer, Int) -> Void
        let forget: @MainActor @Sendable (Int) -> Void
        let used: @MainActor @Sendable (Analytics.Event) -> Void
    }

    private struct Request: Decodable {
        let kind: String
        let text: String?
        let id: String?
        let name: String?
        let timeoutMs: Int?
        let flags: UploadFlags?
        let answer: InboxAnswer?
    }
    private struct NotAnswered: Error {}

    private let setup: Setup
    private weak var engine: HealthEngine?
    private unowned let natives: EngineNatives
    /// The originals of the review being prepared.
    private var held = LabFileReader.Held()
    private var reads: [String: (task: Task<Void, Never>, done: JSValue)] = [:]

    init(engine: isolated HealthEngine, setup: Setup) {
        self.engine = engine
        natives = engine.natives
        self.setup = setup
    }

    var block: AnyObject {
        let port: @convention(block) (String, JSValue, JSValue) -> String = { [self] request, bytes, done in
            (try? answer(JSONDecoder().decode(Request.self, from: Data(request.utf8)), EngineNatives.data(bytes), done)).map(EngineNatives.json)
                ?? EngineNatives.json(["error": "The Inbox step failed."])
        }
        return unsafeBitCast(port, to: AnyObject.self)
    }

    func takeHeld() -> LabFileReader.Held {
        defer { held = LabFileReader.Held() }
        return held
    }

    /// Only `EngineNatives.retire` calls it.
    func retire() {
        for read in reads.values { read.task.cancel() }
        (reads, held) = ([:], LabFileReader.Held())
    }

    private func answer(_ request: Request, _ bytes: Data?, _ done: JSValue) throws -> [String: Any] {
        switch (request.kind, request.id, request.name, bytes) {
        case ("account", _, _, _):
            let account = setup.files.linkedProvider == .dropbox ? setup.files.read(setup.files.account) : nil
            return ["account": account ?? NSNull()]
        case ("folders", _, _, _):
            return ["folders": true]
        case ("agreed", _, _, _):
            return ["agreed": AIConsent.labUpload.given]
        case ("load", _, _, _):
            return ["text": try setup.file.load() ?? NSNull()]
        case ("save", _, _, _):
            guard let text = request.text else { throw NotAnswered() }
            try setup.file.save(text)
        case ("remove", _, _, _):
            try setup.file.remove()
        case ("hash", _, _, let bytes?):
            return ["hash": ManifestCheck.sha256(bytes)]
        case ("read", let id?, let name?, let bytes?):
            guard let limit = request.timeoutMs, let flags = request.flags else { throw NotAnswered() }
            read(id, name, bytes, flags, within: .milliseconds(limit), done: done)
        case ("cancelRead", let id?, _, _):
            reads.removeValue(forKey: id)?.task.cancel()
        case ("original", let id?, let name?, let bytes?):
            held.hold(bytes, as: id, name: name)
        case ("forget", _, _, _):
            held = LabFileReader.Held()
            tell { setup, order in setup.forget(order) }
        case ("usage", _, let name?, _):
            guard let event = Analytics.Event.inbox(name) else { throw NotAnswered() }
            tell { setup, _ in setup.used(event) }
        case ("view", _, _, _):
            guard let answer = request.answer else { throw NotAnswered() }
            tell { setup, order in setup.show(answer, order) }
        default:
            throw NotAnswered()
        }
        return [:]
    }

    private func tell(_ news: @escaping @MainActor @Sendable (Setup, Int) -> Void) {
        let order = natives.stamp()
        DispatchQueue.main.async { [setup] in news(setup, order) }
    }

    private func read(_ id: String, _ name: String, _ bytes: Data, _ flags: UploadFlags, within limit: Duration, done: JSValue) {
        guard let engine, let ticket = engine.gate.admit(.serving) else { return }
        let port = EngineQueueOnly(self)
        let task = Task.detached { [setup] in
            await engine.gate.carry(ticket) {
                let background = await BackgroundTask(name: "Read an Inbox file")
                let answer = try? await Self.read(name, bytes, flags, within: limit, engine: engine, setup: setup)
                await background.end()
                guard let answer else { return }
                engine.enqueue { _ in
                    port.value.reads.removeValue(forKey: id)?.done.call(withArguments: [answer])
                }
            }
        }
        reads[id] = (task, done)
    }

    /// What happened, as it happened: the engine decides what it means. Throws only when cancelled.
    private static func read(_ name: String, _ bytes: Data, _ flags: UploadFlags, within limit: Duration, engine: HealthEngine, setup: Setup) async throws -> String {
        let rules = await engine.uploadRules(files: [.init(name: name, bytes: bytes.count)], members: [])
        guard let document = try? LabFileReader.document(from: bytes, name: name, rules: rules) else { return EngineNatives.json(["failure": "unreadable"]) }
        var sender = setup.sender
        (sender.openDeadline, sender.readDeadline) = (limit, limit)
        guard let body = try? LabReadSender.body(pages: document.pages, unitSystem: await setup.unitSystem(), flags: flags, inbox: true) else {
            return EngineNatives.json(["failure": "unreadable"])
        }
        switch try await sender.send(body) {
        case .ended(let line):
            return EngineNatives.json(["line": line ?? NSNull(), "pages": ["count": document.pages.count, "truncated": document.truncated]])
        case .refused(let status, let body, let contentType):
            return EngineNatives.json(["status": status, "body": body, "contentType": contentType ?? NSNull()])
        case .local(let local):
            return EngineNatives.json(["status": NSNull(), "body": NSNull(), "contentType": NSNull(), "local": local.wire])
        }
    }
}

extension HealthEngine {
    struct InboxHeard: Sendable {
        let answer: InboxAnswer
        let order: Int
        /// The originals of the review the answer opens.
        let held: LabFileReader.Held?
    }

    /// Queued ahead of the first cloud open. An engine without the Inbox takes no port.
    nonisolated func startInbox(_ setup: InboxPort.Setup) {
        enqueue { engine in
            let port = InboxPort(engine: engine, setup: setup)
            if (try? engine.doorInboxStart(port: port.block)) != nil { engine.natives.inbox = port }
        }
    }

    /// Nil from an engine without the Inbox.
    func inboxRun(_ request: String) async throws -> InboxHeard? {
        try await doorInboxRunJson(request: request) { [natives] value in
            let answer = try Self.readInboxRunJson(Self.text(value))
            return InboxHeard(answer: answer, order: natives.stamp(), held: answer.review == nil ? nil : natives.inbox?.takeHeld())
        }
    }
}
