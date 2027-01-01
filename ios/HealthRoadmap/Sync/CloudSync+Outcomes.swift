import Foundation

extension CloudSync {
    enum Status: Equatable {
        /// Not connected: the record is the phone's file.
        case onPhone
        case connecting
        case synced(Date)
        case saving
        case problem(SyncProblem)
        case disconnecting
    }

    /// What a Disconnect did, for the screen that asked.
    enum DisconnectOutcome: Equatable {
        /// On the phone. `copied`: the cloud record was merged down first.
        case done(copied: Bool)
        /// An erase or another Disconnect is running: nothing changed.
        case refused
        /// The provider file could not be removed: still connected, nothing else touched.
        case failed
        /// A switch's copy-down could not reach the cloud with a session open, or the engine
        /// threw: still connected, nothing removed (US-25 AC11n). A plain Disconnect never stops.
        case unreachable
        /// An erase made here is unsent over a failure that may pass: still open, nothing
        /// closed or removed (US-25 AC16i). The next Disconnect asks again.
        case eraseUnsent
        /// The provider refused an erase made here and none of it reached the cloud: still open,
        /// nothing closed or removed (US-25 AC35, AC36). Disconnect and a switch ask the person
        /// first; a yes calls again with `acknowledging`.
        case eraseRefused
    }

    /// What a switch did (US-25 AC11n).
    enum SwitchOutcome {
        /// No sign-in started: the Disconnect was refused, failed or stopped (`unreachable`).
        case stopped(DisconnectOutcome)
        /// Disconnected, then connected.
        case moved
        /// Disconnected, then the connect threw this.
        case failed(Error)
    }
}
