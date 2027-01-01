import SwiftUI

/// Automatic scrolls run only while following. Web twin: useFollowLatest.ts.
enum ChatFollow: Equatable {
    case following, reading

    enum Event: Equatable {
        /// Send, the jump button, or another conversation shown.
        case toLatest
        case moved(Move, fromEnd: CGFloat)
    }

    /// `none`: the content or the screen changed size, and the reader stayed put.
    enum Move: Equatable { case up, down, none }

    static let nearEnd: CGFloat = 100

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch event {
        case .toLatest: .following
        // Each streamed piece scrolls to the end, so a finger seldom gets 100 points away between two. Any move up counts.
        case .moved(_, let fromEnd) where fromEnd <= 1: .following
        case .moved(.up, _): .reading
        case .moved(.down, let fromEnd) where fromEnd < nearEnd: .following
        case .moved: state
        }
    }
}

struct ChatScroll<Latest: Equatable, Content: View>: View {
    @Binding var follow: ChatFollow
    let latest: Latest
    let empty: Bool
    @ViewBuilder let content: () -> Content

    private struct Place: Equatable { let top, fromEnd: CGFloat }
    /// The top at the last counted move, so steps too small to count still add up.
    @State private var counted: CGFloat?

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
                    guard let new else { return }
                    let moved = new.top - (counted ?? new.top)
                    let move: ChatFollow.Move = moved < -0.5 ? .up : moved > 0.5 ? .down : .none
                    if counted == nil || move != .none { counted = new.top }
                    follow = ChatFollow.transition(follow, .moved(move, fromEnd: new.fromEnd))
                }
            }
            .overlay(alignment: .bottom) {
                if follow == .reading, !empty {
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
    @Environment(\.phoneWords) private var phoneWords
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
        .accessibilityLabel(phoneWords.chat.latest)
    }
}
