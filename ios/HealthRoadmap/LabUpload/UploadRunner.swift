import Foundation
import Observation

@MainActor @Observable
final class UploadModel {
    enum State: Equatable {
        /// The engine lacks shared upload support.
        case unavailable
        case starting
        /// The latest view as JSON text.
        case drawn(String)
        /// Nil when the engine call itself failed. No later view replaces a refusal until the next pick.
        case refused(UploadDoors.Refusal?)

        static func transition(_ state: State, _ next: State) -> State {
            switch (state, next) {
            case (.refused, .drawn): state
            default: next
            }
        }
    }
    private(set) var state: State = .starting
    /// Events stepped by the drawn view, even when its text is unchanged.
    private(set) var drawnThrough = 0

    func show(_ next: State, through: Int? = nil) {
        let new = State.transition(state, next)
        if new != state { state = new }
        if let through, through != drawnThrough { drawnThrough = through }
    }

    /// Nil if the run is refused or unavailable.
    func drawn(through number: Int) async -> String? {
        while true {
            switch state {
            case .drawn(let text) where drawnThrough >= number: return text
            case .refused, .unavailable: return nil
            default:
                await withCheckedContinuation { (moved: CheckedContinuation<Void, Never>) in
                    withObservationTracking { _ = (state, drawnThrough) } onChange: { moved.resume() }
                }
            }
        }
    }
}

/// `drawingAgain` means a newer state is waiting to be drawn.
enum ViewLoop: Equatable {
    case idle, drawing, drawingAgain
    enum Event { case asked, drawn }

    static func transition(_ loop: ViewLoop, _ event: Event) -> ViewLoop {
        switch (loop, event) {
        case (.idle, .asked): .drawing
        case (.drawing, .asked), (.drawingAgain, .asked): .drawingAgain
        case (.drawingAgain, .drawn): .drawing
        case (.drawing, .drawn), (.idle, .drawn): .idle
        }
    }
}

