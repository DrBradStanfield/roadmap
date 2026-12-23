import Foundation

/// Change run state only through `Run.transition`.
extension AppleHealthSync {
    enum Run: Equatable {
        /// This device has no Health database.
        case unavailable
        case disconnected
        /// The outcome is how the last pass ended.
        case idle(Outcome)
        /// However many refreshes ask during a pass, only one more is queued.
        case running(queued: Bool)
        /// An erase disconnected Health while a pass ran. It drains before any new pass starts.
        case stopping

        nonisolated static func transition(_ run: Run, _ event: RunEvent) -> (Run, RunEffect?) {
            switch (run, event) {
            case (.unavailable, _): (run, nil)

            case (.idle, .trigger(connected: true)), (.disconnected, .trigger(connected: true)): (.running(queued: false), .pass)
            case (.idle, .trigger(connected: false)), (.disconnected, .trigger(connected: false)): (.disconnected, nil)
            case (.running, .trigger): (.running(queued: true), .wait)
            // Only a genuine reconnect during the drain queues another pass.
            case (.stopping, .trigger(connected: true)): (.running(queued: true), .wait)
            case (.stopping, .trigger(connected: false)): (run, nil)

            case (.running(queued: false), .passEnded(.done(let outcome))): (.idle(outcome), .release)
            // The next pass must check the erase gate.
            case (.running(queued: true), .passEnded(.done)), (.running, .passEnded(.moved)): (.running(queued: false), .pass)
            // A locked phone or a failure drops the queued run. The next unlock or refresh retries.
            case (.running, .passEnded(.locked)): (.idle(.waitingForUnlock), .release)
            case (.running, .passEnded(.failed(let message))): (.idle(.failed(message)), .release)
            case (.stopping, .passEnded): (.disconnected, .release)
            case (.idle, .passEnded), (.disconnected, .passEnded): (run, nil)

            case (.running, .gateClosed), (.stopping, .gateClosed): (.disconnected, .release)
            case (.idle, .gateClosed), (.disconnected, .gateClosed): (run, nil)

            case (_, .disconnect(wasConnected: false)): (run, nil)
            case (.idle, .disconnect): (.disconnected, nil)
            case (.running, .disconnect): (.stopping, nil)
            case (.stopping, .disconnect), (.disconnected, .disconnect): (run, nil)

            // Going idle here would let a reconnect start a second pass beside the draining one
            // and let `drained` stop waiting.
            case (.running, .connectFailed), (.stopping, .connectFailed): (run, nil)
            case (_, .connectFailed(let message)): (.idle(.failed(message)), nil)
            }
        }

        var status: Status {
            switch self {
            case .unavailable: .unavailable
            case .disconnected, .stopping: .notConnected
            case .running, .idle(.notYet): .working
            case .idle(.upToDate(let date)): .upToDate(date)
            case .idle(.notAllowed): .notAllowed
            case .idle(.waitingForUnlock): .waitingForUnlock
            case .idle(.failed(let message)): .failed(message)
            }
        }

        /// An erase must wait for the pass to drain before deleting Health data.
        var passing: Bool {
            switch self {
            case .running, .stopping: true
            case .unavailable, .disconnected, .idle: false
            }
        }
    }

    enum Outcome: Equatable {
        case notYet
        case upToDate(Date)
        /// After "Don't Allow", nothing may be written and nothing has come in.
        case notAllowed
        /// Health is encrypted while the phone is locked. The next unlock retries.
        case waitingForUnlock
        case failed(String)
    }

    enum RunEvent: Equatable {
        /// `connected` is this phone's `memory.connected`.
        case trigger(connected: Bool)
        case passEnded(PassEnd)
        /// The pass's erase gate disconnected Health, or found it disconnected.
        case gateClosed
        /// `wasConnected` records whether Health was connected when the erase began.
        case disconnect(wasConnected: Bool)
        /// Connect's permission sheet failed.
        case connectFailed(String)
    }

    enum PassEnd: Equatable {
        case done(Outcome)
        /// An erase invalidated the pass's mark or generation.
        case moved
        case locked
        case failed(String)
    }

    enum RunEffect: Equatable {
        case pass
        /// Wait for the running pass, and the one queued after it, to end.
        case wait
        /// Release every caller waiting on the pass.
        case release
    }
}
