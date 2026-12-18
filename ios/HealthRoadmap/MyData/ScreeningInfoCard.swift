import SwiftUI

/// A screening's information card: the library's page for it, the same for every reader (US-77), with Dr Brad's
/// view in the record's own fixed words (`screeningViews`) where it has one, the library's own elsewhere. Nothing in
/// it is chosen by the reader's values. Opened by a question at the foot of the screening's sheet.
struct ScreeningInfoCard: View {
    let engine: HealthEngine
    let screening: String
    /// The library page, as the engine named it for this screening (`ScreeningInfo.link`).
    let page: String
    let views: [ScreeningView]
    @State private var load = LibraryLoad<LibraryRead>.loading

    var body: some View {
        load.reading()
        .background(Color(.systemBackground))
        .firmTopEdge()
        .navigationBarTitleDisplayMode(.inline)
        .task(id: page) {
            let view = views.first { $0.screening == screening }
            load = await LibraryLoad(engine.libraryRead(id: page).map { Self.card($0, view: view) })
        }
    }

    /// The whole page as it reads, its view replaced by the record's view where the record has one (colorectal and
    /// bone density); elsewhere (lung, prostate) the library's own view stays as written.
    static func card(_ read: LibraryRead, view: ScreeningView?) -> LibraryRead {
        var card = read
        card.reading = read.reading.replacingViews(with: view)
        return card
    }
}

/// The question that opens each screening's card (Brad's wording, 9 Dec), one constant each. Which page it opens is
/// the engine's (`aboutPage(for:)`, health-core's `ABOUT_PAGE_FOR_METRIC`). Endometrial has no page, so no question.
enum ScreeningInfo {
    static let colorectal = "When should I be screened for colorectal cancer?"
    static let breast = "When should I be screened for breast cancer?"
    static let cervical = "When should I be screened for cervical cancer?"
    static let lung = "When should I be screened for lung cancer?"
    static let prostate = "Should I be screened for prostate cancer?"
    static let dexa = "When should I have a bone density scan?"

    static func question(_ screening: String) -> String? {
        switch screening {
        case "colorectal": colorectal
        case "breast": breast
        case "cervical": cervical
        case "lung": lung
        case "prostate": prostate
        case "dexa": dexa
        default: nil
        }
    }

    /// The sheet's question row and the page it opens: the page is the engine's answer; no answer, no row.
    static func link(_ screening: String, about: LibraryLink?) -> (question: String, page: String)? {
        guard let about, let question = question(screening) else { return nil }
        return (question, about.id)
    }
}
