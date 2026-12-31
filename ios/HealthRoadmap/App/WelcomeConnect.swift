/// Read the phase from CloudSync each time so Cancel never leaves an old failure behind.
enum WelcomeConnect {
    enum Phase: Equatable {
        case choosing
        /// A cloud is connected and its record is not open yet.
        case opening
        case failed(SyncProblem)
        case opened
        /// A Disconnect is closing. A connect is dropped while it closes.
        case disconnecting
    }

    /// Every tap that can show `opening` must start an open.
    /// CloudSync joins an open already running.
    static func phase(provider: CloudProvider?, status: CloudSync.Status, recordOpen: Bool) -> Phase {
        if recordOpen { return .opened }
        guard provider != nil else { return .choosing }
        switch status {
        // At init, .connecting can be set before an open starts.
        case .connecting: return .opening
        case .problem(let problem): return .failed(problem)
        case .onPhone, .synced, .saving: return .opening
        case .disconnecting: return .disconnecting
        }
    }

    /// With one cloud connected, connect refuses any other.
    static func showsConnect(_ phase: Phase) -> Bool {
        switch phase {
        case .choosing: true
        case .opening, .failed, .opened, .disconnecting: false
        }
    }

    static func showsRecovery(_ phase: Phase) -> Bool {
        switch phase {
        case .failed: true
        case .choosing, .opening, .opened, .disconnecting: false
        }
    }

    struct Failure: Equatable {
        let words: String
        let offersTryAgain: Bool
    }

    static func failure(_ problem: SyncProblem, provider: CloudProvider) -> Failure {
        switch problem.kind {
        case .unreachable:
            Failure(words: "Signed in, but your record could not be opened yet. Check your connection, then try again.",
                    offersTryAgain: true)
        case .busy,
             .storageFull:
            Failure(words: problem.words(provider), offersTryAgain: true)
        case .signIn,
             .tooNew,
             .differentRecord:
            Failure(words: problem.words(provider), offersTryAgain: false)
        }
    }

    enum Event {
        case getStarted
        case existing
        case tryAgain
        case phaseChanged
        case alertDismissed
    }

    enum Decision: Equatable {
        /// Start the questions on the phone's record.
        case start
        /// Close the sheet and go on with the open cloud record.
        case goOn
        case showSheet
        case showSheetAndOpen
        case open
        case nothing
    }

    /// Going on closes the sheet. Wait for dismissal or the alert closes unread.
    static func decide(_ event: Event, phase: Phase, sheetShown: Bool, alertShown: Bool) -> Decision {
        switch (event, phase) {
        case (.getStarted, .choosing): .start
        case (.existing, .choosing): .showSheet
        case (.getStarted, .opened), (.existing, .opened): .goOn
        case (.getStarted, _), (.existing, _): .showSheetAndOpen
        case (.tryAgain, .opening), (.tryAgain, .failed): .open
        case (.tryAgain, _): .nothing
        case (.phaseChanged, .opened): sheetShown && !alertShown ? .goOn : .nothing
        case (.phaseChanged, _): .nothing
        case (.alertDismissed, .opened): sheetShown ? .goOn : .nothing
        case (.alertDismissed, _): .nothing
        }
    }
}
