import Foundation

enum ChatLimits {
    /// UTF-16 units. The server refuses longer questions.
    static let maxChars = 8000
    /// Keep the latest messages.
    static let maxHistoryMessages = 20
    static let cutNotice = "Your message was cut at 8,000 characters."

    /// `max` counts UTF-16 units. Never split a surrogate pair.
    static func cut(_ text: String, to max: Int) -> String {
        guard text.utf16.count > max else { return text }
        var units = Array(text.utf16.prefix(max))
        if let last = units.last, UTF16.isLeadSurrogate(last) { units.removeLast() }
        return String(decoding: units, as: UTF16.self)
    }

    static func edit(_ text: String) -> (text: String, cut: Bool) {
        (cut(text, to: maxChars), text.utf16.count > maxChars)
    }
}
