import Foundation

/// How a library page is laid out beyond its text: which section comes first and which drawing sits in which section.
/// Presentation only, kept outside the engine's `LibraryPage`, so the page's words and the bridge never change for it.
/// Keyed by page id and section heading. A heading that no longer matches draws that section plainly, in its own place:
/// a renamed or removed section costs its drawing, never its words.
struct LibraryPresentation: Equatable, Sendable {
    /// The heading of the section drawn first, straight after the summary; nil keeps the page's own order.
    var leadSection: String?
    /// Each drawing, by the heading of the section it belongs to.
    var figures: [String: LibraryFigure] = [:]

    /// A page with no entry: the plain template.
    static let plain = LibraryPresentation()

    /// The one place a page gets drawings (2026-12-18: Weight and waist first; the other pages follow).
    static let pages: [String: LibraryPresentation] = [
        "weight-waist": LibraryPresentation(
            leadSection: "Measuring your waist",
            figures: ["Measuring your waist": .waistMeasuring, "What it is": .waistToHeight]
        ),
    ]

    static func page(_ id: String) -> LibraryPresentation { pages[id] ?? .plain }

    /// The page's sections in reading order, each with its drawing. The sections are the page's own, whole and
    /// unchanged; only the lead section moves, and only when a section carries that heading.
    func arrange(_ sections: [LibrarySection]) -> [ReadingSection] {
        var ordered = sections
        if let leadSection, let at = ordered.firstIndex(where: { $0.heading == leadSection }) {
            ordered.insert(ordered.remove(at: at), at: 0)
        }
        return ordered.map { ReadingSection(section: $0, figure: figures[$0.heading]) }
    }
}

/// One section as the reader draws it: the page's section, untouched, and its drawing if it has one.
struct ReadingSection: Equatable, Sendable {
    let section: LibrarySection
    let figure: LibraryFigure?
}

/// A drawing a library section can carry. Each teaches one relationship from the section's own words and reads no record.
enum LibraryFigure: String, Equatable, Sendable {
    /// A torso: lower ribs and hip bones, the midpoint, a level tape just above the belly button, a breath out.
    case waistMeasuring
    /// A standing figure, its height bracket split in half, and a waist tape as long as one half.
    case waistToHeight

    /// Whether the drawing goes above the section's text (the measuring steps) or below it (the explanation it follows).
    var leads: Bool { self == .waistMeasuring }

    /// How long one play lasts, in seconds.
    var duration: Double {
        switch self {
        case .waistMeasuring: 4.5
        case .waistToHeight: 3.5
        }
    }

    /// Where each numbered step's still sits in the play (0 to 1), for a steps block of exactly that many steps.
    /// Any other count draws the steps plainly, so a changed list never pairs a step with the wrong picture.
    func stills(forSteps count: Int) -> [Double]? {
        let stills: [Double] = switch self {
        case .waistMeasuring: [WaistMeasureFrame.landmarksShown, WaistMeasureFrame.tapeOn, 1]
        case .waistToHeight: []
        }
        return stills.count == count && count > 0 ? stills : nil
    }
}
