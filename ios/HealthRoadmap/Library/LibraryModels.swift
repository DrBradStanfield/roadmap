import Foundation

/// The reference library as the engine serves it (ios/engine/library.ts, US-77): static pages, the same for
/// every reader, in the library's own order. Swift lays them out and chooses nothing: no page is picked,
/// ordered or marked by the reader's values.
struct LibraryIndex: Decodable, Equatable, Sendable {
    struct Group: Decodable, Equatable, Sendable, Identifiable {
        let title: String
        let pages: [Summary]
        var id: String { title }
    }

    struct Summary: Decodable, Equatable, Sendable, Identifiable, Hashable {
        let id: String
        let title: String
        let summary: String
        let draft: Bool
    }

    let groups: [Group]

    /// The group titled `title`; nil when the index holds none.
    func group(_ title: String) -> Group? { groups.first { $0.title == title } }

    /// The group whose pages Screening on My health lists.
    static let screening = "Screening"
}

/// One page, whole, as the data gives it.
struct LibraryPage: Decodable, Equatable, Sendable {
    struct Section: Decodable, Equatable, Sendable {
        let heading: String
        /// Read block by block: a kind this app does not know is left out, never the page.
        let blocks: [Block]

        private enum Keys: String, CodingKey { case heading, blocks }

        init(heading: String, blocks: [Block]) { (self.heading, self.blocks) = (heading, blocks) }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            heading = try c.decode(String.self, forKey: .heading)
            blocks = try c.decode([Lenient<Block>].self, forKey: .blocks).compactMap(\.value)
        }
    }

    /// A block of text, by the engine's `kind`.
    enum Block: Decodable, Equatable, Sendable {
        case paragraph(String)
        case bullets([String])
        case steps([String])
        /// Dr Brad's own view where it departs from guidelines: its label as the data gives it, then its paragraphs.
        case view(label: String, paragraphs: [String])
        case note(String)

        private enum Keys: String, CodingKey { case kind, text, items, label, paragraphs }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            switch try c.decode(String.self, forKey: .kind) {
            case "paragraph": self = .paragraph(try c.decode(String.self, forKey: .text))
            case "bullets": self = .bullets(try c.decode([String].self, forKey: .items))
            case "steps": self = .steps(try c.decode([String].self, forKey: .items))
            case "view": self = .view(label: try c.decode(String.self, forKey: .label), paragraphs: try c.decode([String].self, forKey: .paragraphs))
            case "note": self = .note(try c.decode(String.self, forKey: .text))
            default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown block kind")
            }
        }
    }

    struct Source: Decodable, Equatable, Sendable, Hashable {
        let label: String
        let url: String

        /// A link only for https (as the guides' sources, US-58 AC4); anything else shows as plain text.
        var link: URL? {
            guard let url = URL(string: url), url.scheme?.lowercased() == "https" else { return nil }
            return url
        }
    }

    let id: String
    let title: String
    let summary: String
    let group: String
    /// Text not yet approved: the page shows a "Draft for review" tag.
    let draft: Bool
    let sections: [Section]
    let sources: [Source]
}

/// A measure's "About" page: the same link for every reader, whatever the value.
struct LibraryLink: Decodable, Equatable, Sendable, Hashable {
    let id: String
    let title: String
}

/// A library page to push, by its id: the one route both navigation stacks register (`libraryPages`).
struct LibraryRoute: Hashable {
    let id: String
}
