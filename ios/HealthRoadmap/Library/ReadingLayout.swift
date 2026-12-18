import Foundation

/// How the reading template groups a section's blocks for the eye, without touching a word (2026-12-18, "a wall of
/// text"): a long paragraph breaks into short runs of whole sentences; a short line ending in a colon stays with the
/// list it introduces; a list whose every item opens with a short label ("Stage 1:", "45 to 59:") reads as rows of
/// label and text. Every piece gives back the exact blocks it came from (`blocks`), and LibraryReadingTests holds
/// that for every section of every page.
enum ReadingPiece: Equatable, Sendable {
    /// One paragraph, in runs of whole sentences that join back with a single space.
    case prose([String])
    /// Bullets or steps, with the short line that introduces them, if any.
    case list(lead: String?, block: LibraryBlock)
    /// Bullets that each open with a short label, with the line that introduces them, if any.
    case rows(lead: String?, rows: [LabelledRow])
    /// Anything else, drawn as it is: a short paragraph, Dr Brad's view, a note.
    case block(LibraryBlock)

    /// The blocks this piece was made from, exactly.
    var blocks: [LibraryBlock] {
        switch self {
        case .prose(let runs): [.paragraph(runs.joined(separator: " "))]
        case .list(let lead, let block): (lead.map { [.paragraph($0)] } ?? []) + [block]
        case .rows(let lead, let rows): (lead.map { [.paragraph($0)] } ?? []) + [.bullets(rows.map(\.text))]
        case .block(let block): [block]
        }
    }

    /// A section's blocks as pieces, in order.
    static func pieces(_ blocks: [LibraryBlock]) -> [ReadingPiece] {
        var pieces: [ReadingPiece] = []
        var index = 0
        while index < blocks.count {
            let block = blocks[index]
            let next = index + 1 < blocks.count ? blocks[index + 1] : nil
            if case .paragraph(let text) = block, isLead(text), let next, isList(next) {
                pieces.append(listPiece(lead: text, next))
                index += 2
                continue
            }
            switch block {
            case .paragraph(let text):
                let runs = runs(of: text)
                pieces.append(runs.count > 1 ? .prose(runs) : .block(block))
            case .bullets, .steps:
                pieces.append(listPiece(lead: nil, block))
            case .view, .note:
                pieces.append(.block(block))
            }
            index += 1
        }
        return pieces
    }

    private static func listPiece(lead: String?, _ block: LibraryBlock) -> ReadingPiece {
        if case .bullets(let items) = block, items.count > 1 {
            let labelled = items.compactMap(LabelledRow.init)
            if labelled.count == items.count { return .rows(lead: lead, rows: labelled) }
        }
        return .list(lead: lead, block: block)
    }

    private static func isList(_ block: LibraryBlock) -> Bool {
        switch block {
        case .bullets, .steps: true
        default: false
        }
    }

    /// A short line that ends in a colon introduces what follows it.
    private static func isLead(_ text: String) -> Bool { text.hasSuffix(":") && text.count <= 80 }

    /// A paragraph longer than this breaks into runs.
    static let longParagraph = 320
    /// A run is at least this long before the next sentence starts a new one, and the rest must be worth a run too.
    static let shortestRun = 150

    /// A long paragraph as runs of whole sentences; a short one as itself.
    static func runs(of text: String) -> [String] {
        guard text.count > longParagraph else { return [text] }
        var runs: [String] = []
        var current = ""
        let sentences = sentences(of: text)
        for (i, sentence) in sentences.enumerated() {
            current = current.isEmpty ? sentence : current + " " + sentence
            let rest = sentences[(i + 1)...].reduce(0) { $0 + $1.count + 1 }
            if current.count >= shortestRun, rest >= shortestRun / 2 {
                runs.append(current)
                current = ""
            }
        }
        if !current.isEmpty { runs.append(current) }
        return runs
    }

    /// The text's sentences, split only at a single space after ".", "?" or "!" that ends a word of three or more
    /// characters with no full stop of its own (so "U.S." and "class I." never split), and before a capital or "(".
    static func sentences(of text: String) -> [String] {
        let chars = Array(text)
        var out: [String] = []
        var start = 0
        var i = 1
        while i < chars.count - 1 {
            if chars[i] == " ", ".?!".contains(chars[i - 1]), chars[i + 1].isUppercase || chars[i + 1] == "(" {
                var w = i - 2
                while w >= 0, chars[w] != " " { w -= 1 }
                let word = chars[(w + 1)..<(i - 1)]
                if word.count >= 3, !word.contains(".") {
                    out.append(String(chars[start..<i]))
                    start = i + 1
                }
            }
            i += 1
        }
        out.append(String(chars[start...]))
        return out
    }
}

/// A list item that opens with a short label ending in a colon, as given: `label + rest` is the item exactly.
struct LabelledRow: Equatable, Sendable {
    /// The label, its colon included ("Stage 1:").
    let label: String
    /// Everything after the label, its leading space included.
    let rest: String

    var text: String { label + rest }

    /// A label is at most this long.
    static let longestLabel = 40

    init?(_ item: String) {
        guard let colon = item.firstIndex(of: ":") else { return nil }
        let label = String(item[...colon]), rest = String(item[item.index(after: colon)...])
        guard label.count <= Self.longestLabel, rest.hasPrefix(" "), rest.count > 1, !label.contains(". ") else { return nil }
        (self.label, self.rest) = (label, rest)
    }
}
