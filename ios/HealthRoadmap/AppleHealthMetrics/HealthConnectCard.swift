import SwiftUI
import UIKit

struct HealthConnectCard: View {
    enum Mode: Equatable { case ask, settings }

    enum Tap: Equatable { case idle, running(Mode) }
    enum TapEvent { case tapped(Mode), finished }

    static func transition(_ tap: Tap, _ event: TapEvent) -> Tap {
        switch (tap, event) {
        case (.idle, .tapped(let mode)): .running(mode)
        case (.running, .tapped): tap
        case (_, .finished): .idle
        }
    }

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

    @MainActor static func mode(shown: LiveShown, live: LiveHealth?, health: AppleHealthSync?) -> Mode? {
        guard let live, live.available else { return nil }
        return mode(shown: shown, access: live.access, canConnect: health != nil)
    }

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
    // Change tapState only through transition.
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
                    .onAccentLabel()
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

    // iOS asks once per Health permission. Open Settings checks again in case a request is still due.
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
