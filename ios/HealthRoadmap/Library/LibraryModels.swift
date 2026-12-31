import Foundation

// Keep the library's order. Never pick, order or mark pages by the reader's values.
extension LibraryGroup: Identifiable {
    var id: String { title }
}

extension LibrarySummary: Identifiable {}

extension LibraryIndex {
    func group(_ title: String) -> LibraryGroup? { groups.first { $0.title == title } }

    // The group whose pages Screening on My health lists.
    static let screening = "Screening"
}

extension LibraryPage {
    typealias Section = LibrarySection
    typealias Block = LibraryBlock
    typealias Source = LibrarySource
}

extension LibrarySection: Decodable {
    private enum Keys: String, CodingKey { case heading, blocks }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        heading = try c.decode(String.self, forKey: .heading)
        // Skip a block this build cannot read. Keep the rest of the page.
        blocks = try c.decode([Lenient<LibraryBlock>].self, forKey: .blocks).compactMap(\.value)
    }
}

extension LibrarySource {
    // Check for HTTPS where the app opens the link, even with health-core's check.
    // Show anything else as plain text.
    var link: URL? {
        guard let url = URL(string: url), url.isSourceLink else { return nil }
        return url
    }
}

extension URL {
    // health-core's rule (`library/source-link.ts`), held to `library-source-link-cases.json`.
    var isSourceLink: Bool { scheme?.lowercased() == "https" }
}
