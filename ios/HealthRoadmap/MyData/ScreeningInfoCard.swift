import SwiftUI

/// A screening's information card: the library's page for it, the same for every reader (US-77), with Dr Brad's
/// view in the record's own fixed words (`screeningViews`) where it has one, the library's own elsewhere. Nothing in
/// it is chosen by the reader's values. Opened by a question at the foot of the screening's sheet.
struct ScreeningInfoCard: View {
    let engine: HealthEngine
    let screening: String
    let views: [ScreeningView]
    @State private var load = LibraryLoad<LibraryPage>.loading

    var body: some View {
        Group {
            switch load {
            case .loading: ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed: LibraryUnavailable()
            case .loaded(let page): LibraryReader(page: Self.card(page, view: views.first { $0.screening == screening }))
            }
        }
        .background(Color(.systemBackground))
        .firmTopEdge()
        .navigationBarTitleDisplayMode(.inline)
        .task(id: screening) {
            guard let id = ScreeningInfo.pages[screening] else { load = .failed; return }
            load = LibraryLoad(try? await engine.libraryPage(id: id))
        }
    }

    /// The whole page, its view block replaced by the record's view where the record has one (colorectal and
    /// bone density); elsewhere (lung, prostate) the library's own view stays as written.
    static func card(_ page: LibraryPage, view: ScreeningView?) -> LibraryPage {
        let sections = page.sections.compactMap { section -> LibraryPage.Section? in
            let blocks = section.blocks.compactMap { block -> LibraryPage.Block? in
                guard case .view = block, let view else { return block }
                return .view(label: view.label, paragraphs: view.paragraphs)
            }
            return blocks.isEmpty ? nil : LibraryPage.Section(heading: section.heading, blocks: blocks)
        }
        return LibraryPage(id: page.id, title: page.title, summary: page.summary, group: page.group, draft: page.draft,
                           sections: sections, sources: page.sources)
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
