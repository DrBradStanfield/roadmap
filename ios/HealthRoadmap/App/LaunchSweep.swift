import Foundation

/// iOS stages an atomic save in its own `NSIRD_` folder in `tmp`, under the saved file's name.
/// A launch removes the files named below from those folders. Call only before the launch's first save:
/// iOS runs one process of the app, so none is in use then.
enum LaunchSweep {
    static let names: Set<String> = {
        let folder = URL.temporaryDirectory, sync = SyncFiles(folder: folder)
        let files = [RecordStore.file(in: folder), InboxFile(folder: folder).url, sync.provider, sync.account, sync.firstConnect,
                     sync.email, sync.history, sync.pending, sync.remindersPaused]
        return Set(files.map(\.lastPathComponent) + LiveHistory.fileNames
            + [RecordStore.deviceIdName, ChatHistoryStore.fileName, ChatHistoryStore.countName,
               ReminderScheduler.optInName, ReminderScheduler.firstSeenName, LiveHealth.keptName])
    }()

    static func run(in tmp: URL = .temporaryDirectory) {
        for folder in contents(of: tmp, .isDirectoryKey) where folder.lastPathComponent.hasPrefix("NSIRD_") {
            let ours = contents(of: folder, .isRegularFileKey).filter { names.contains($0.lastPathComponent) || RecordStore.isStagedName($0.lastPathComponent) }
            guard !ours.isEmpty else { continue }
            for file in ours { try? FileManager.default.removeItem(at: file) }
            // rmdir refuses a folder that still holds something.
            rmdir(folder.path(percentEncoded: false))
        }
    }

    /// A link is neither a directory nor a regular file here.
    private static func contents(of folder: URL, _ kind: URLResourceKey) -> [URL] {
        let found = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [kind])
        return (found ?? []).filter { (try? $0.resourceValues(forKeys: [kind]))?.allValues[kind] as? Bool == true }
    }
}
