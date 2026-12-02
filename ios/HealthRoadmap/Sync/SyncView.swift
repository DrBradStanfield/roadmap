import AuthenticationServices
import SwiftUI

/// The Sync screen (US-25 AC11e), opened from My health's Sync button: what sync does,
/// where the record is, its state in plain words, Connect Dropbox or Google
/// Drive, Sync now, Switch to another cloud, and Disconnect. Every action is CloudSync's; this view only
/// draws and asks.
struct SyncView: View {
    let sync: CloudSync
    @Environment(\.dismiss) private var dismiss
    /// The switch rows' sign-in, read here: this view stays while they go (US-25 AC11n).
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var message: String?
    /// Disconnect, asked in the list (US-25 AC35).
    @State private var ask = DisconnectAsk.idle

    var body: some View {
        NavigationStack {
            List {
                Section {
                    SyncStatusCard(status: sync.status, provider: sync.provider)
                }
                if let provider = sync.provider {
                    connected(provider)
                } else {
                    connect
                }
            }
            .navigationTitle("Sync")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .messageAlert("Sync", $message)
            .onChange(of: sync.provider) { _, connected in send(.providerChanged(connected)) }
            .animation(.snappy, value: sync.status)
        }
    }

    // MARK: Not connected

    @ViewBuilder
    private var connect: some View {
        Section("What sync does") {
            SyncDiagram()
            Text("Sync keeps your record in your own Dropbox or Google Drive. The website and a new phone open the same file. Dr Brad's server never sees it.")
        }
        Section {
            ForEach(CloudProvider.allCases) { provider in
                ConnectCloudButton(sync: sync, provider: provider, message: $message, connected: {}) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Connect \(provider.label)")
                        Text(provider.isConfigured ? "Saves to \(provider.folder)" : "Not set up in this version of the app yet")
                            .font(.footnote)
                            .foregroundStyle(Color.secondary)
                    }
                }
            }
        } footer: {
            Text("You sign in on Dropbox's or Google's own page. The app sees only its own folder there. To add a lab report from Dropbox or Google Drive, tap + and choose Files.")
        }
    }

    // MARK: Connected

    @ViewBuilder
    private func connected(_ provider: CloudProvider) -> some View {
        Section {
            LabeledContent("Connected to", value: sync.accountEmail ?? provider.label)
            LabeledContent("Folder", value: provider.folder)
        } footer: {
            Text("The website and your other devices use this same file. Dr Brad's server never sees it.")
        }

        Section {
            if case .problem(let problem) = sync.status, problem.kind == .signIn {
                ConnectCloudButton(sync: sync, provider: provider, message: $message, connected: {}) {
                    Label("Sign in to \(provider.label) again", systemImage: "person.badge.key")
                }
                .disabled(ask.working)
            }
            Button {
                Task { await sync.syncNow() }
            } label: {
                Label("Sync now", systemImage: "arrow.triangle.2.circlepath")
            }
            .disabled(sync.status == .connecting || sync.status == .saving || ask.working)
        } footer: {
            Text("The app reads \(provider.label) when it opens, when you come back to it, and every minute while it is on screen. Changes made on the website appear here on their own.")
        }

        Section {
            // One step to another cloud (US-25 AC11n); off while Disconnect asks (US-25 AC35).
            ForEach(SwitchCloudRow.targets(from: provider)) { SwitchCloudRow(sync: sync, provider: $0, authenticate: webAuthenticationSession.signIn, message: $message) }
                .disabled(ask != .idle)
            DisconnectRow(ask: ask, provider: provider, disabled: sync.eraseRunning() || sync.status == .disconnecting,
                          disconnect: { press(provider) }, cancel: { send(.cancelled) })
        }
    }

    // MARK: Actions

    private func send(_ event: DisconnectAsk.Event) {
        ask = DisconnectAsk.transition(ask, event)
    }

    /// Disconnect, from the row at rest or from its question.
    private func press(_ provider: CloudProvider) {
        if ask == .confirm(provider) || ask == .notErased(provider) { confirm(provider) } else { tap(provider) }
    }

    /// The tap asks the engine first; its answer picks the ordinary confirm or the question.
    private func tap(_ provider: CloudProvider) {
        send(.tapped(provider))
        guard ask == .checking(provider) else { return }
        Task {
            let held = await sync.eraseHeld()
            send(.answered(held, connected: sync.provider))
        }
    }

    /// The yes: the state says where it goes and whether it is acknowledged (`DisconnectAsk.press`).
    private func confirm(_ provider: CloudProvider) {
        guard let press = DisconnectAsk.press(ask), press.next == .closing(provider) else { return }
        ask = press.next
        Task {
            let outcome = await sync.disconnectOutcome(acknowledging: press.acknowledging)
            send(.ended(outcome))
            switch outcome {
            // Refused, not unreachable (re-check N3). `unreachable` is a switch's stop only (AC11n).
            // `eraseRefused` is the question, already in the row.
            case .done(copied: true), .refused, .unreachable, .eraseRefused: break
            case .done(copied: false):
                message = "\(provider.label) could not be reached, so changes made on other devices since the last sync are not on this iPhone. Everything saved on this iPhone is kept."
            case .failed: message = SyncStatusText.disconnectFailed(provider)
            case .eraseUnsent: message = EraseText.unsent(provider)
            }
        }
    }
}

