import SwiftUI

struct TopicHeading<Controls: View>: View {
    let title: SectionTitle
    /// The pills scroll to this row by its anchor.
    let anchor: String
    let tourTip: Bool
    let controls: Controls

    init(_ title: SectionTitle, anchor: String, tourTip: Bool = false, @ViewBuilder controls: () -> Controls) {
        self.title = title
        self.anchor = anchor
        self.tourTip = tourTip
        self.controls = controls()
    }

    var body: some View {
        Section {
            let text = title
                .font(.title3.weight(.semibold))
                .foregroundStyle(Color(.label))
                .lineLimit(title.title.contains(" ") ? nil : 1)
                .minimumScaleFactor(0.7)
                .accessibilityAddTraits(.isHeader)
            // List's Label style reports the wrong ideal width under fixedSize.
            // The hidden .titleAndIcon copy gives ViewThatFits the one-line width.
            let line = text.labelStyle(.titleAndIcon).fixedSize(horizontal: true, vertical: false).hidden()
            let row = ViewThatFits(in: .horizontal) {
                HStack(spacing: 14) { line.overlay(alignment: .topLeading) { text }; Spacer(minLength: 0); controls }
                // List's Label style clips three-line titles to two.
                // Without bottom padding the rounded corner can clip buttons on an SE.
                VStack(alignment: .leading, spacing: 8) { text.labelStyle(.titleAndIcon).fixedSize(horizontal: false, vertical: true); controls }
                    .padding(.bottom, 4)
            }
            .buttonStyle(.borderless)
            .font(.body)
            .frame(maxWidth: .infinity, alignment: .leading)
            // Keep listRowBackground, listRowInsets and id outside tourTip so its popover
            // wrapper does not hide them from List.
            Group { if tourTip { row.tourTip(BloodTestsTip(), rowTop: Self.rowTop) } else { row } }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: Self.rowTop, leading: 4, bottom: 0, trailing: 4))
                .id(anchor)
        }
        .listSectionSpacing(.compact)
    }

    /// The tour counts the space above the heading as part of it.
    static var rowTop: CGFloat { 20 }
}

extension TopicHeading where Controls == EmptyView {
    init(_ title: SectionTitle, anchor: String) {
        self.init(title, anchor: anchor) { EmptyView() }
    }
}
