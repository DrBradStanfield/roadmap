import AuthenticationServices
import SwiftUI

struct SwitchCloudRow: View {
    let sync: CloudSync
    let provider: CloudProvider
    /// Read the session on a screen that stays up. Disconnect can remove this row during sign-in.
    let authenticate: OAuthClient.Authenticate
    /// The screen must own the alert. This row can disappear during the switch.
    @Binding var message: String?
    /// Share with Disconnect so each disables the other while asking. Nil on the welcome sheet.
    var shared: Binding<DisconnectAsk>? = nil
    @State private var own = DisconnectAsk.idle

    static func targets(from current: CloudProvider) -> [CloudProvider] {
        CloudProvider.allCases.filter { $0 != current && $0.isConfigured }
    }

    private var ask: DisconnectAsk { shared?.wrappedValue ?? own }
    private var purpose: DisconnectAsk.Purpose { .switchTo(provider) }
    private var off: Bool { sync.eraseRunning() || sync.status == .disconnecting }

    var body: some View {
        row.onChange(of: sync.provider) { _, connected in send(.providerChanged(connected)) }
    }

    @ViewBuilder
    private var row: some View {
        switch ask {
        case .confirm(let from, let asked) where asked == purpose:
            AskQuestion(title: SyncStatusText.switchRow(provider) + "?",
                        detail: SyncStatusText.switchMessage(from: from, to: provider, recordOpen: sync.recordOpen),
                        yes: SyncStatusText.switchRow(provider), role: nil, disabled: off, onYes: press, onCancel: { send(.cancelled) })
        case .notErased(let from, let asked) where asked == purpose:
            AskQuestion(title: EraseText.notErasedSwitch(from), detail: nil, yes: "Switch", role: .destructive,
                        disabled: off, onYes: press, onCancel: { send(.cancelled) })
        default:
            Button(action: press) {
                HStack { Text(SyncStatusText.switchRow(provider)); Spacer(); if ask.working && ask.purpose == purpose { ProgressView() } }
            }
            .disabled(off || ask != .idle)
        }
    }

    private func send(_ event: DisconnectAsk.Event) {
        let next = DisconnectAsk.transition(ask, event)
        if let shared { shared.wrappedValue = next } else { own = next }
    }

    private func press() {
        guard let current = sync.provider else { return }
        switch DisconnectAsk.step(ask, connected: current, for: purpose) {
        case .ask:
            send(.tapped(current, for: purpose))
            Task {
                let held = await sync.eraseHeld()
                send(.answered(held, connected: sync.provider))
            }
        case .run(let acknowledging):
            send(.confirmed)
            Task { await switchCloud(from: current, acknowledging: acknowledging) }
        case .nothing: break
        }
    }

    private func switchCloud(from current: CloudProvider, acknowledging: Bool) async {
        do {
            let outcome = try await sync.switchTo(provider, acknowledging: acknowledging, authenticate: authenticate)
            // Even if sign-in fails, Disconnect has already finished.
            let closed: CloudSync.DisconnectOutcome = if case .stopped(let closed) = outcome { closed } else { .done(copied: true) }
            send(.ended(closed, from: current, for: purpose))
            message = SyncStatusText.switchEnded(outcome, from: current, to: provider, connected: sync.provider)
        } catch {
            send(.ended(.refused, from: current, for: purpose))
            message = error.localizedDescription
        }
    }
}

extension WebAuthenticationSession {
    var signIn: OAuthClient.Authenticate {
        { url, scheme in
            // iOS first asks whether the app may use the cloud's site to sign in.
            try await SwitcherCover.shared.expectingPrompt { try await authenticate(using: url, callbackURLScheme: scheme) }
        }
    }
}
