import Foundation

/// What "Delete all my data" says, before and after (US-25 AC16, US-11 AC5: the
/// caveats belong in the confirmation, where they are still a decision). The web's
/// words are lib/erase-copy.ts `ERASE_CONFIRM`; the app has fewer copies to name: no
/// documents, no command-line backups, and Dr Brad's server keeps no app chat (D8).
enum EraseText {
    static let title = "Delete all my data"
    static let finalTitle = "Delete everything?"
    static let finalMessage = "This cannot be undone."
    static let deleteButton = "Delete everything"

    /// What happened to the website's chat history in the cloud (adversary R2, M1).
    enum CloudChat: Equatable {
        case erased
        /// Read but not understood (corrupt, or a newer website's): a retry will not mend it.
        case unreadable
        /// The provider did not answer: a retry may.
        case unreachable
    }

    /// The first step: what goes, where, and what the erase cannot reach.
    static func confirm(provider: CloudProvider?, earlier: CloudProvider?, appleHealth: Bool = false) -> String {
        var text = "This deletes your health record, your chat history and your reminders on this iPhone."
        if appleHealth {
            text += " It also deletes the readings this app wrote to Apple Health and disconnects Apple Health, so nothing more comes in from it. Readings from other apps and devices stay in Apple Health. If you connect it again, the app reads everything in Apple Health again, older readings included."
        }
        if let provider {
            text += " It also erases your record in \(provider.label), and the website's chat history there when the app can reach it. The file stays there with your values erased from it, so your other devices erase their copies when they next sync."
            text += " Another iPhone using this record disconnects Apple Health and deletes the readings this app wrote there when it next syncs."
            text += "\n\nA value another device has not synced yet is kept, and arrives later."
        } else if let earlier {
            // A later connect lifts this erase up: its higher epoch and its list of rows win
            // there too (US-09 AC23), so the words never promise that copy survives (review R3).
            text += " Your record's copy in \(earlier.label), from before you disconnected, is not changed now. If you connect \(earlier.label) again, the values erased here are erased there too."
        }
        let history = provider.map { " \($0.label)'s version history of the file," } ?? ""
        text += "\n\nThis cannot reach copies you exported or shared,\(history) or chat questions already sent: Dr Brad's server keeps none of the questions sent from this app, but Anthropic may keep them for a limited time."
        return text
    }

    /// The erase reached everywhere it was meant to.
    static func done(provider: CloudProvider?, chatErased: Bool, cloudChat: CloudChat?, warning: String? = nil) -> String {
        var text = chatErased
            ? "Your health record, chat history and reminders are deleted."
            : "Your health record and reminders are deleted. Your chat history could not be deleted, so it is still on this iPhone. Try again to delete it."
        if let provider {
            if let cloudChat { text += websiteChat(provider, cloudChat) }
            text += " Your other devices erase their copies when they next sync with \(provider.label)."
        }
        if let warning { text += " " + warning }
        return text
    }

    /// The website's chat history in the cloud: deleted, or still there and what to do (adversary R2, M1).
    private static func websiteChat(_ provider: CloudProvider, _ outcome: CloudChat) -> String {
        switch outcome {
        case .erased: " Any website chat history in \(provider.label) is deleted too."
        case .unreachable: " Your website conversations in \(provider.label) may not have been deleted. Try again to delete them."
        case .unreadable: " The website's chat history in \(provider.label) could not be read, so it is still there. Delete it on the website, or delete chat-history.json in \(provider.label)."
        }
    }

    /// The record erased here, not yet taken by the cloud: notSent's first words, and what a
    /// Disconnect held over that erase says (US-25 AC16i).
    static func unsent(_ provider: CloudProvider) -> String {
        "Your record is erased on this iPhone, but the erase may not have reached \(provider.label) yet. The app sends it again when \(provider.label) answers."
    }

    /// The cloud refused the erase and none of it arrived: a full account, a sign-in taken back.
    static func unsentRefused(_ provider: CloudProvider) -> String {
        "Your record is erased on this iPhone, but \(provider.label) could not take the erase just now. The app sends it when \(provider.label) answers; until then the copy there is unchanged."
    }

    /// What Disconnect asks when the provider refused an erase made here and none of
    /// it reached the cloud (US-25 AC35; owner-approved words). Its buttons are Disconnect's own.
    static func notErased(_ provider: CloudProvider) -> String {
        "Your record in \(provider.label) was not erased. Disconnect anyway?"
    }

