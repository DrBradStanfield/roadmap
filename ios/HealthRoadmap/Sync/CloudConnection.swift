import Foundation

enum CloudConnection: Equatable {
    case phone(attempt: Int, copiedFrom: CloudProvider? = nil)
    /// A cloud is connected but no session is open.
    case closed(Closed)
    case opening(Opening)
    case open(Open)
    /// Disconnect is copying the record down and removing the cloud's files.
    case closing(Closing)

    struct Closed: Equatable {
        var provider: CloudProvider
        var attempt: Int
        /// The attempt this connection began at. Drop sign-ins begun before it.
        var connectedAt: Int
        /// The first open has not landed, so the next one merges the phone's record into the cloud's first (US-25 AC85).
        var firstConnect = false
        var problem: SyncProblem?
    }

    struct Opening: Equatable {
        var provider: CloudProvider
        var attempt: Int
        var connectedAt: Int
        /// Merge the phone's record into the cloud's first.
        var firstConnect: Bool
        /// An edit during an open requires another merge of the phone's file.
        var tries = 1
        var editsSince = 0
        var held = Held()
    }

    struct Open: Equatable {
        var provider: CloudProvider
        var attempt: Int
        var connectedAt: Int
        var session: Int
        var save: Save
    }

    struct Closing: Equatable {
        var provider: CloudProvider
        var attempt: Int
        /// Kept for a Disconnect that fails.
        var firstConnect = false
    }

    enum Save: Equatable {
        case clean(Date)
        case saving
        case failed(SyncProblem)
    }

    /// Each session's newest record and last failure before handover.
    struct Held: Equatable {
        var news: [Int: HealthEngine.CloudView] = [:]
        var failures: [Int: SyncProblem] = [:]
    }

    enum Outcome: Equatable {
        case done
        /// The save has not landed yet.
        case waiting
        case failed(SyncProblem)
    }

    enum Event: Equatable {
        /// `firstConnect` is the phone's stored fact (`SyncFiles.firstConnect`).
        case launched(CloudProvider?, firstConnect: Bool = false)
        case signInStarted(CloudProvider)
        /// `key` is `signInKey` when sign-in began.
        /// `otherAccount` means the account on file differs from the one signed in.
        case signInReturned(key: Int, provider: CloudProvider, otherAccount: Bool)
        /// `onFile` means the provider file remains after cleanup, so a relaunch sees a connected cloud.
        case keepFailed(attempt: Int, SyncProblem, onFile: Bool)
        case openStarted
        case edited
        case opened(attempt: Int, session: Int, at: Date)
        case openFailed(attempt: Int, SyncProblem)
        case news(session: Int, HealthEngine.CloudNews, at: Date)
        case syncStarted
        case syncEnded(session: Int, Outcome, at: Date)
        case eraseEnded(session: Int, Outcome, at: Date)
        case disconnectStarted
        case disconnectEnded(attempt: Int, close: CloudCloseAnswer? = nil)
        /// The provider file stayed after a retry or a switch stopped during copy-down.
        case closeFailed(attempt: Int)
    }

    /// Run effects in order.
    enum Effect: Equatable {
        case refuse(String)
        case cancel
        /// Keep tokens first, the provider file last.
        case keep
        /// Remove the tokens and account files a failed first connect wrote.
        case unkeep
        /// Edits wait on the phone marked pending.
        case showPhone
        case showCloud(HealthEngine.CloudView)
        /// The record was synced with this cloud.
        case remember(CloudProvider)
        /// Open only if still at this attempt. A later step may have moved on.
        /// `mergePhone` merges the phone's record in whatever its pending marker says.
        case open(attempt: Int, firstConnect: Bool = false, mergePhone: Bool = false)
        /// Close without a copy down only if still at this attempt.
        case closeSession(attempt: Int)
    }

    struct Step: Equatable {
        var next: CloudConnection
        var effects: [Effect] = []
    }


