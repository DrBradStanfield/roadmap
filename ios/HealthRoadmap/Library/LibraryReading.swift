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

/// A library page and how it reads, loaded together, with each drawing health-core serves as data, by its name.
struct LibraryRead: Equatable, Sendable {
    let page: LibraryPage
    let reading: LibraryReading
    var figures: [LibraryFigureKey: FigureArt] = [:]
}

/// A list as the app draws it: its layout, whether its rows share a label column, and each item's label, text and
/// whole words. Health-core decides these (US-77 AC35). The bundled engine sends them all, and the app runs no older
/// engine (US-25 AC74), so the app keeps no copy of the rule: a field left out, or a layout this build does not know,
/// takes the neutral path, the list's own order (steps or bullets), no label column, and the item's words as sent.
struct ReadingList: Equatable {
    struct Item: Equatable {
        let label: String?
        /// The words after the label, as health-core trims them.
        let text: String
        /// The item's words exactly as the page gives them: what bullets, steps and VoiceOver read.
        let whole: String
    }
    let layout: LibraryListLayout
    let labelColumn: Bool
    let items: [Item]

    init(_ items: [LibraryReadingItem], ordered: Bool, layout: LibraryListLayout?, labelColumn: Bool?) {
        if let layout, LibraryListLayout.allCases.contains(layout) { self.layout = layout } else { self.layout = ordered ? .steps : .bullets }
        self.labelColumn = labelColumn ?? false
        self.items = items.map { Item(label: $0.label, text: $0.text, whole: $0.whole ?? ($0.label ?? "") + $0.text) }
    }
}

extension LibraryLink {
    /// Health-core's label, or the page's title alone when an answer leaves it out.
    var displayLabel: String { label ?? title }
}

extension LibraryReading {
    /// Whether the page folds its sources: only when health-core says so.
    var folds: Bool { foldSources == true }
}

extension QuestionCard {
    /// Whether the card folds its sources: only when health-core says so.
    var folds: Bool { foldSources == true }
}
