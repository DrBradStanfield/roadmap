import SwiftUI

/// A screening's information card: the library's page for it, the same for every reader (US-77), with Dr Brad's
/// view in the record's own fixed words (`screeningViews`) where it has one, the library's own elsewhere. Nothing in
/// it is chosen by the reader's values. Opened by a question at the foot of the screening's sheet.
struct ScreeningInfoCard: View {
    let engine: HealthEngine
    let screening: String
    let views: [ScreeningView]
    @State private var load = LibraryLoad<LibraryRead>.loading

    var body: some View {
        load.reading()
        .background(Color(.systemBackground))
        .firmTopEdge()
        .navigationBarTitleDisplayMode(.inline)
        .task(id: screening) {
            guard let id = ScreeningInfo.pages[screening] else { load = .failed; return }
            let view = views.first { $0.screening == screening }
            load = await LibraryLoad(engine.libraryRead(id: id).map { Self.card($0, view: view) })
        }
    }

    /// The whole page as it reads, its view replaced by the record's view where the record has one (colorectal and
    /// bone density); elsewhere (lung, prostate) the library's own view stays as written.
    static func card(_ read: LibraryRead, view: ScreeningView?) -> LibraryRead {
        LibraryRead(page: read.page, reading: read.reading.replacingViews(with: view), figures: read.figures)
    }
}

/// Which library page each screening's card shows, and the question that opens it (Brad's wording, 9 Dec), one
/// constant each. Endometrial has no library page, so no question.
enum ScreeningInfo {
    static let pages = [
        "colorectal": "screening-colorectal", "breast": "screening-breast", "cervical": "screening-cervical",
        "lung": "screening-lung", "prostate": "screening-prostate", "dexa": "screening-bone-density",
    ]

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
}
