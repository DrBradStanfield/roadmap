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
    /// Disconnect and the switch rows, asked in the list (US-25 AC35, AC36).
    @State private var ask = DisconnectAsk.idle
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        NavigationStack {
            ScrollViewReader { list in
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
                // A question that opens below the fold is scrolled fully into view (US-25 AC36).
                .onChange(of: ask.question) { _, row in
                    guard let row else { return }
                    withAnimation(reduceMotion ? nil : .default) { list.scrollTo(row, anchor: .bottom) }
                }
                .animation(.snappy, value: sync.status)
            }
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
            // One step to another cloud (US-25 AC11n), sharing Disconnect's ask (AC36): each is
            // off while the other asks or runs.
            ForEach(SwitchCloudRow.targets(from: provider)) { target in
                SwitchCloudRow(sync: sync, provider: target, authenticate: webAuthenticationSession.signIn, message: $message, shared: $ask)
                    .id(DisconnectAsk.Purpose.switchTo(target))
            }
            DisconnectRow(ask: ask, provider: provider, disabled: sync.eraseRunning() || sync.status == .disconnecting,
                          disconnect: { press(provider) }, cancel: { send(.cancelled) })
                .id(DisconnectAsk.Purpose.disconnect)
        }
    }

    // MARK: Actions

    private func send(_ event: DisconnectAsk.Event) {
        ask = DisconnectAsk.transition(ask, event)
    }

    /// Disconnect, from the row at rest or from its question: the state says what the press does
    /// (`DisconnectAsk.step`). At rest the engine is asked, and its answer picks the ordinary
    /// confirm or the question.
    private func press(_ provider: CloudProvider) {
        switch DisconnectAsk.step(ask, connected: provider, for: .disconnect) {
        case .ask:
            send(.tapped(provider))
            Task {
                let held = await sync.eraseHeld()
                send(.answered(held, connected: sync.provider))
            }
        case .run(let acknowledging): confirm(provider, acknowledging: acknowledging)
        case .nothing: break
        }
    }

    /// The yes, acknowledged from the question.
    private func confirm(_ provider: CloudProvider, acknowledging: Bool) {
        send(.confirmed)
        Task {
            let outcome = await sync.disconnectOutcome(acknowledging: acknowledging)
            send(.ended(outcome, from: provider))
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

    var body: some View {
        switch ask {
        case .confirm(let asked, .disconnect) where asked == provider:
            AskQuestion(title: "Disconnect from \(provider.label)?", detail: "Your record stays in \(provider.label). This iPhone keeps a copy and saves only here from now on.",
                        yes: "Disconnect", role: .destructive, disabled: disabled, onYes: disconnect, onCancel: cancel)
        case .notErased(let asked, .disconnect) where asked == provider:
            AskQuestion(title: EraseText.notErased(provider), detail: nil, yes: "Disconnect", role: .destructive, disabled: disabled, onYes: disconnect, onCancel: cancel)
        default:
            // Off unless the ask is at rest: a switch's ask or run turns it off too (AC36).
            Button(role: .destructive, action: disconnect) {
                HStack { Text("Disconnect from \(provider.label)"); Spacer(); if ask.working && ask.purpose == .disconnect { ProgressView() } }
            }
            .disabled(disabled || ask != .idle)
        }
    }
}

/// A row's question in the list (US-25 AC35, AC36): its words and the app's own "Cancel" and yes.
struct AskQuestion: View {
    let title: String
    let detail: String?
    let yes: String
    let role: ButtonRole?
    let disabled: Bool
    let onYes: () -> Void
    let onCancel: () -> Void
    /// VoiceOver moves to the question when the row becomes one.
    @AccessibilityFocusState private var questionFocused: Bool

    var body: some View {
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
                HStack { cancelButton; Spacer(); yesButton(stacked: false) }
                VStack(alignment: .leading, spacing: 12) { cancelButton; yesButton(stacked: true) }
            }
            // Two buttons in one list row: each takes only its own taps.
            .buttonStyle(.borderless)
        }
        .padding(.vertical, 4)
        .onAppear { questionFocused = true }
    }

    private var cancelButton: some View { Button("Cancel", role: .cancel, action: onCancel) }
    /// A label that wraps keeps every line flush left. Stacked, the space to its right is a Spacer
    /// outside the button, so only the drawn label takes a tap.
    @ViewBuilder
    private func yesButton(stacked: Bool) -> some View {
        let button = Button(role: role, action: onYes) { Text(yes).multilineTextAlignment(.leading) }.disabled(disabled)
        if stacked { HStack(spacing: 0) { button; Spacer(minLength: 0) } } else { button }
    }
}

