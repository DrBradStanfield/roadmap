import Foundation

extension LibraryReading {
    static func read(_ text: String?) -> LibraryReading? {
        guard let text else { return nil }
        return (try? HealthEngine.readLibraryReadingJson(text)) ?? nil
    }

    static func plain(_ page: LibraryPage) -> LibraryReading {
        LibraryReading(sections: page.sections.map {
            LibraryReadingSection(heading: $0.heading, pieces: $0.blocks.map(LibraryReadingPiece.init(block:)), figure: nil, figurePlace: nil, urgent: nil)
        }, foldSources: nil)
    }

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

struct LibraryRead: Equatable, Sendable {
    let page: LibraryPage
    var reading: LibraryReading
    let figures: [LibraryFigureKey: SceneArt]
}

struct ReadingList: Equatable {
    struct Item: Equatable {
        let label: String?
        /// The words after the label, as health-core trims them.
        let text: String
        /// Full wording for bullets, steps and VoiceOver. Falls back to label plus text.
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
    var displayLabel: String { label ?? title }
}

extension LibraryReading {
    var folds: Bool { foldSources == true }
}

extension QuestionCard {
    var folds: Bool { foldSources == true }
}