/// The Disconnect row (US-25 AC35): it shows `ask`, never a request to present something. At
/// rest the button (with a progress indicator while working); on a question, its words and buttons.
struct DisconnectRow: View {
    let ask: DisconnectAsk
    let provider: CloudProvider
    let disabled: Bool
    let disconnect: () -> Void
    let cancel: () -> Void
    /// VoiceOver moves to the question when the row becomes one.
    @AccessibilityFocusState private var questionFocused: Bool

    var body: some View {
        switch ask {
        case .confirm(let asked) where asked == provider:
            question("Disconnect from \(provider.label)?", detail: "Your record stays in \(provider.label). This iPhone keeps a copy and saves only here from now on.")
        case .notErased(let asked) where asked == provider:
            question(EraseText.notErased(provider), detail: nil)
        default:
            Button(role: .destructive, action: disconnect) {
                HStack { Text("Disconnect from \(provider.label)"); Spacer(); if ask.working { ProgressView() } }
            }
            .disabled(disabled || ask.working)
        }
    }

    private func question(_ title: String, detail: String?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.headline)
                .accessibilityFocused($questionFocused)
            if let detail {
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            // Side by side while they fit; stacked at large text, so neither word breaks.
            ViewThatFits(in: .horizontal) {
                HStack { cancelButton; Spacer(); disconnectButton }
                VStack(alignment: .leading, spacing: 12) { cancelButton; disconnectButton }
            }
            // Two buttons in one list row: each takes only its own taps.
            .buttonStyle(.borderless)
        }
        .padding(.vertical, 4)
        .onAppear { questionFocused = true }
    }

    private var cancelButton: some View { Button("Cancel", role: .cancel, action: cancel) }
    private var disconnectButton: some View { Button("Disconnect", role: .destructive, action: disconnect).disabled(disabled) }
}

/// Disconnect on the Sync screen (US-25 AC35): the tap asks the engine, then the row becomes the
/// confirm, or the question when the provider refused an erase made here. Changed only by `transition`.
enum DisconnectAsk: Equatable {
    case idle
    case checking(CloudProvider) // the engine is asked
    case confirm(CloudProvider)
    case notErased(CloudProvider)
    case closing(CloudProvider) // the Disconnect runs

    enum Event: Equatable {
        case tapped(CloudProvider)
        /// The engine's answer, and the cloud connected when it came.
        case answered(HealthEngine.EraseHeld?, connected: CloudProvider?)
        case confirmed
        case cancelled
        case ended(CloudSync.DisconnectOutcome)
        case providerChanged(CloudProvider?)
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        // The connected cloud changed: nothing asked for the old one stays.
        case (_, .providerChanged(let connected)) where state.provider != nil && state.provider != connected: .idle
        case (.idle, .tapped(let provider)): .checking(provider)
        // An answer for a cloud no longer connected shows nothing.
        case (.checking(let provider), .answered(_, let connected)) where connected != provider: .idle
        case (.checking(let provider), .answered(let held, _)): held == .definite ? .notErased(provider) : .confirm(provider)
        case (_, .confirmed): press(state)?.next ?? state
        case (.confirm, .cancelled), (.notErased, .cancelled): .idle
        // The engine's answer turned while the Disconnect ran: the question, with no second ask.
        case (.closing(let provider), .ended(.eraseRefused)): .notErased(provider)
        case (.closing, .ended): .idle
        default: state
        }
    }

    /// The engine is asked or the Disconnect runs: neither at rest nor a question.
    var working: Bool { self != .idle && Self.press(self) == nil }

    /// The question's Disconnect: the next state, and whether it is acknowledged
    /// (`disconnectOutcome(acknowledging:)`, true from the question). Nil when the row asks nothing.
    static func press(_ state: Self) -> (next: Self, acknowledging: Bool)? {
        switch state {
        case .confirm(let provider): (.closing(provider), false)
        case .notErased(let provider): (.closing(provider), true)
        case .idle, .checking, .closing: nil
        }
    }

    /// The cloud the ask is for; nil at rest.
    var provider: CloudProvider? {
        switch self {
        case .idle: nil
        case .checking(let provider), .confirm(let provider), .notErased(let provider), .closing(let provider): provider
        }
    }
}

/// The status at the top of Sync: an icon, a headline and a sentence.
private struct SyncStatusCard: View {
    let status: CloudSync.Status
    let provider: CloudProvider?

    var body: some View {
        HStack(spacing: 16) {
            Image(systemName: SyncStatusText.symbol(status, provider: provider))
                .font(.title)
                .foregroundStyle(tint)
                .frame(width: 52, height: 52)
                .background(tint.opacity(0.15), in: Circle())
                .symbolEffect(.pulse, isActive: busy)
                .contentTransition(.symbolEffect(.replace))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(SyncStatusText.headline(status, provider: provider))
                    .font(.headline)
                if case .synced(let when) = status {
                    TimelineView(.periodic(from: .now, by: 30)) { _ in
                        Text("Last synced \(when.formatted(.relative(presentation: .named)))")
                    }
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                }
                if let detail = SyncStatusText.detail(status, provider: provider) {
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }

    private var busy: Bool {
        status == .connecting || status == .saving
    }

    private var tint: Color {
        guard provider != nil else { return .secondary }
        return switch status {
        case .synced: .green
        case .problem: .orange
        default: .accentColor
        }
    }
}