    var provider: CloudProvider? {
        switch self {
        case .phone: nil
        case .closed(let state): state.provider
        case .opening(let state): state.provider
        case .open(let state): state.provider
        case .closing(let state): state.provider
        }
    }

    var attempt: Int {
        switch self {
        case .phone(let attempt, _): attempt
        case .closed(let state): state.attempt
        case .opening(let state): state.attempt
        case .open(let state): state.attempt
        case .closing(let state): state.attempt
        }
    }

    /// A cloud is connected and its first open has not landed.
    var firstConnect: Bool {
        switch self {
        case .phone, .open: false
        case .closed(let state): state.firstConnect
        case .opening(let state): state.firstConnect
        case .closing(let state): state.firstConnect
        }
    }

    var shownSession: Int? {
        if case .open(let state) = self { state.session } else { nil }
    }

    var reminderOpen: ReminderEvent {
        if case .open(let state) = self, case .failed(let problem) = state.save, problem.kind == .tooNew {
            return .incompatible(epoch: problem.eraseEpoch)
        }
        return .compatible
    }

    /// A refused open has no shown session. Later reads belong to the shown session.
    func reminderEvent(_ news: HealthEngine.CloudNews, session: Int) -> ReminderEvent? {
        switch news {
        case .failed(let problem) where problem.kind == .tooNew:
            if session == shownSession { return .incompatible(epoch: problem.eraseEpoch) }
            guard problem.phase == "open" else { return nil }
            switch self {
            case .opening: return .incompatible(epoch: problem.eraseEpoch)
            case .closed(let state) where state.problem?.kind == .tooNew: return .incompatible(epoch: problem.eraseEpoch)
            default: return nil
            }
        case .syncedRead where session == shownSession: return .compatible
        default: return nil
        }
    }

    /// A reopen keeps the key. Disconnect or a new connection changes it.
    var signInKey: Int {
        switch self {
        case .phone(let attempt, _): attempt
        case .closed(let state): state.connectedAt
        case .opening(let state): state.connectedAt
        case .open(let state): state.connectedAt
        case .closing(let state): state.attempt
        }
    }

    /// `pending` means the phone holds changes the cloud lacks.
    /// Set it before every edit and clear it only once a save has landed.
    static func status(_ connection: CloudConnection, pending: Bool) -> CloudSync.Status {
        switch connection {
        case .phone: .onPhone
        case .closed(let state): state.problem.map(CloudSync.Status.problem) ?? .connecting
        case .opening: .connecting
        case .open(let state):
            switch state.save {
            case .failed(let problem): .problem(problem)
            case .saving: .saving
            case .clean(let when): pending ? .saving : .synced(when)
            }
        case .closing: .disconnecting
        }
    }


