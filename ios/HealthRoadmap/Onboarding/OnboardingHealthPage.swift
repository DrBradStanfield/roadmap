import SwiftUI

extension OnboardingView {
    /// One button: Continue must open Apple's sheet, where a person can decline sharing (App Review 5.1.1(iv)).
    /// `labResults` means Health Records works on this phone.
    static func healthPage(connecting: Bool, labResults: Bool, allow: @escaping () -> Void) -> some View {
        OnboardingPage(symbol: "heart.fill", tint: .pink, title: "Use your Apple Health data",
             detail: healthDetail(labResults: labResults),
             progress: nil, spread: true) {
            VStack(spacing: 12) {
                HealthFillScene(labResults: labResults)
                Text(liveLine).font(.footnote).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                AppleAsksNext(inPage: true)
            }
        } actions: {
            AppleAsksNext()
            primary(connecting ? "Connecting…" : "Continue", id: "onboarding.allow", action: allow)
                .disabled(connecting)
        }
    }

    /// No app can turn on the switches in Apple's sheet.
    /// At accessibility sizes, a hint above the buttons would push them off an SE.
    private struct AppleAsksNext: View {
        var inPage = false
        @Environment(\.dynamicTypeSize) private var textSize

        var body: some View {
            if textSize.isAccessibilitySize == inPage { hint }
        }

        private var hint: some View {
            Label {
                Text(LocalizedStringKey(OnboardingView.appleAsksNextWords))
            } icon: {
                Image(systemName: "hand.tap.fill").foregroundStyle(Color.accentColor)
            }
            .font(.subheadline)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Color.accentColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .padding(.bottom, 6)
            .accessibilityElement(children: .combine)
        }
    }

    static let appleAsksNextWords = "Next, Apple asks which data to share."
    static func healthDetail(labResults: Bool) -> String {
        let base = "So you type less. Your sex, birth date, height, weight, waist and blood pressure go only into your record, on this iPhone or in your own cloud. Values you add here are saved back to Apple Health."
        return labResults ? "\(base) \(HealthRecordsText.onboarding)" : base
    }
    static let liveLine = "It also shows your resting heart rate, sleep, VO2 max and steps here, never in your record."
}
