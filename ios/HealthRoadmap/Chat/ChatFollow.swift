import SwiftUI

/// Automatic scrolls run only while following. Web twin: useFollowLatest.ts.
enum ChatFollow: Equatable {
    case following, reading

    enum Event: Equatable {
        /// Send, the jump button, or another conversation shown.
        case toLatest
        case moved(up: Bool, fromEnd: CGFloat)
    }

    static let nearEnd: CGFloat = 100

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch event {
        case .toLatest: .following
        // Each streamed piece scrolls to the end, so a finger seldom gets 100 points away between two. Any move up counts.
        case .moved(let up, let fromEnd): if fromEnd <= 1 { .following } else if up { .reading } else if fromEnd < nearEnd { .following } else { state }
        }
    }
}

struct ChatScroll<Latest: Equatable, Content: View>: View {
    @Binding var follow: ChatFollow
    let latest: Latest
    @ViewBuilder let content: () -> Content

    private struct Place: Equatable { let top, fromEnd: CGFloat }
    @State private var place: Place?

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: 0) {
                    // Not lazy: guessed heights move the list, which reads as the reader moving up.
                    VStack(alignment: .leading, spacing: 12, content: content)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding()
                    Color.clear.frame(height: 1).id("end")
                }
                .onGeometryChange(for: Place?.self) { list in
                    list.bounds(of: .scrollView).map { Place(top: $0.minY, fromEnd: list.size.height - $0.maxY) }
                } action: { new in
                    defer { place = new }
                    guard let old = place, let new else { return }
                    follow = ChatFollow.transition(follow, .moved(up: new.top < old.top - 0.5, fromEnd: new.fromEnd))
                }
            }
            .overlay(alignment: .bottom) {
                if follow == .reading {
                    JumpToLatest {
                        follow = ChatFollow.transition(follow, .toLatest)
                        proxy.scrollTo("end", anchor: .bottom)
                    }
                    .padding(.bottom, 8)
                }
            }
            .onChange(of: latest) { if follow == .following { proxy.scrollTo("end", anchor: .bottom) } }
        }
    }
}

struct JumpToLatest: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "arrow.down")
                .font(.system(size: 17, weight: .semibold))
                .frame(width: 44, height: 44)
                .background(.regularMaterial, in: .circle)
                .overlay { Circle().strokeBorder(Color(.separator)) }
                .contentShape(.circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Jump to latest")
    }
}
