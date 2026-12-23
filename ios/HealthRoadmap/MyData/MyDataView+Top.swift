import SwiftUI

extension MyDataView {
    @ViewBuilder
    func top(_ page: HealthPage, proxy: ScrollViewProxy) -> some View {
        Section {
            let title = Text("My health").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
            let buttons = HStack(spacing: 4) {
                settingsButton
                syncButton
            }
            .buttonStyle(.borderless)
            .labelStyle(.iconOnly)
            .font(.title3)
            // Beside the buttons at the largest sizes, the title breaks mid-word.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 14) { title.fixedSize(); Spacer(); buttons }
                VStack(alignment: .leading, spacing: 8) { title; buttons }
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 8, leading: 4, bottom: 0, trailing: 4))
            .listRowSeparator(.hidden)
            .id(TourTarget.top.id)
            // At accessibility sizes, three across cuts each label to "Bl…".
            (typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))) {
                ForEach(HealthTopic.pills) { topic in
                    Button {
                        analytics?.event(.jumpPillTapped)
                        withAnimation { proxy.scrollTo(topic.anchor, anchor: .top) }
                    } label: {
                        Text(page.shortcut(topic)).lineLimit(1).minimumScaleFactor(0.7).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(JumpPillStyle(tint: .accentColor))
                }
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
            .listRowSeparator(.hidden)
        }
        .listSectionSpacing(.compact)
    }

    var settingsButton: some View {
        Button { send(.show(.sheet(.settings))) } label: {
            TopIcon(title: "Settings", systemImage: "person.crop.circle")
        }
    }

    var syncButton: some View {
        Button { send(.show(.sheet(.sync))) } label: {
            TopIcon(title: "Sync", systemImage: SyncStatusText.symbol(sync.status, provider: sync.provider))
        }
    }
}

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
            .frame(minHeight: 44)
            .contentShape(Rectangle())
    }
}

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
