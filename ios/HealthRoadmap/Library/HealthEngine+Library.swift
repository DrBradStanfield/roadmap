import Foundation

/// The reference library's doors (US-77): static data, read with no record.
extension HealthEngine {
    /// Every group and page, in the library's order.
    func libraryIndex() throws -> LibraryIndex {
        try doorLibraryIndexJson()
    }

    /// One page, whole; nil for an id the library does not hold.
    func libraryPage(id: String) throws -> LibraryPage? {
        try doorLibraryPageJson(id: id)
    }

    /// A measure's "About" page by the measure's key alone; nil when it has none.
    func aboutPage(for metricKey: String) throws -> LibraryLink? {
        try doorAboutPageFor(metricKey: metricKey)
    }
}

extension HealthEngine {
    /// How a page reads (US-77 AC34), as health-core groups and places it; nil from an engine without the door, a
    /// throw or an answer that does not read, and then the app draws the page's plain blocks.
    func libraryReading(id: String) -> LibraryReading? {
        LibraryReading.read(try? doorLibraryReadingJson(id: id))
    }

    /// A drawing as data (US-77 AC37): health-core's scene for the figure and its colours; nil from an engine without
    /// the door, a figure with no shared scene, a throw or an answer that does not read, and then no drawing is drawn.
    func libraryFigure(_ figure: LibraryFigureKey) -> FigureArt? {
        guard let text = try? doorLibraryFigureJson(id: figure.rawValue) else { return nil }
        return FigureArt((try? Self.readLibraryFigureJson(text)) ?? nil)
    }
}
