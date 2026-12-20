import SwiftUI

/// My health's title row and jump pills. Split out of MyDataView.swift.
extension MyDataView {
    /// The title with the person button and Sync, as a row so nothing holds space under it; then
    /// the jump pills. Lab upload is on the headings (US-73 AC14).
    @ViewBuilder
    func top(_ page: HealthPage, proxy: ScrollViewProxy) -> some View {
        Section {
            let title = Text("My health").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
            // Each icon a 44-point target of its own (US-73 AC21); the squares part the icons.
            let buttons = HStack(spacing: 4) {
                settingsButton
                syncButton
            }
            .buttonStyle(.borderless)
            .labelStyle(.iconOnly)
            .font(.title3)
            // The buttons go under the title when both do not fit: beside them at the largest
            // sizes, the title broke mid-word ("heal th", TextSizeLayoutTests, US-25 AC26).
            // No education line under the title (Brad 2026-12-09): the foot's disclaimer, the welcome screen
            // and Chat say it.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 14) { title.fixedSize(); Spacer(); buttons }
                VStack(alignment: .leading, spacing: 8) { title; buttons }
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 8, leading: 4, bottom: 0, trailing: 4))
            .listRowSeparator(.hidden)
            .id(TourTarget.top.id) // Where the tour leaves the page when it ends (US-57 AC13).
            // The jump pills (Brad, round 6): they scroll with the page; equal widths across the cards' width (round 7).
            // One above another at accessibility sizes, where three across cut each to "Bl…".
            (typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))) {
                ForEach(HealthTopic.pills) { topic in
                    Button {
                        analytics?.event(.jumpPillTapped)
                        withAnimation { proxy.scrollTo(topic.anchor, anchor: .top) }
                    } label: {
                        // One line, shrunk at the largest sizes rather than cut to "Blood te…" (TextSizeLayoutTests).
                        Text(page.shortcut(topic)).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(JumpPillStyle(tint: .accentColor))
                }
            }
            .listRowBackground(Color.clear)
            // No inset: the pills' 44-point targets hold the air the inset gave.
            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
            .listRowSeparator(.hidden)
        }
        .listSectionSpacing(.compact)
    }

    /// The person button: the settings sheet. Also on the page for a record that cannot be drawn (UndrawnRecord.swift).
    var settingsButton: some View {
        Button { send(.show(.sheet(.settings))) } label: {
            TopIcon(title: "Settings", systemImage: "person.crop.circle")
        }
    }

    /// The Sync sheet, with Disconnect. Also on the page for a record that cannot be drawn.
    var syncButton: some View {
        Button { send(.show(.sheet(.sync))) } label: {
            TopIcon(title: "Sync", systemImage: SyncStatusText.symbol(sync.status, provider: sync.provider))
        }
    }
}

/// A jump pill (Brad 2026-12-09, option A): a light fill of the accent, the label in it, a hairline in it, so the top of
/// My health is not grey.
struct JumpPillStyle: ButtonStyle {
    let tint: Color

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.medium))
            .foregroundStyle(tint)
            .padding(.vertical, 8)
            .padding(.horizontal, 10)
            .background(tint.opacity(configuration.isPressed ? 0.2 : 0.11), in: Capsule())
            .overlay(Capsule().strokeBorder(tint.opacity(0.18), lineWidth: 1))
            // The pill as drawn, inside a target at least 44 points tall (US-73 AC21).
            .frame(minHeight: 44)
            .contentShape(Rectangle())
    }
}

/// A top-of-page icon (Settings, Sync): the icon alone, in a square of at least 44 points that is all target (US-73 AC21).
struct TopIcon: View {
    let title: String
    let systemImage: String

    var body: some View {
        Label(title, systemImage: systemImage)
            .labelStyle(.iconOnly)
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
    }
}