    static func transition(_ state: CloudConnection, _ event: Event) -> Step {
        let stay = Step(next: state)
        switch event {
        case let .launched(provider, firstConnect):
            switch state {
            case .phone(attempt: 0, copiedFrom: _): return Step(next: provider.map { .closed(Closed(provider: $0, attempt: 0, connectedAt: 0, firstConnect: firstConnect)) } ?? state)
            // Sent once by init.
            case .phone, .closed, .opening, .open, .closing: return stay
            }

        case .signInStarted(let provider):
            switch state {
            case .phone: return stay
            case .closed, .opening, .open: return state.provider == provider ? stay : refuseAnother(state, provider)
            case .closing: return Step(next: state, effects: [.cancel])
            }

        case let .signInReturned(key, provider, otherAccount):
            switch state {
            case .phone(let attempt, _):
                guard key == attempt else { return Step(next: state, effects: [.cancel]) }
                return Step(next: .opening(Opening(provider: provider, attempt: attempt + 1, connectedAt: attempt + 1, firstConnect: true)),
                            effects: [.keep, .open(attempt: attempt + 1, firstConnect: true)])
            case .closed(let now):
                if let refused = refuse(state, key: key, provider: provider, otherAccount: otherAccount) { return refused }
                return Step(next: .opening(Opening(provider: now.provider, attempt: now.attempt + 1, connectedAt: now.connectedAt, firstConnect: now.firstConnect)),
                            effects: [.keep, .open(attempt: now.attempt + 1, firstConnect: now.firstConnect)])
            // The open in flight may have used the old grant. Restart under the new tokens.
            case .opening(let now):
                if let refused = refuse(state, key: key, provider: provider, otherAccount: otherAccount) { return refused }
                return Step(next: .opening(Opening(provider: now.provider, attempt: now.attempt + 1, connectedAt: now.connectedAt, firstConnect: now.firstConnect)),
                            effects: [.keep, .open(attempt: now.attempt + 1, firstConnect: now.firstConnect)])
            case .open(let now):
                if let refused = refuse(state, key: key, provider: provider, otherAccount: otherAccount) { return refused }
                return Step(next: .opening(Opening(provider: now.provider, attempt: now.attempt + 1, connectedAt: now.connectedAt, firstConnect: false)),
                            effects: [.keep, .showPhone, .open(attempt: now.attempt + 1)])
            case .closing: return Step(next: state, effects: [.cancel])
            }

        case let .keepFailed(attempt, problem, onFile):
            switch state {
            case .opening, .open:
                guard state.attempt == attempt else { return stay }
                guard onFile else { return Step(next: .phone(attempt: attempt), effects: [.unkeep]) }
                return Step(next: .closed(Closed(provider: state.provider!, attempt: attempt, connectedAt: state.signInKey, firstConnect: state.firstConnect, problem: problem)),
                            effects: [.closeSession(attempt: attempt), .showPhone])
            case .phone, .closed, .closing: return stay
            }

        case .openStarted:
            switch state {
            case .closed(let now):
                return Step(next: .opening(Opening(provider: now.provider, attempt: now.attempt + 1, connectedAt: now.connectedAt, firstConnect: now.firstConnect)),
                            effects: [.open(attempt: now.attempt + 1, firstConnect: now.firstConnect)])
            case .phone, .opening, .open, .closing: return stay
            }

        case .edited:
            switch state {
            case .opening(var now):
                now.editsSince += 1
                return Step(next: .opening(now))
            case .open(var now):
                now.save = .saving
                return Step(next: .open(now))
            // While closed, edits wait on the phone marked pending. While closing, the engine refuses them.
            case .phone, .closed, .closing: return stay
            }

        case let .opened(attempt, session, at):
            switch state {
            case .opening(let now) where now.attempt == attempt:
                return opened(now, session: session, at: at)
            // A newer open or close supersedes a late open and closes its session.
            case .phone, .closed, .opening, .open, .closing: return stay
            }

        case let .openFailed(attempt, problem):
            switch state {
            case .opening(let now) where now.attempt == attempt:
                return Step(next: .closed(Closed(provider: now.provider, attempt: attempt, connectedAt: now.connectedAt, firstConnect: now.firstConnect, problem: problem)))
            case .phone, .closed, .opening, .open, .closing: return stay
            }

        case let .news(session, news, at):
            switch state {
            case .opening(var now):
                switch news {
                case .failed(let problem): now.held.failures[session] = problem
                case .saved, .synced, .syncedRead: now.held.failures[session] = nil
                case .changed(let view): now.held.news[session] = view
                case .saving, .other: return stay
                }
                return Step(next: .opening(now))
            case .open(var now) where now.session == session:
                switch news {
                case .saving: now.save = .saving
                case .saved, .synced, .syncedRead: now.save = .clean(at)
                case .failed(let problem): now.save = .failed(problem)
                case .changed(let view): return Step(next: state, effects: [.showCloud(view)])
                case .other: return stay
                }
                return Step(next: .open(now))
            case .phone, .closed, .open, .closing: return stay
            }

        case .syncStarted:
            switch state {
            case .open(var now):
                now.save = .saving
                return Step(next: .open(now))
            case .phone, .closed, .opening, .closing: return stay
            }

        case let .syncEnded(session, outcome, at):
            switch state {
            case .open(var now) where now.session == session:
                switch outcome {
                case .done: now.save = .clean(at)
                case .waiting: return stay
                case .failed(let problem): now.save = .failed(problem)
                }
                return Step(next: .open(now))
            case .phone, .closed, .opening, .open, .closing: return stay
            }

        case let .eraseEnded(session, outcome, at):
            switch state {
            // Use the erase's own result. A failure the save loop already named keeps its words.
            case .open(var now) where now.session == session:
                switch (outcome, now.save) {
                case (.done, _): now.save = .clean(at)
                case (.waiting, _), (.failed, .failed): return stay
                case (.failed(let problem), .clean), (.failed(let problem), .saving): now.save = .failed(problem)
                }
                return Step(next: .open(now))
            case .phone, .closed, .opening, .open, .closing: return stay
            }

        case .disconnectStarted:
            switch state {
            case .closed, .opening, .open:
                return Step(next: .closing(Closing(provider: state.provider!, attempt: state.attempt + 1, firstConnect: state.firstConnect)))
            case .closing: return Step(next: state, effects: [.cancel])
            case .phone: return stay
            }

        case .disconnectEnded(let attempt, let close):
            switch state {
            case .closing(let now) where now.attempt == attempt:
                return Step(next: .phone(attempt: attempt, copiedFrom: close == .copied ? now.provider : nil))
            case .phone, .closed, .opening, .open, .closing: return stay
            }

        case .closeFailed(let attempt):
            switch state {
            // Even if Disconnect fails, drop sign-ins begun before it.
            case .closing(let now) where now.attempt == attempt:
                return Step(next: .closed(Closed(provider: now.provider, attempt: attempt, connectedAt: attempt, firstConnect: now.firstConnect)), effects: [.showPhone])
            case .phone, .closed, .opening, .open, .closing: return stay
            }
        }
    }


