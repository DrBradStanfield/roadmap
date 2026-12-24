import SwiftUI

struct TopicHeading<Controls: View>: View {
    let title: SectionTitle
    /// The pills scroll to this row by its anchor.
    let anchor: String
    let tourTip: Bool
    let controls: Controls
    @Environment(\.colorScheme) private var colorScheme

    init(_ title: SectionTitle, anchor: String, tourTip: Bool = false, @ViewBuilder controls: () -> Controls) {
        self.title = title
        self.anchor = anchor
        self.tourTip = tourTip
        self.controls = controls()
    }

    var body: some View {
        let text = title
            .labelStyle(TopicTitleStyle())
            .font(.title3.weight(.semibold))
            .foregroundStyle(Color(.label))
            .lineLimit(title.title.contains(" ") ? nil : 1)
            .minimumScaleFactor(0.7)
            .accessibilityAddTraits(.isHeader)
        let row = ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) { text.fixedSize(horizontal: true, vertical: false); Spacer(minLength: 8); controls }
            VStack(alignment: .leading, spacing: 0) { text.fixedSize(horizontal: false, vertical: true); controls }
                .padding(.vertical, 4)
        }
        .buttonStyle(.borderless)
        .font(.subheadline)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        // Keep listRowBackground, listRowInsets and id outside tourTip so its popover
        // wrapper does not hide them from List.
        Group { if tourTip { row.tourTip(BloodTestsTip(), rowTop: Self.rowTop) } else { row } }
            .listRowBackground(Color(.secondarySystemGroupedBackground).overlay(title.strip.opacity(colorScheme == .dark ? 0.13 : 0.07)))
            .listRowInsets(EdgeInsets(top: Self.rowTop, leading: 20, bottom: Self.rowTop, trailing: 20))
            .listRowSeparator(.hidden)
            .id(anchor)
    }

    /// The tour counts the space above the heading as part of it.
    static var rowTop: CGFloat { 4 }
}

/// List's own Label style sets the title too far from its symbol and clips a three-line title.
struct TopicTitleStyle: LabelStyle {
    @ScaledMetric(relativeTo: .body) private var scale = 1.0

    /// The symbol and its frame grow by one number, so the widest symbol fits at every text size.
    static func font(_ scale: CGFloat) -> Font { .system(size: 17 * scale, weight: .semibold) }
    static func frame(_ scale: CGFloat) -> CGFloat { 26.5 * scale }

    func makeBody(configuration: Configuration) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            configuration.icon.font(Self.font(scale)).frame(width: Self.frame(scale)).accessibilityHidden(true)
            configuration.title
        }
    }
}

extension TopicHeading where Controls == EmptyView {
    init(_ title: SectionTitle, anchor: String) {
        self.init(title, anchor: anchor) { EmptyView() }
    }
}
