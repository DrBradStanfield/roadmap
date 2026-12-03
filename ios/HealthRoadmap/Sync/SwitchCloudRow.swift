import AuthenticationServices
import SwiftUI

/// "Switch to <cloud>" (US-25 AC11n): Sync's connected branch and the welcome sheet at failed
/// both draw this row, so there is one switch. The tap asks the engine, then the row becomes the
/// confirm, naming the cloud the record is in, or the not-erased question (AC36); its yes runs
/// `CloudSync.switchTo`. A switch running shows as Sync's "Disconnecting…", then the sign-in
/// sheet, and the row is off while the connection is closing or an erase runs. The sign-in is the
/// screen's (`authenticate`): once the Disconnect ends no cloud is connected, so the screen drops
/// this row while the provider's page is up, and a session the row read would go with it.
struct SwitchCloudRow: View {
    let sync: CloudSync
    let provider: CloudProvider
    /// The screen's own web sign-in, read where it stays on screen through the switch.
    let authenticate: OAuthClient.Authenticate
    /// The screen's alert, as for connect errors: the row can go while the switch runs.
    @Binding var message: String?
    /// Sync's ask, shared with Disconnect so each is off while the other asks (AC36). Nil on the
    /// welcome sheet, which has no Disconnect: the row keeps the same union itself there.
    var shared: Binding<DisconnectAsk>? = nil
    @State private var own = DisconnectAsk.idle

    /// The other configured clouds, which a switch from `current` can go to.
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
            // Off unless the ask is at rest: Disconnect's ask or run turns it off too.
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

    /// The state says what the press does (`DisconnectAsk.step`): at rest the engine is asked; a
    /// question's yes runs the switch, acknowledged from the not-erased question.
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
            // Moved or failed at the sign-in: the Disconnect part was done. `ended` ends only this
            // switch's own run (`DisconnectAsk.transition`).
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
    /// The browser step of a sign-in, run by the screen that read this session.
    var signIn: OAuthClient.Authenticate {
        { url, scheme in try await authenticate(using: url, callbackURLScheme: scheme) }
    }
}
