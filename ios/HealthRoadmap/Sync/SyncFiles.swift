import Foundation

/// Keep these files in the backup-excluded Record folder. They hold no health values.
/// A restored phone must start unconnected because Keychain tokens are device-only.
struct SyncFiles {
    /// The connected cloud's id ("dropbox", "google-drive").
    let provider: URL
    /// The connected account's id, so "Sign in again" as someone else is refused.
    let account: URL
    /// The connected cloud's id until its first open lands, written before the provider file. With no such file, or
    /// another cloud's id in it, the connection is not a first connect (US-25 AC85).
    let firstConnect: URL
    /// Account email shown in Sync. Absent when the provider gave none.
    /// Removed on Disconnect and on "Delete all my data".
    let email: URL
    /// The last cloud the record was synced with. Kept after Disconnect because the cloud copy stays.
    let history: URL
    /// Present while the phone holds changes the cloud lacks.
    let pending: URL
    /// Present while reminders wait for a cloud record this app can read.
    /// Remove any leftover with the other sync files when no cloud is connected.
    let remindersPaused: URL
    private let inbox: InboxFile

    init(folder: URL) {
        provider = folder.appending(path: "sync-provider")
        account = folder.appending(path: "sync-account")
        firstConnect = folder.appending(path: "sync-first-connect")
        email = folder.appending(path: "sync-account-email")
        history = folder.appending(path: "sync-history")
        pending = folder.appending(path: "sync-pending")
        remindersPaused = folder.appending(path: "reminders-paused")
        inbox = InboxFile(folder: folder)
    }

    /// Nil if the provider file is missing, unreadable, empty or holds an unknown id.
    var linkedProvider: CloudProvider? { read(provider).flatMap(CloudProvider.init(rawValue:)) }

    func read(_ file: URL) -> String? {
        try? String(contentsOf: file, encoding: .utf8)
    }

    func write(_ text: String, to file: URL) throws {
        try Data(text.utf8).write(to: file, options: .atomic)
    }

    /// False when the Inbox's list is still here.
    @discardableResult
    func removeInbox() -> Bool { (try? inbox.remove()) != nil }

    func remove(_ file: URL) {
        try? FileManager.default.removeItem(at: file)
    }

    func exists(_ file: URL) -> Bool {
        FileManager.default.fileExists(atPath: file.path(percentEncoded: false))
    }
}
