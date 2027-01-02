import Foundation

struct ChatTranscript {
    var lines: [ChatLine]
    private(set) var error: String?

    init(lines: [ChatLine] = []) {
        self.lines = lines
    }

    /// Send only finished turns. Read history before starting the next turn.
    var history: [ChatClient.Turn] {
        lines.filter { !$0.failed }.map { ChatClient.Turn(role: $0.role == .user ? "user" : "assistant", content: $0.text) }
    }

    var shown: [ChatLine] { lines.filter { $0.role == .user || !$0.text.isEmpty } }

    var retryQuestion: String? { lines.last { $0.role == .user && $0.failed }?.text }

    /// No failed question to try again, and no reply that is only on this screen.
    var allInHistory: Bool { error == nil && !lines.contains { $0.failed || $0.save == .unsaved } }

    mutating func ask(_ question: String) -> Int {
        lines.removeAll(where: \.failed)
        error = nil
        pending = .thinking
        lines.append(ChatLine(role: .user, text: question))
        lines.append(ChatLine(role: .assistant, text: ""))
        return lines.count - 1
    }

    enum Pending: Equatable {
        case status(String), thinking, answering

        func line(_ words: ResolvedWords) -> String {
            switch self {
            case .status(let text): text + "…"
            case .thinking: words.chat.thinking
            case .answering: words.chat.answering
            }
        }
    }

    private(set) var pending: Pending?

    /// A status line starts a new phase, so earlier preamble text is cleared.
    /// Thinking draft notes are never shown, and a status keeps priority over them.
    mutating func stream(_ event: ChatStreamEvent, into index: Int) {
        switch event {
        case .status(let text):
            lines[index].text = ""
            pending = .status(text)
        case .text(let text):
            lines[index].text += text
            if !lines[index].text.isEmpty { pending = .answering }
        case .sources(let titles): lines[index].sources = titles
        case .done: pending = nil
        case .thinking, .other: break
        }
    }

    mutating func finish(_ index: Int, content: String?) -> String {
        lines[index].text = content ?? lines[index].text
        return lines[index].text
    }

    mutating func fail(_ error: Error, in chat: ChatTurn) {
        pending = nil
        guard chat.canStop, let start = lines.lastIndex(where: { $0.role == .user }) else { return }
        if lines.last?.role == .assistant, lines.last?.text.isEmpty == true { lines.removeLast() }
        for index in start..<lines.count { lines[index].failed = true }
        self.error = Self.words(for: error)
    }

    mutating func stop(_ chat: ChatTurn) -> String? {
        pending = nil
        guard chat.canStop, let start = lines.lastIndex(where: { $0.role == .user }) else { return nil }
        let question = lines[start].text
        lines.removeSubrange(start...)
        error = nil
        return question
    }

    /// Plain-language error only; never a status code or exception text.
    static func words(for error: Error) -> String {
        switch error {
        case is AppAttestClient.Failure, is ChatClient.ContextRefused: error.localizedDescription
        case let url as URLError: AppAttestClient.words(for: url, subject: "The chat")
        default: "Something went wrong, so this question has no answer. Please try again."
        }
    }
}

struct ChatLine: Identifiable, Equatable {
    enum Role { case user, assistant }
    let id = UUID()
    let role: Role
    var text: String
    var sources: [String] = []
    /// Failed lines exist only while the error is set. Never send them back as history.
    var failed = false
    private(set) var save = ChatHistorySave.unmarked

    mutating func settle(_ event: ChatHistorySave.Event) {
        save = ChatHistorySave.transition(save, event)
    }
}

extension ChatLine {
    /// The person's own words stay as typed. An answer's links follow health-core's `chat-link-cases.json`:
    /// https, or an email address that is itself the text shown.
    var shownText: AttributedString {
        // A star between two digits is a lab unit (10*3/uL), never emphasis (US-14 AC19). Code keeps its own.
        let kept = text.replacing(#/(?<code>(?<marks>`+)[^`\n]+\k<marks>)|(?<digit>[0-9])\*(?=[0-9])/#) { $0.output.digit.map { "\($0)\\*" } ?? String($0.output.0) }
        guard role == .assistant, var string = try? AttributedString(markdown: kept, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        else { return AttributedString(text) }
        for run in string.runs {
            guard let link = run.link, !link.isSourceLink else { continue }
            let words = String(string[run.range].characters)
            if link.absoluteString == "mailto:" + words, words.wholeMatch(of: #/[^\s?,;@%&]+@[^\s?,;@%&]+/#) != nil { continue }
            string[run.range].link = nil
        }
        return string
    }
}

/// One history write per reply.
enum ChatHistorySave: Equatable {
    case unmarked, saved, unsaved
    enum Event: Equatable, Sendable { case written, failed }

    var notice: String? {
        self == .unsaved ? "This reply was not saved to your chat history." : nil
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch state {
        case .unmarked: event == .written ? .saved : .unsaved
        case .saved, .unsaved: state
        }
    }
}
