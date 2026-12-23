import Foundation

/// The reference library is static data, read with no record.
extension HealthEngine {
    func libraryIndex() throws -> LibraryIndex {
        try doorLibraryIndexJson()
    }

    func libraryPage(id: String) throws -> LibraryPage? {
        try doorLibraryPageJson(id: id)
    }

    func aboutPage(for metricKey: String) throws -> LibraryLink? {
        try doorAboutPageFor(metricKey: metricKey)
    }

    func guideLink(_ place: GuidePlace) -> LibraryLink? {
        guard let text = try? doorGuideLinkFor(place: place.name, key: place.key) else { return nil }
        return (try? Self.readGuideLinkFor(text)) ?? nil
    }
}

/// A value uses its metric key, a question card its id.
enum GuidePlace {
    case value(String), question(String), recordExport

    var name: String {
        switch self {
        case .value: "value"
        case .question: "question"
        case .recordExport: "record"
        }
    }

    var key: String {
        switch self {
        case .value(let key), .question(let key): key
        case .recordExport: "export"
        }
    }
}

extension HealthEngine {
    /// Fall back to the page's plain blocks on nil.
    func libraryReading(id: String) -> LibraryReading? {
        LibraryReading.read(try? doorLibraryReadingJson(id: id))
    }

    func libraryFigure(_ figure: LibraryFigureKey) -> SceneArt? {
        guard let text = try? doorLibraryFigureJson(id: figure.rawValue) else { return nil }
        return SceneArt((try? Self.readLibraryFigureJson(text)) ?? nil)
    }
}
