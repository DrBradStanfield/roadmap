import Foundation

/// The reference library as the engine serves it (ios/engine/library.ts, US-77): static pages, the same for
/// every reader, in the library's own order. Swift lays them out and chooses nothing: no page is picked,
/// ordered or marked by the reader's values.
extension LibraryGroup: Identifiable {
    var id: String { title }
}

extension LibrarySummary: Identifiable {}

extension LibraryIndex {
    /// The group titled `title`; nil when the index holds none.
    func group(_ title: String) -> LibraryGroup? { groups.first { $0.title == title } }

    /// The group whose pages Screening on My health lists.
    static let screening = "Screening"
}

extension LibraryPage {
    typealias Section = LibrarySection
    typealias Block = LibraryBlock
    typealias Source = LibrarySource
}

extension LibrarySection: Decodable {
    private enum Keys: String, CodingKey { case heading, blocks }

    /// Skip a block this build cannot read. Keep the rest of the page.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        heading = try c.decode(String.self, forKey: .heading)
        blocks = try c.decode([Lenient<LibraryBlock>].self, forKey: .blocks).compactMap(\.value)
    }
}

extension LibrarySource {
    /// A link only for https (as the guides' sources, US-58 AC4); anything else shows as plain text. The rule is
    /// health-core's (`library/source-link.ts`); this check stays where the app opens the link, and replays the same
    /// table (`library-source-link-cases.json`, US-77 AC43).
    var link: URL? {
        guard let url = URL(string: url), url.scheme?.lowercased() == "https" else { return nil }
        return url
    }
}
