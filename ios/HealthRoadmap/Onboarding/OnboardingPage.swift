import SwiftUI

struct OnboardingPage<Content: View, Actions: View>: View {
    @Environment(\.phoneWords) private var phoneWords
    let symbol: String
    let tint: Color
    let title: String
    let detail: String
    let progress: OnboardingStep?
    var fromHealth = false
    var message: String?
    /// Shares the screen's height between the heading and the content.
    var spread = false
    @ViewBuilder let content: () -> Content
    @ViewBuilder let actions: () -> Actions

    @Environment(\.dynamicTypeSize) private var typeSize

    /// At accessibility sizes the words alone fill the screen, so the control comes before them and the icon goes.
    private var controlFirst: Bool { typeSize.isAccessibilitySize && !spread }

    private var explanation: some View {
        Text(detail)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
    }

    var body: some View {
        VStack(spacing: 0) {
            if let progress, let index = OnboardingStep.questions.firstIndex(of: progress) {
                ProgressView(value: Double(index + 1), total: Double(OnboardingStep.questions.count))
                    .accessibilityLabel(phoneWords.questions.progress.filled(["index": "\(index + 1)", "count": "\(OnboardingStep.questions.count)"]))
                    .padding(.bottom, 12)
            }
            GeometryReader { screen in
                FadingScroll(minHeight: spread ? screen.size.height : nil) {
                    VStack(spacing: spread ? 8 : 14) {
                        if spread { Spacer(minLength: 0) }
                        if !controlFirst {
                            Image(systemName: symbol)
                                .font(.system(size: spread ? 36 : 44))
                                .foregroundStyle(tint)
                                .padding(.top, spread ? 0 : 24)
                                .accessibilityHidden(true)
                        }
                        // With `spread`, SwiftUI can squeeze the title and detail to “…” instead of scrolling.
                        Text(title)
                            .font(.title.bold())
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                        if !controlFirst { explanation }
                        if fromHealth {
                            Label("From Apple Health", systemImage: "heart.fill")
                                .font(.footnote)
                                .foregroundStyle(.pink)
                        }
                        if spread { Spacer(minLength: 0).frame(maxHeight: 48) }
                        content().padding(.top, spread ? 0 : 12)
                        if controlFirst { explanation }
                        if spread { Spacer(minLength: 0) }
                    }
                }
            }
            VStack(spacing: 6) {
                // The engine's own words for a refused answer.
                if let message {
                    Text(message).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
                }
                actions()
            }
            // Without full height, a long hint or button can end in “…”.
            .fixedSize(horizontal: false, vertical: true)
            .padding(.top, 12)
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 12)
        .announces(message)
    }
}

/// Words fade out over the button while some are still below it. The page ends with the fade's height, so its last line never fades.
struct FadingScroll<Content: View>: View {
    var minHeight: CGFloat?
    @ViewBuilder let content: () -> Content
    @State private var more = false

    var body: some View {
        let (fade, ground) = (CGFloat(28), Color(.systemGroupedBackground))
        ScrollView {
            content()
                .padding(.bottom, fade)
                .frame(maxWidth: .infinity, minHeight: minHeight)
                .onGeometryChange(for: Bool.self) { page in
                    page.bounds(of: .scrollView).map { page.size.height - $0.maxY > fade } ?? false
                } action: { more = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .overlay(alignment: .bottom) {
            LinearGradient(colors: [ground.opacity(0), ground], startPoint: .top, endPoint: .bottom)
                .frame(height: fade)
                .allowsHitTesting(false)
                .opacity(more ? 1 : 0)
        }
    }
}

extension OnboardingPage where Actions == EmptyView {
    init(symbol: String, tint: Color, title: String, detail: String, progress: OnboardingStep?, fromHealth: Bool, message: String?,
         @ViewBuilder content: @escaping () -> Content) {
        self.init(symbol: symbol, tint: tint, title: title, detail: detail, progress: progress, fromHealth: fromHealth, message: message,
                  content: content, actions: { EmptyView() })
    }
}
