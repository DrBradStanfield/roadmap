import Foundation

extension HealthEngine {
    /// An unreadable record throws before erasure. The erase must list the rows it removes.
    /// Pass nil for missing or unreadable chat. The erase then removes whatever chat file is there.
    func eraseOnPhone(recordJSON: String, historyJSON: String?, now: Date, deviceId: String) throws -> PhoneEraseAnswer {
        try doorErasePhoneJson(recordText: recordJSON, historyText: historyJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// DataEraser decides the phone's chat outcome. Ignore `chatErased`.
    /// A chat file the erase cannot read is removed.
    typealias CloudErase = CloudEraseAnswer

    /// An unreadable cloud record leaves everything unchanged, chat included.
    /// After the read and before upload, `keepChat` writes tombstoned chat or returns false.
    func cloudErase(historyJSON: String?, now: Date, keepChat: @escaping @Sendable (String) -> Bool) async throws -> CloudErase {
        // `keepChat` runs on the engine's queue. Never wait on the main thread.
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
    /// The website's chat history in the cloud.
    var cloudChat: EraseText.CloudChat {
        cloudChatErased ? .erased : cloudChatProblem == "unreadable" ? .unreadable : .unreachable
    }
}
