import Foundation

/// How a library page reads, as health-core decides it (`libraryReadingJson`, packages/health-core/src/library/reading.ts):
/// the sections in reading order, their words grouped, each drawing and the urgent ground placed. The app draws the
/// answer and holds no rule of its own. Without one (an engine before the door, a throw, an answer that does not read)
/// it draws the page's own blocks, plainly, in the page's order: every word is there either way.
extension LibraryReading {
    /// The door's answer read, or nil.
    static func read(_ text: String?) -> LibraryReading? {
        guard let text else { return nil }
        return (try? HealthEngine.readLibraryReadingJson(text)) ?? nil
    }

    /// The page's own sections as plain blocks, in its order, with no drawing: what the app draws without an answer.
    static func plain(_ page: LibraryPage) -> LibraryReading {
        LibraryReading(sections: page.sections.map {
            LibraryReadingSection(heading: $0.heading, pieces: $0.blocks.map(LibraryReadingPiece.init(block:)), figure: nil, figurePlace: nil, urgent: nil)
        }, foldSources: nil)
    }

    /// Dr Brad's view replaced by `view` wherever a section has one: the screening card shows the record's own words.
    func replacingViews(with view: ScreeningView?) -> LibraryReading {
        guard let view else { return self }
        return LibraryReading(sections: sections.map { section in
            let pieces = section.pieces.map { piece -> LibraryReadingPiece in
                if case .view = piece { return .view(label: view.label, paragraphs: view.paragraphs) }
                return piece
            }
            return LibraryReadingSection(heading: section.heading, pieces: pieces, figure: section.figure, figurePlace: section.figurePlace, urgent: section.urgent)
        }, foldSources: foldSources)
    }
}

extension LibraryReadingPiece {
    /// A block as a piece, words untouched: a list with no lead and no labels.
    init(block: LibraryBlock) {
        switch block {
        case .paragraph(let text): self = .paragraph(text: text)
        case .bullets(let items): self = .list(ordered: false, items: items.map { LibraryReadingItem(label: nil, text: $0, whole: $0) })
        case .steps(let items): self = .list(ordered: true, items: items.map { LibraryReadingItem(label: nil, text: $0, whole: $0) })
        case .view(let label, let paragraphs): self = .view(label: label, paragraphs: paragraphs)
        case .note(let text): self = .note(text: text)
        }
    }
}

/// A library page and how it reads, loaded together.
struct LibraryRead: Equatable, Sendable {
    let page: LibraryPage
    let reading: LibraryReading
}

/// A list as the app draws it: its layout, whether its rows share a label column, and each item's label, text and
/// whole words. Health-core decides these (US-77 AC35); `OlderEngine` fills any the answer leaves out.
struct ReadingList: Equatable {
    struct Item: Equatable {
        let label: String?
        /// The words after the label, without the space that follows it.
        let text: String
        /// The item's words exactly as the page gives them: what bullets, steps and VoiceOver read.
        let whole: String
    }
    let layout: LibraryListLayout
    let labelColumn: Bool
    let items: [Item]

    init(_ items: [LibraryReadingItem], ordered: Bool, layout: LibraryListLayout?, labelColumn: Bool?) {
        let resolved = layout ?? OlderEngine.layout(items, ordered: ordered)
        self.layout = resolved
        self.labelColumn = labelColumn ?? (resolved == .rows && OlderEngine.labelColumn(items))
        self.items = items.map { item in item.whole.map { Item(label: item.label, text: item.text, whole: $0) } ?? OlderEngine.item(item) }
    }
}

/// Why this exists: an engine built before US-77 AC35 (an over-the-air engine this app may still run) sends none of
/// health-core's presentation fields: no list `layout`, `labelColumn` or item `whole`, no About `label`, no
/// `foldSources`, and it keeps the space after a label in the item's text. For such an answer the app decides them
/// itself, here and nowhere else, exactly as it did before AC35, so an older engine draws what it always drew.
/// health-core's own rules (packages/health-core/src/library/reading.ts) give the same answers for every page.
enum OlderEngine {
    /// Labels this short or shorter share one column.
    static let columnLabel = 12

    /// Steps when ordered; rows when more than one item and every item has a label; bullets otherwise.
    static func layout(_ items: [LibraryReadingItem], ordered: Bool) -> LibraryListLayout {
        if ordered { return .steps }
        return items.count > 1 && items.allSatisfy { $0.label != nil } ? .rows : .bullets
    }

    /// Rows share a label column when no label is longer than `columnLabel` characters.
    static func labelColumn(_ items: [LibraryReadingItem]) -> Bool {
        items.allSatisfy { ($0.label ?? "").count <= columnLabel }
    }

    /// The item's whole is its label then its text; a row shows the text without its leading space.
    static func item(_ item: LibraryReadingItem) -> ReadingList.Item {
        let text = item.label != nil && item.text.hasPrefix(" ") ? String(item.text.dropFirst()) : item.text
        return ReadingList.Item(label: item.label, text: text, whole: (item.label ?? "") + item.text)
    }

    /// "About" and the page's title.
    static func aboutLabel(_ title: String) -> String { "About \(title)" }

    /// A library page folds its sources; a question card shows them open.
    static let pageFoldsSources = true
    static let cardFoldsSources = false
}

extension LibraryLink {
    var displayLabel: String { label ?? OlderEngine.aboutLabel(title) }
}

extension LibraryReading {
    var folds: Bool { foldSources ?? OlderEngine.pageFoldsSources }
}

extension QuestionCard {
    var folds: Bool { foldSources ?? OlderEngine.cardFoldsSources }
}
