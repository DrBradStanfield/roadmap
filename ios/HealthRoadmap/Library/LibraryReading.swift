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

/// An older over-the-air engine omits the AC35 fields and keeps the separator in text.
/// Resolve its list rules here so both plain and illustrated lists draw the same answer.
struct ReadingList {
    struct Item {
        let label: String?
        let text: String
        let whole: String
    }
    let layout: LibraryListLayout
    let labelColumn: Bool
    let items: [Item]

    init(_ items: [LibraryReadingItem], ordered: Bool, layout: LibraryListLayout?, labelColumn: Bool?) {
        let resolved = layout ?? (ordered ? .steps : (items.count > 1 && items.allSatisfy { $0.label != nil } ? .rows : .bullets))
        self.layout = resolved
        self.labelColumn = labelColumn ?? (resolved == .rows && items.allSatisfy { ($0.label ?? "").count <= 12 })
        self.items = items.map { item in
            if let whole = item.whole { return Item(label: item.label, text: item.text, whole: whole) }
            let text = item.label != nil && item.text.hasPrefix(" ") ? String(item.text.dropFirst()) : item.text
            return Item(label: item.label, text: text, whole: (item.label ?? "") + item.text)
        }
    }
}

extension LibraryLink {
    var displayLabel: String { label ?? "About \(title)" }
}

extension LibraryReading {
    var folds: Bool { foldSources ?? true }
}

extension QuestionCard {
    var folds: Bool { foldSources ?? false }
}