    /// The same question when the person switches away from `provider` (US-25 AC36; owner-approved
    /// words). Its buttons are "Cancel" and "Switch".
    static func notErasedSwitch(_ provider: CloudProvider) -> String {
        "Your record in \(provider.label) was not erased. Switch anyway?"
    }

    /// Erased here, but the cloud has not taken it yet: the app sends it later.
    static func notSent(provider: CloudProvider, refused: Bool, chatErased: Bool, cloudChat: CloudChat) -> String {
        var text = refused ? unsentRefused(provider) : unsent(provider)
        text += chatErased ? " Your chat history and reminders are deleted." : " Your reminders are deleted. Your chat history could not be deleted, so it is still on this iPhone."
        text += websiteChat(provider, cloudChat)
        return text
    }

    /// The cloud erase did not land (US-11 AC19; leads M6, S58a). The engine's typed reason picks the
    /// words: an unreachable record keeps the app's own, which name the provider; any other says the
    /// engine's sentence from the shared table, then the website's chat when that step deleted it.
    /// The engine names the phone's chat as deleted only when the phone's own write said so
    /// (`keepChat` true, the same answer `chatErased` holds here), so the two never disagree.
    static func refused(_ answer: CloudEraseAnswer, chatErased: Bool, provider: CloudProvider) -> String {
        if answer.reason == .unreachable { return unreachable(provider) }
        // The engine this build bundles sends both, and an over-the-air one is never older; this is only a floor.
        guard let words = answer.words else {
            return failed(answer.error ?? "", chatErased: chatErased, cloudChatErased: answer.cloudChatErased, provider: provider)
        }
        return answer.cloudChat == .erased ? words + websiteChatDeleted(provider) : words
    }

    /// The erase failed after its chat step: a chat file may already be gone (re-check N2, L1).
    static func failed(_ reason: String, chatErased: Bool, cloudChatErased: Bool, provider: CloudProvider) -> String {
        guard chatErased || cloudChatErased else { return "Nothing was deleted. \(reason)" }
        var text = "Your record was not erased. \(reason)"
        if chatErased { text += " Your chat history was deleted." }
        if cloudChatErased { text += websiteChatDeleted(provider) }
        return text
    }

    private static func websiteChatDeleted(_ provider: CloudProvider) -> String {
        " Any website chat history in \(provider.label) was deleted."
    }

    /// Apple Health was connected: the erase disconnected it (US-72 AC10).
    static let healthDisconnected = " Apple Health is disconnected. Connect it again in Settings to bring your readings back in."

    /// How a person deletes this app's samples themselves (US-72 AC16, Brad 2026-11-12): the
    /// Settings path the live cards name (`LiveFooter.healthPath`, "Apps ›" from iOS 18) and the
    /// system's own labels, seen on the iOS 27.2 simulator 2026-11-11.
    private static let healthDeleteSteps = "open \(LiveFooter.healthPath), tap Data from “Dr Brad”, then Delete All Data from “Dr Brad”"

    /// Apple Health refused to delete the app's samples: the record erase still stands.
    static let healthNotErased = " The readings this app wrote to Apple Health could not be deleted. To delete them yourself, \(healthDeleteSteps)."

    /// Settings' Apple Health footer while the owed delete is stuck (US-72 AC16, Brad's text 2026-11-12).
    /// No count and no reading.
    static let healthOwed = "Some readings this app wrote to Apple Health could not be deleted. The app tries again each time you open it. To delete them yourself, \(healthDeleteSteps). This removes everything this app wrote to Apple Health."

    static func unreachable(_ provider: CloudProvider) -> String {
        "\(provider.label) could not be reached, so nothing was deleted. An erase must read the record it erases. Try again once you are online."
    }

    /// The separate question before a phone-only record the app cannot interpret is removed
    /// (US-25 AC68; owner-approved words). Its buttons are `deleteButton` and "Cancel".
    static let confirmLocal = "This app can't read your record. Deleting it from this iPhone can't be undone. Copies in a cloud account may return if you reconnect."

    /// Nothing is erased; the one way left is named (review R4).
    static let unreadable = "Your record on this iPhone could not be read, so nothing was deleted. " + deleteTheApp

    /// The one way left to delete when nothing in the app can (`unreadable`; the cannot-start screen, US-25 AC69).
    static let deleteTheApp = "Deleting the app removes everything it keeps on this iPhone."

    /// The phone refused to write the erased record.
    static func notWritten(_ reason: String, chatErased: Bool) -> String {
        "Your record could not be erased: \(reason)" + (chatErased ? " Your chat history was deleted." : "")
    }
}
