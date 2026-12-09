import Foundation

/// The reference library's doors (US-77): static data, read with no record.
extension HealthEngine {
    /// Every group and page, in the library's order.
    func libraryIndex() throws -> LibraryIndex {
        try JSONDecoder().decode(LibraryIndex.self, from: Data(doorLibraryIndexJson().utf8))
    }

    /// One page, whole; nil for an id the library does not hold.
    func libraryPage(id: String) throws -> LibraryPage? {
        try JSONDecoder().decode(LibraryPage?.self, from: Data(doorLibraryPageJson(id: id).utf8))
    }

    /// A measure's "About" page by the measure's key alone; nil when it has none.
    func aboutPage(for metricKey: String) throws -> LibraryLink? {
        try JSONDecoder().decode(LibraryLink?.self, from: Data(doorAboutPageFor(metricKey: metricKey).utf8))
    }
}
