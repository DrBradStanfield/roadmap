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
    /// Sections drawn on the urgent tone's soft ground, by heading: what to do at once.
    var urgent: Set<String> = []

    /// A page with no entry: the plain template.
    static let plain = LibraryPresentation()

    /// The one place a page gets drawings (2026-12-18: Weight and waist first; the other pages follow).
    static let pages: [String: LibraryPresentation] = [
        "weight-waist": LibraryPresentation(
            leadSection: "Measuring your waist",
            figures: ["Measuring your waist": .waistMeasuring, "What it is": .waistToHeight]
        ),
        "blood-pressure": LibraryPresentation(figures: ["Measuring at home": .bloodPressureAtHome]),
        "cholesterol-apob": LibraryPresentation(figures: ["What it is": .apoBParticles]),
        "urgent-care": LibraryPresentation(urgent: ["Call your emergency number now"]),
    ]

    static func page(_ id: String) -> LibraryPresentation { pages[id] ?? .plain }

    /// The page's sections in reading order, each with its drawing. The sections are the page's own, whole and
    /// unchanged; only the lead section moves, and only when a section carries that heading.
    func arrange(_ sections: [LibrarySection]) -> [ReadingSection] {
        var ordered = sections
        if let leadSection, let at = ordered.firstIndex(where: { $0.heading == leadSection }) {
            ordered.insert(ordered.remove(at: at), at: 0)
        }
        return ordered.map { ReadingSection(section: $0, figure: figures[$0.heading], urgent: urgent.contains($0.heading)) }
    }
}

/// One section as the reader draws it: the page's section, untouched, its drawing if it has one, and whether it is
/// what to do at once.
struct ReadingSection: Equatable, Sendable {
    let section: LibrarySection
    let figure: LibraryFigure?
    var urgent = false
}

/// A drawing a library section can carry. Each teaches one relationship from the section's own words and reads no record.
enum LibraryFigure: String, Equatable, Sendable, CaseIterable {
    /// A torso: lower ribs and hip bones, the midpoint, a level tape just above the belly button, a breath out.
    case waistMeasuring
    /// A standing figure, its height bracket split in half, and a waist tape as long as one half.
    case waistToHeight
    /// A person sitting quietly at a table, an upper-arm cuff wrapping snugly, its monitor lighting up (no number).
    case bloodPressureAtHome
    /// Particles in an artery, each ApoB carrier with one ApoB mark and HDL with none; two enter the wall; each mark counted.
    case apoBParticles

    /// Whether the drawing goes above the section's text (the measuring steps) or below it (the explanation it follows).
    var leads: Bool {
        switch self {
        case .waistMeasuring, .bloodPressureAtHome: true
        case .waistToHeight, .apoBParticles: false
        }
    }

    /// How long one play lasts, in seconds.
    var duration: Double {
        switch self {
        case .waistMeasuring: 5
        case .waistToHeight: 3.5
        case .bloodPressureAtHome: 4.5
        case .apoBParticles: 5
        }
    }

    /// Where each segment of the play ends (0 to 1). The measuring play has one segment per step: the landmarks found,
    /// the tape wrapped at the midpoint, the breath out and the read; each end is that step's moment.
    var segmentEnds: [Double] {
        switch self {
        case .waistMeasuring: [0.30, 0.72, 1]
        case .waistToHeight, .bloodPressureAtHome, .apoBParticles: [1]
        }
    }

    /// Each numbered step's moment in the play, for a steps block of exactly as many steps as the play has segments
    /// for steps. Any other count leaves the steps untied to the drawing, so a changed list never marks the wrong one.
    func stills(forSteps count: Int) -> [Double]? {
        self == .waistMeasuring && count == segmentEnds.count ? segmentEnds : nil
    }
}
