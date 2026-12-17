import Foundation

/// What one chat question may carry, as on the web (US-15 AC26, US-52 AC28): health-core's
/// MAX_CHARS, MAX_HISTORY_MESSAGES and CUT_NOTICE (chat-turn.ts, chat-history.ts). The phone keeps
/// them as native constants; SharedConstantsTableTests and shared-constants.test.ts are the pin.
enum ChatLimits {
    /// The longest question, in UTF-16 units; the server refuses a longer one.
    static let maxChars = 8000
    /// The earlier turns a question carries: the latest ones.
    static let maxHistoryMessages = 20
    /// Shown while the box holds a question cut at `maxChars`.
    static let cutNotice = "Your message was cut at 8,000 characters."

    /// `text` cut to at most `max` UTF-16 units, never through a surrogate pair: an emoji
    /// astride the cut is dropped, not halved (health-core's `cutText`).
    static func cut(_ text: String, to max: Int) -> String {
        guard text.utf16.count > max else { return text }
        var units = Array(text.utf16.prefix(max))
        if let last = units.last, UTF16.isLeadSurrogate(last) { units.removeLast() }
        return String(decoding: units, as: UTF16.self)
    }

    /// The question box after an edit: the text it keeps, and whether the cut notice shows.
    static func edit(_ text: String) -> (text: String, cut: Bool) {
        (cut(text, to: maxChars), text.utf16.count > maxChars)
    }
}