    private static func refuseAnother(_ state: CloudConnection, _ provider: CloudProvider) -> Step {
        let current = state.provider!
        return Step(next: state, effects: [.refuse("Disconnect from \(current.label) first, then connect \(provider.label).")])
    }

    private static func refuse(_ state: CloudConnection, key: Int, provider: CloudProvider, otherAccount: Bool) -> Step? {
        if key != state.signInKey {
            // `signInKey - 1` is a sign-in begun on the phone right before this connection.
            // Refuse another cloud with words; drop older post-Disconnect sign-ins silently.
            if key == state.signInKey - 1, state.provider != provider { return refuseAnother(state, provider) }
            return Step(next: state, effects: [.cancel])
        }
        if state.provider != provider { return refuseAnother(state, provider) }
        if otherAccount {
            return Step(next: state, effects: [.refuse("That is a different \(provider.label) account from the one this iPhone syncs with. To use it, disconnect first, then connect it.")])
        }
        return nil
    }

    private static func opened(_ now: Opening, session: Int, at: Date) -> Step {
        if now.editsSince == 0 {
            let save = now.held.failures[session].map { Save.failed($0) } ?? .clean(at)
            let open = Open(provider: now.provider, attempt: now.attempt, connectedAt: now.connectedAt, session: session, save: save)
            var effects: [Effect] = []
            if let held = now.held.news[session] { effects.append(.showCloud(held)) }
            effects.append(.remember(now.provider))
            return Step(next: .open(open), effects: effects)
        }
        guard now.tries < 3 else {
            // Close the last session so nothing polls behind the phone's record.
            return Step(next: .closed(Closed(provider: now.provider, attempt: now.attempt, connectedAt: now.connectedAt, problem: SyncProblem(kind: .busy))),
                        effects: [.closeSession(attempt: now.attempt)])
        }
        var again = now
        again.attempt += 1
        again.tries += 1
        again.editsSince = 0
        again.firstConnect = false
        return Step(next: .opening(again), effects: [.open(attempt: again.attempt, mergePhone: true)])
    }
}