actor UploadRunner {
    struct Picked: Sendable {
        let id: String
        let name: String
        let data: Data
        /// `bytes` is the listed size for a file too large to read.
        let bytes: Int
        /// `keepsOriginal` must be false for photos and scans.
        /// Consent covers cloud originals only for reports picked from Files.
        let keepsOriginal: Bool
        /// `redrawn` marks the app's JPEG with no metadata.
        /// Redraw every other picture before sending.
        let redrawn: Bool
        /// A scan's pages are sent as they are. Nil for any other pick.
        let pages: LabFileReader.Document?

        init(id: String = UUID().uuidString, name: String, data: Data, bytes: Int? = nil, keepsOriginal: Bool = true, redrawn: Bool = false,
             pages: LabFileReader.Document? = nil) {
            (self.id, self.name, self.data, self.bytes) = (id, name, data, bytes ?? data.count)
            (self.keepsOriginal, self.redrawn, self.pages) = (keepsOriginal, redrawn, pages)
        }
    }

    struct Setup: Sendable {
        var deviceId: String
        /// The record as text, "" for none.
        var record: @Sendable () async -> String
        var ask: LabFileReader.AskRules = { _, _ in .none }
        var sender = LabReadSender()
        var send: (@Sendable (Data) async throws -> LabReadSender.Outcome)?
        var unitSystem = "si"
        /// A connection change must count at the next draw.
        var cloudConnected: @Sendable () async -> Bool = { false }
        /// Save the state that asked for it. Nil saves nothing.
        var save: (@Sendable (_ state: String, _ run: Int, _ attempt: Int) async -> String)?
        var frame: Duration = .milliseconds(16)
        /// True as each step starts, false as it ends.
        var watch: (@Sendable (Bool) -> Void)?
        var held = LabFileReader.Held()
    }

    nonisolated let model: UploadModel
    private let engine: HealthEngine
    private let setup: Setup
    private var held: LabFileReader.Held { setup.held }
    private var rules = LabFileReader.Rules.none
    /// Picks made before the start answers must share one start.
    private enum Upload { case idle, starting(Task<UploadDoors.Answer<String>??, Never>), started(String) }
    private var upload = Upload.idle
    private var state: String? { if case .started(let text) = upload { text } else { nil } }
    /// A newer pick, Close or Discard makes an older pick stale.
    private(set) var picks = 0
    private enum Queued { case event(String), hold([Picked]) }
    private var waiting: [Queued] = []
    private var stepping = false
    private var queued = 0
    private var stepped = 0
    /// Each send needs its own token. An id and attempt recur in a later run.
    private var sends: [String: (token: UUID, task: Task<Void, Never>)] = [:]
    private var work: [UUID: Task<Void, Never>] = [:]
    private var view = ViewLoop.idle

    init(engine: HealthEngine, model: UploadModel, setup: Setup) {
        self.engine = engine
        self.model = model
        self.setup = setup
    }

    deinit {
        for send in sends.values { send.task.cancel() }
        for task in work.values { task.cancel() }
    }

    func pick(_ files: [Picked], needsConsent: Bool) async -> Bool {
        picks += 1
        let mine = picks
        if case .idle = upload {
            let engine = engine
            upload = .starting(Task { try? await engine.perform { try $0.uploadStart(platform: "phone") } })
        }
        if case .starting(let start) = upload {
            let started = await start.value
            if case .starting = upload {
                switch started {
                case .answered(let initial)??: upload = .started(initial)
                case .refused(let refusal)??: upload = .idle; await model.show(.refused(refusal))
                default: upload = .idle; await model.show(.unavailable)
                }
            }
        }
        guard state != nil, mine == picks else { return false }
        // Ask for each ZIP member by path and as `<zip>/<path>`.
        // A name not asked keeps nothing.
        let members = files.flatMap { file in
            LabFileReader.pathExtension(file.name) == "zip" ? ((try? ZipReader.entries(of: file.data)) ?? []).map { (zip: file.name, entry: $0) } : []
        }
        let asked = await setup.ask(files.map { LabFileReader.UploadFile(name: $0.name, bytes: $0.bytes) }
                                        + members.map { LabFileReader.UploadFile(name: "\($0.zip)/\($0.entry.name)", bytes: $0.entry.size) },
                                    members.map(\.entry.name))
        guard mine == picks else { return false }
        await model.show(.starting)
        guard mine == picks else { return false }
        rules = asked
        // Discard must forget the old bytes before the new ones are held.
        queued += 2
        waiting += [.event(EngineNatives.json(["type": "discard"])), .hold(files),
                    .event(EngineNatives.json(["type": "picked", "needsConsent": needsConsent, "now": Self.now(), "files": files.map { file -> [String: Any] in
                        ["id": file.id, "name": file.name, "bytes": file.bytes, "kind": LabFileReader.pathExtension(file.name) == "zip" ? "zip" : "file"]
                            .merging(file.keepsOriginal ? [:] : ["original": false]) { $1 }
                    }]))]
        await drain()
        return true
    }

    /// Starts on a state the engine made, its files already in `held`.
    func adopt(_ made: String) {
        guard case .idle = upload else { return }
        upload = .started(made)
        askView()
    }

    func consented() async { await submit(EngineNatives.json(["type": "consented"])) }
    func stop() async { await submit(EngineNatives.json(["type": "stop"])) }
    func retry(_ id: String) async { await submit(EngineNatives.json(["type": "retry", "id": id])) }
    func close() async {
        picks += 1
        await submit(EngineNatives.json(["type": "close"]))
    }
    func discard() async {
        picks += 1
        await submit(EngineNatives.json(["type": "discard"]))
    }

    var stateText: String? { state }
    var heldBytes: Int { held.heldBytes }

    /// No two steps may start from one state.
    func submit(_ event: String) async {
        queue(event)
        await drain()
    }

    /// Call `drain()` to step the queued event.
    @discardableResult
    func queue(_ event: String) -> Int {
        queued += 1
        waiting.append(.event(event))
        return queued
    }

    func drain() async {
        guard !stepping else { return }
        stepping = true
        while !waiting.isEmpty {
            switch waiting.removeFirst() {
            case .hold(let files):
                for file in files { held.hold(file.data, as: file.id, name: file.name, redrawn: file.redrawn, made: file.pages) }
            case .event(let event):
                let answer = await step(event)
                stepped += 1 // Count the step before the next await so its view includes it.
                switch answer {
                case .answered: break
                case .refused(let refusal): await refuse(refusal)
                case nil: await refuse(nil)
                }
            }
        }
        stepping = false
    }

    private func step(_ event: String) async -> UploadDoors.Answer<Void>? {
        guard let current = state else { return .answered(()) }
        let (record, deviceId) = (await setup.record(), setup.deviceId)
        setup.watch?(true)
        let answer: UploadDoors.Answer<UploadStep>?? = try? await engine.perform {
            try $0.uploadStep(state: current, event: event, record: record, deviceId: deviceId)
        }
        setup.watch?(false)
        switch answer {
        case .answered(let step)??:
            upload = .started(step.state)
            step.effects.forEach(carryOut)
            askView()
            return .answered(())
        case .refused(let refusal)??: return .refused(refusal)
        default: return nil
        }
    }

    /// A refused or failed step loses its event, so the run cannot go on.
    /// A failed `stop` must leave nothing held.
    private func refuse(_ refusal: UploadDoors.Refusal?) async {
        await model.show(.refused(refusal))
        for send in sends.values { send.task.cancel() }
        for task in work.values { task.cancel() }
        sends = [:]
        work = [:]
        if case .answered = await step(EngineNatives.json(["type": "stop"])) { return }
        held.forgetAll()
    }


    private func carryOut(_ effect: UploadEffect) {
        let (held, rules) = (held, rules)
        switch effect {
        case .list(let run, let id):
            answer {
                guard let members = try? held.list(id, rules: rules) else { return ["type": "zipFailed", "run": run, "zip": id] }
                return ["type": "listed", "run": run, "zip": id, "members": members.map { member -> [String: Any] in
                    ["id": member.id, "name": member.entry.name, "bytes": member.entry.size]
                }]
            }
        case .hash(let run, let id):
            answer {
                guard let hash = try? held.hash(id) else { return ["type": "hashFailed", "run": run, "id": id] }
                return ["type": "hashed", "run": run, "id": id, "hash": hash]
            }
        case .convert(let run, let id):
            answer {
                guard let document = try? held.convert(id, rules: rules) else { return ["type": "convertFailed", "run": run, "id": id, "reason": "unreadable"] }
                return ["type": "converted", "run": run, "id": id, "pages": document.pages.count, "truncated": document.truncated]
            }
        case .send(let run, let id, _, let flags):
            let token = UUID()
            let unitSystem = setup.unitSystem
            let sender = setup.send ?? { [sender = setup.sender] body in try await sender.send(body) }
            sends[id]?.task.cancel()
            sends[id] = (token, Task.detached { [weak self] in
                let outcome: LabReadSender.Outcome
                do {
                    guard let pages = held.pages(id) else { throw LabFileReader.Failure.empty }
                    outcome = try await sender(LabReadSender.body(pages: pages, unitSystem: unitSystem, flags: flags))
                } catch is CancellationError {
                    return
                } catch {
                    outcome = .local(.dropped)
                }
                await self?.sent(id, token: token, event: Self.event(for: outcome, run: run, id: id))
            })
        case .abort(let ids):
            for id in ids { sends.removeValue(forKey: id)?.task.cancel() }
        case .forget(let ids):
            held.forget(ids)
        case .save(let run, let attempt):
            guard let save = setup.save, let saving = state else { break }
            Task.detached { [weak self] in
                let event = await save(saving, run, attempt)
                await self?.submit(event)
            }
        case .unknown:
            break
        }
    }

    private func answer(_ make: @escaping @Sendable () -> [String: Any]) {
        let ticket = UUID()
        work[ticket] = Task.detached { [weak self] in
            let event = EngineNatives.json(make())
            guard !Task.isCancelled else { return }
            await self?.finished(ticket, event: event)
        }
    }

    private func finished(_ ticket: UUID, event: String) async {
        guard work.removeValue(forKey: ticket) != nil else { return }
        await submit(event)
    }

    private func sent(_ id: String, token: UUID, event: String) async {
        guard sends[id]?.token == token else { return }
        sends[id] = nil
        await submit(event)
    }

    static func event(for outcome: LabReadSender.Outcome, run: Int, id: String) -> String {
        switch outcome {
        case .ended(let line):
            EngineNatives.json(["type": "streamEnded", "run": run, "id": id, "line": line ?? NSNull(), "now": now()])
        case .refused(let status, let body, let contentType):
            EngineNatives.json(["type": "sendFailed", "run": run, "id": id, "status": status, "body": body, "contentType": contentType ?? NSNull()])
        case .local(let local):
            EngineNatives.json(["type": "sendFailed", "run": run, "id": id, "status": NSNull(), "body": NSNull(), "contentType": NSNull(), "local": local.wire])
        }
    }


    func recordChanged() {
        if state != nil { askView() }
    }

    private func askView() {
        let was = view
        view = ViewLoop.transition(view, .asked)
        if was == .idle { Task { await drawViews() } }
    }

    private func drawViews() async {
        while view != .idle, let current = state {
            let through = stepped
            let (record, deviceId, cloud) = (await setup.record(), setup.deviceId, await setup.cloudConnected())
            let answer: UploadDoors.Answer<String>?? = try? await engine.perform {
                try $0.uploadView(state: current, record: record, now: .now, cloudConnected: cloud, deviceId: deviceId)
            }
            switch answer {
            case .answered(let drawn)??: await model.show(.drawn(drawn), through: through)
            case .refused(let refusal)??: await model.show(.refused(refusal))
            default: await model.show(.refused(nil))
            }
            try? await Task.sleep(for: setup.frame)
            view = ViewLoop.transition(view, .drawn)
        }
        view = .idle
    }

    private static func now() -> String { Date.now.formatted(HealthEngine.iso) }
}
