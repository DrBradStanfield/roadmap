import Foundation
import Observation

/// The Dropbox Inbox (US-82 AC13), as the engine last described it. Every rule and word is the engine's.
@MainActor
@Observable
final class Inbox {
    enum Command: Equatable {
        case auto, open, enable, off
        /// The command a line carries.
        case line(String)

        var kind: String {
            switch self {
            case .auto: "auto"
            case .open: "open"
            case .enable: "enable"
            case .off: "off"
            case .line(let command): command
            }
        }
    }
    enum Ending: String { case closed, declined }

    @MainActor
    final class Review: Identifiable {
        let session: UploadSession
        /// The words on the button that declines the files.
        let decline: String

        init(session: UploadSession, decline: String) { (self.session, self.decline) = (session, decline) }

        fileprivate func tearDown() {
            session.send(.discard)
            session.end()
        }
    }

    /// Nil hides every Inbox screen: another cloud, none, or an engine without the Inbox.
    private(set) var view: InboxView?
    private(set) var busy = false
    /// The review to show, until it ends.
    private(set) var review: Review?

    @ObservationIgnored var analytics: Analytics?
    @ObservationIgnored private var shownAt = 0
    @ObservationIgnored private var forgottenAt = 0
    /// How the last review ended, until the engine has taken it.
    @ObservationIgnored private var ending: String?
    private let engine: HealthEngine
    private let store: RecordStore
    private var file: InboxFile { InboxFile(folder: store.file.deletingLastPathComponent()) }

    init(engine: HealthEngine, store: RecordStore, sender: LabReadSender = LabReadSender()) {
        self.engine = engine
        self.store = store
        let folder = store.file.deletingLastPathComponent()
        engine.startInbox(.init(file: InboxFile(folder: folder), files: SyncFiles(folder: folder), sender: sender,
                                unitSystem: { [weak store] in store?.myData?.unitSystem ?? "si" },
                                show: { [weak self] in self?.show($0, at: $1) },
                                forget: { [weak self] in self?.forget(at: $0) },
                                used: { [weak self] in self?.analytics?.event($0) }))
    }

    func run(_ command: Command) async {
        await settle()
        await ask(["kind": command.kind])
    }

    /// "Stop sharing" covers the Inbox too. The engine turns it off only while the cloud is open, so the list goes either way.
    func stopSharing() async {
        await run(.off)
        try? file.remove()
    }

    /// Takes how the review ended before its sheet tears it down. A second call for the same review does nothing.
    func finish(_ ended: Review, _ how: Ending) {
        guard review === ended else { return }
        review = nil
        Task {
            let state = await ended.session.runner.stateText ?? ""
            ended.tearDown()
            ending = EngineNatives.json(["kind": "reviewed", "state": state, "answer": how.rawValue])
            await settle()
            await settle()
        }
    }

    /// Sends an ending the engine has not taken. One that fails goes again before the next command.
    private func settle() async {
        guard let sent = ending, await ask(sent), ending == sent else { return }
        ending = nil
    }

    private func ask(_ request: [String: Any]) async { await ask(EngineNatives.json(request)) }

    @discardableResult
    private func ask(_ request: String) async -> Bool {
        guard let heard = try? await engine.inboxRun(request) else { return false }
        show(heard.answer, at: heard.order)
        if let review = heard.answer.review, let held = heard.held, heard.order > forgottenAt { await open(review, held) }
        return true
    }

    private func open(_ asked: InboxReview, _ held: LabFileReader.Held) async {
        let session = UploadSession(engine: engine, store: store, held: held)
        review = Review(session: session, decline: asked.decline)
        await session.runner.adopt(asked.state)
    }

    private func show(_ answer: InboxAnswer, at order: Int) {
        guard order > shownAt else { return }
        shownAt = order
        if view != answer.view { view = answer.view }
        if busy != answer.busy { busy = answer.busy }
    }

    private func forget(at order: Int) {
        forgottenAt = order
        ending = nil
        guard let gone = review else { return }
        review = nil
        gone.tearDown()
    }
}
