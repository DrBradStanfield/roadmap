import SwiftUI
import UIKit

/// The Apple Health card in Sleep and in Fitness, shown only while their readings cannot show: before Apple's
/// sheet, Continue runs the app's one Health connect (`AppleHealthSync.connect`), and Apple's sheet follows;
/// after a "Don't Allow" or with an empty Health, Open Settings (US-56 AC5b, AC5c). Both run through
/// `LiveReconnectRow.action` and its title, the one rule for this button.
/// No "Not now": a person who does not want to share says so in Apple's sheet. Its own words name the place's
/// readings; the rest are the app's existing words.
struct HealthConnectCard: View {
    /// What the card offers: Apple's sheet, or Settings.
    enum Mode: Equatable { case ask, settings }

    /// The button's work: idle, or running the connect or Settings it began under. Disabled while it runs.
    enum Tap: Equatable { case idle, running(Mode) }
    enum TapEvent { case tapped(Mode), finished }

    /// A tap starts work only when none runs; its end frees the button.
    static func transition(_ tap: Tap, _ event: TapEvent) -> Tap {
        switch (tap, event) {
        case (.idle, .tapped(let mode)): .running(mode)
        case (.running, .tapped): tap
        case (_, .finished): .idle
        }
    }

    /// The card for a place, from what the place's cards show and Health's access; nil when the readings can
    /// show, or nothing is known yet. Fitness's old Turn On and Open Settings rows become this card.
    static func mode(shown: LiveShown, access: LiveAccess, canConnect: Bool) -> Mode? {
        switch shown {
        case .cards: return nil
        case .turnOn: return canConnect ? .ask : nil
        case .reconnect: return .settings
        case .nothing:
            switch access {
            case .needsAccess: return canConnect ? .ask : nil
            case .read(let cards) where cards.isEmpty: return .settings
            case .unknown, .granted, .read: return nil
            }
        }
    }

    /// This place's card now; nil without live Health.
    @MainActor static func mode(shown: LiveShown, live: LiveHealth?, health: AppleHealthSync?) -> Mode? {
        guard let live, live.available else { return nil }
        return mode(shown: shown, access: live.access, canConnect: health != nil)
    }

    /// The line under the title, by place (drafts for Brad).
    static func line(sleep: Bool) -> String {
        sleep ? "See your nightly sleep here, from Apple Health."
              : "See your resting heart rate, VO2 max and steps here, from Apple Health."
    }

    let live: LiveHealth
    let mode: Mode
    /// Sleep's card, else Fitness's.
    let sleep: Bool
    @Environment(AppleHealthSync.self) private var health: AppleHealthSync?
    @Environment(\.openURL) private var openURL
    /// Changed only through `transition`.
    @State private var tapState = Tap.idle
    @ScaledMetric(relativeTo: .body) private var square = 40.0

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "heart.fill")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(.white)
                    .frame(width: square, height: square)
                    .background(Color.pink.gradient, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Connect Apple Health").font(.headline)
                    Text(Self.line(sleep: sleep))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .accessibilityElement(children: .combine)
            if mode == .ask {
                Label(OnboardingView.appleAsksNextWords, systemImage: "hand.tap.fill")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button(action: tap) {
                Text(mode == .ask ? "Continue" : LiveReconnectRow.title(turnOn: false))
                    .font(.body.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 32)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(tapState != .idle)
            if mode == .settings {
                Text(LiveFooter.healthSettings)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 8)
    }

    /// Continue runs the connect. Open Settings checks afresh (`LiveReconnectRow.action`): iOS shows its sheet
    /// once, so while it would still show, the same tap shows it; answered or unknown, Settings opens.
    private func tap() {
        let next = Self.transition(tapState, .tapped(mode))
        guard next != tapState, case .running(let running) = next else { return }
        tapState = next
        Task {
            switch await LiveReconnectRow.action(turnOn: running == .ask, due: { try await live.store.needsRequest() }) {
            case .connect: await health?.connect()
            case .settings: if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
            }
            tapState = Self.transition(tapState, .finished)
        }
    }
}