/// Disconnect or a switch on the Sync screen (US-25 AC35, AC36): the tap asks the engine, then the
/// row becomes the confirm, or the question when the provider refused an erase made here. Each case
/// names the connected cloud and what it is for. Changed only by `transition`.
enum DisconnectAsk: Equatable {
    /// What the ask is for: Disconnect, or a switch to the named cloud (AC36).
    enum Purpose: Hashable {
        case disconnect
        case switchTo(CloudProvider)
    }

    case idle
    case checking(CloudProvider, for: Purpose = .disconnect) // the engine is asked
    case confirm(CloudProvider, for: Purpose = .disconnect)
    case notErased(CloudProvider, for: Purpose = .disconnect)
    case closing(CloudProvider, for: Purpose = .disconnect) // the Disconnect or the switch runs

    enum Event: Equatable {
        case tapped(CloudProvider, for: Purpose = .disconnect)
        /// The engine's answer, and the cloud connected when it came.
        case answered(HealthEngine.EraseHeld?, connected: CloudProvider?)
        case confirmed
        case cancelled
        /// What the Disconnect or switch run from `from` for `for` did. It ends only that run's own
        /// closing, so a switch finishing late never resets an ask opened since (AC36).
        case ended(CloudSync.DisconnectOutcome, from: CloudProvider, for: Purpose = .disconnect)
        case providerChanged(CloudProvider?)
    }

    /// What a press on the row for `purpose` does, from this state (US-25 AC36).
    enum Step: Equatable {
        /// Ask the engine: only from rest, so a second tap starts no second ask.
        case ask
        /// Run the Disconnect or switch, acknowledged from the question.
        case run(acknowledging: Bool)
        case nothing
    }

    static func step(_ state: Self, connected: CloudProvider?, for purpose: Purpose) -> Step {
        guard let connected else { return .nothing }
        if let press = press(state), press.next == .closing(connected, for: purpose) { return .run(acknowledging: press.acknowledging) }
        return state == .idle ? .ask : .nothing
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        // The connected cloud changed: nothing asked for the old one stays.
        case (_, .providerChanged(let connected)) where state.provider != nil && state.provider != connected: .idle
        case (.idle, .tapped(let provider, let purpose)): .checking(provider, for: purpose)
        // An answer for a cloud no longer connected shows nothing.
        case (.checking(let provider, _), .answered(_, let connected)) where connected != provider: .idle
        case (.checking(let provider, let purpose), .answered(let held, _)):
            held == .definite ? .notErased(provider, for: purpose) : .confirm(provider, for: purpose)
        case (_, .confirmed): press(state)?.next ?? state
        case (.confirm, .cancelled), (.notErased, .cancelled): .idle
        // The engine's answer turned while the Disconnect or switch ran: the question, with no second ask.
        case (.closing(let provider, let purpose), .ended(let outcome, let from, let ended)) where from == provider && ended == purpose:
            outcome == .eraseRefused ? .notErased(provider, for: purpose) : .idle
        default: state
        }
    }

    /// The engine is asked or the Disconnect runs: neither at rest nor a question.
    var working: Bool { self != .idle && Self.press(self) == nil }

    /// The question's Disconnect: the next state, and whether it is acknowledged
    /// (`disconnectOutcome(acknowledging:)`, true from the question). Nil when the row asks nothing.
    static func press(_ state: Self) -> (next: Self, acknowledging: Bool)? {
        switch state {
        case .confirm(let provider, let purpose): (.closing(provider, for: purpose), false)
        case .notErased(let provider, let purpose): (.closing(provider, for: purpose), true)
        case .idle, .checking, .closing: nil
        }
    }

    /// The cloud the ask is for; nil at rest.
    var provider: CloudProvider? {
        switch self {
        case .idle: nil
        case .checking(let provider, _), .confirm(let provider, _), .notErased(let provider, _), .closing(let provider, _): provider
        }
    }

    /// What the ask is for; nil at rest.
    var purpose: Purpose? {
        switch self {
        case .idle: nil
        case .checking(_, let purpose), .confirm(_, let purpose), .notErased(_, let purpose), .closing(_, let purpose): purpose
        }
    }

    /// The row showing a question, which Sync scrolls into view; nil when none does.
    var question: Purpose? { Self.press(self) == nil ? nil : purpose }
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
