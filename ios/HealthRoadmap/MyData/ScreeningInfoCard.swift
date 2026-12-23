import SwiftUI

/// Use Dr Brad's fixed words from screeningViews where available, the library's own elsewhere.
/// Nothing is chosen by the reader's values.
struct ScreeningInfoCard: View {
    let engine: HealthEngine
    let screening: String
    /// The library page ID from ScreeningInfo.link.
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

    static func card(_ read: LibraryRead, view: ScreeningView?) -> LibraryRead {
        var card = read
        card.reading = read.reading.replacingViews(with: view)
        return card
    }
}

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

    static func link(_ screening: String, about: LibraryLink?) -> (question: String, page: String)? {
        guard let about, let question = question(screening) else { return nil }
        return (question, about.id)
    }
}
