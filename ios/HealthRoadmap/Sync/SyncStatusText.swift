import Foundation

enum SyncStatusText {
    static func headline(_ status: CloudSync.Status, provider: CloudProvider?) -> String {
        guard let provider else { return "On this iPhone only" }
        return switch status {
        case .onPhone: "On this iPhone only"
        case .connecting: "Connecting to \(provider.label)…"
        case .saving: "Saving to \(provider.label)…"
        case .synced: "Synced to \(provider.label)"
        case .problem: "Not synced yet."
        case .disconnecting: "Disconnecting…"
        }
    }

    static func symbol(_ status: CloudSync.Status, provider: CloudProvider?) -> String {
        guard provider != nil else { return "iphone" }
        return switch status {
        case .onPhone: "iphone"
        case .connecting, .saving, .disconnecting: "arrow.triangle.2.circlepath.icloud"
        case .synced: "checkmark.icloud.fill"
        case .problem: "exclamationmark.icloud.fill"
        }
    }

    static func detail(_ status: CloudSync.Status, provider: CloudProvider?) -> String? {
        guard let provider else {
            return "Connect Dropbox or Google Drive to use the same record on the website and on a new phone."
        }
        return switch status {
        case .problem(let problem): problem.words(provider)
        case .connecting, .saving: "Your changes are on this iPhone while they go up."
        case .synced, .onPhone, .disconnecting: nil
        }
    }

    /// A failed Disconnect leaves the cloud connected.
    static func disconnectFailed(_ provider: CloudProvider) -> String {
        "Couldn't disconnect from \(provider.label). Try again."
    }

    static func connectFailed(_ provider: CloudProvider) -> String {
        "Couldn't connect to \(provider.label). Try again."
    }

    static func switchRow(_ provider: CloudProvider) -> String {
        "Switch to \(provider.label)"
    }

    /// With no record session open, nothing is copied. Promise no copy.
    static func switchMessage(from current: CloudProvider, to provider: CloudProvider, recordOpen: Bool) -> String {
        recordOpen
            ? "Your record in \(current.label) stays there as it is. This iPhone copies it, connects \(provider.label), and saves there from now on."
            : "Your record in \(current.label) stays there as it is. This iPhone connects \(provider.label) and saves there from now on."
    }

    /// Check the current connection before saying the record is on this iPhone only.
    /// A sign-in race may have connected a cloud.
    static func switchEnded(_ outcome: CloudSync.SwitchOutcome, from old: CloudProvider, to new: CloudProvider, connected: CloudProvider?) -> String? {
        switch outcome {
        case .stopped(.unreachable):
            return "\(old.label) could not be reached, so your record there could not be copied to this iPhone. Try again once it answers."
        case .stopped(.failed): return disconnectFailed(old)
        case .stopped(.eraseUnsent): return EraseText.unsent(old)
        case .stopped, .moved: return nil
        case .failed(let error):
            let cancelled = error as? OAuthClient.Failure == .cancelled
            var words = error.localizedDescription
            if case HealthEngine.EngineError.differentRecord(_, let onSwitch?) = error { words = onSwitch }
            guard connected == nil else { return cancelled ? nil : words }
            let sentence = "\(old.label) is disconnected and \(new.label) did not connect. Your record is on this iPhone only."
            return cancelled ? sentence : words + " " + sentence
        }
    }

    /// `earlier` is the cloud whose copy stays after Disconnect.
    static func myDataFooter(provider: CloudProvider?, earlier: CloudProvider?) -> String {
        if let provider {
            return "Saved in your \(provider.label), the file the website uses, and on this iPhone, left out of its backups."
        }
        if let earlier {
            return "Kept on this iPhone and left out of its backups. A copy you synced earlier stays in your \(earlier.label)."
        }
        return "Saved only on this iPhone and left out of its backups. Connect Dropbox or Google Drive in Sync to use it on the web or a new phone."
    }
}
