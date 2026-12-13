import Foundation

/// The engine's "Delete all my data" doors (US-25 AC16, US-11): ios/engine/erase.ts
/// for the phone's own file, cloud.ts `cloudErase` with a cloud open. The erase is
/// health-core's; these only carry text across. DataEraser decides which to call.
extension HealthEngine {
    /// The phone's record erased, and the chat history tombstoned.
    struct PhoneErase: Decodable {
        /// The erased record, to write over the phone's file.
        let record: String
        /// The tombstoned chat file to write; nil when there is none, or the engine could not
        /// read it: the erase then removes whatever file is there (US-52 AC27).
        let chatHistory: String?
    }

    /// Erases the phone's record. Throws, and nothing is erased, when the record
    /// cannot be read: an erase lists the rows it removes.
    func eraseOnPhone(recordJSON: String, historyJSON: String?, now: Date, deviceId: String) throws -> PhoneErase {
        try doorErasePhoneJson(PhoneErase.self, recordText: recordJSON, historyText: historyJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// What `cloudErase` answers.
    /// Its `chatErased` is left unread: the phone's chat outcome is DataEraser's own, and a chat file
    /// the erase cannot read is removed (US-52 AC27).
    typealias CloudErase = CloudEraseAnswer

    /// Erases the open cloud record: the cloud file is read first, and one that
    /// cannot be read refuses with nothing changed, chat included. `keepChat` writes
    /// the tombstoned chat file inside the erase, after the read and before the
    /// record goes up (Codex R3); false when the phone refused it. It runs on the
    /// engine's queue, so it writes the file there and never waits on the main thread.
    func cloudErase(historyJSON: String?, now: Date, keepChat: @escaping @Sendable (String) -> Bool) async throws -> CloudErase {
        let block: @convention(block) (String) -> String = { text in
            keepChat(text) ? "" : "The chat history could not be written."
        }
        let (json, order) = try await doorCloudErase(historyText: historyJSON, nowIso: now.formatted(Self.iso), keepChat: unsafeBitCast(block, to: AnyObject.self), read: stamped)
        var answer = try Self.readCloudErase(json)
        answer.view?.order = order
        return answer
    }
}

extension CloudEraseAnswer {
    /// The website's chat history in the cloud, as the words need it.
    var cloudChat: EraseText.CloudChat {
        cloudChatErased ? .erased : cloudChatProblem == "unreadable" ? .unreadable : .unreachable
    }
}
