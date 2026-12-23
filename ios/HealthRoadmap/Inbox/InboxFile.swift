import Foundation

/// The Inbox's list. It holds file names and proposed values, so it lives beside the record, protected as the record is
/// and in the same backup-excluded folder. Never log it.
struct InboxFile {
    let url: URL

    init(folder: URL) { url = folder.appending(path: "inbox.json") }

    /// Nil when there is no list. One the locked phone cannot read throws, so it never looks gone.
    func load() throws -> String? {
        do {
            return String(decoding: try Data(contentsOf: url), as: UTF8.self)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return nil
        }
    }

    func save(_ text: String) throws { try RecordStore.write(text, to: url) }

    func remove() throws {
        do {
            try FileManager.default.removeItem(at: url)
        } catch let error as CocoaError where error.code == .fileNoSuchFile {
            return
        }
        guard !FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else { throw CocoaError(.fileWriteUnknown) }
    }
}
