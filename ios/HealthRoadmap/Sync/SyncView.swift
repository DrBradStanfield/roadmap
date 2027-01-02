import AuthenticationServices
import SwiftUI

struct SyncView: View {
    let sync: CloudSync
    @Environment(\.dismiss) private var dismiss
    /// Read the switch rows' sign-in here. This view stays while the rows go.
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var message: String?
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
                .doneToolbar(dismiss, word: "Done")
                .messageAlert("Sync", $message)
                .onChange(of: sync.provider) { _, connected in send(.providerChanged(connected)) }
                .onChange(of: ask.question) { _, row in
                    guard let row else { return }
                    withAnimation(reduceMotion ? nil : .default) { list.scrollTo(row, anchor: .bottom) }
                }
                .animation(.snappy, value: sync.status)
            }
        }
    }


    @ViewBuilder
    private var connect: some View {
        Section("What sync does") {
            SyncDiagram()
            Text("Sync keeps your record in your own Dropbox or Google Drive. The website and a new phone open the same file. Dr Brad's server never sees it. The copy on this iPhone is left out of its backups.")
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
            Text("You sign in on Dropbox's or Google's own page. The app sees only its own folder there. To add a lab report from Dropbox or Google Drive, tap Upload labs and choose Files.")
        }
    }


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
            // Disconnect and switching must each stay off while the other asks or runs.
            ForEach(SwitchCloudRow.targets(from: provider)) { target in
                SwitchCloudRow(sync: sync, provider: target, authenticate: webAuthenticationSession.signIn, message: $message, shared: $ask)
                    .id(DisconnectAsk.Purpose.switchTo(target))
            }
            DisconnectRow(ask: ask, provider: provider, disabled: sync.eraseRunning() || sync.status == .disconnecting,
                          disconnect: { press(provider) }, cancel: { send(.cancelled) })
                .id(DisconnectAsk.Purpose.disconnect)
        }
    }


    private func send(_ event: DisconnectAsk.Event) {
        ask = DisconnectAsk.transition(ask, event)
    }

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

    private func confirm(_ provider: CloudProvider, acknowledging: Bool) {
        send(.confirmed)
        Task {
            let outcome = await sync.disconnectOutcome(acknowledging: acknowledging)
            send(.ended(outcome, from: provider))
            switch outcome {
            // Only a switch can stop with `unreachable`.
            // `eraseRefused` is the question already in the row.
            case .done(copied: true), .refused, .unreachable, .eraseRefused: break
            case .done(copied: false):
                message = "\(provider.label) could not be reached, so changes made on other devices since the last sync are not on this iPhone. Everything saved on this iPhone is kept."
            case .failed: message = SyncStatusText.disconnectFailed(provider)
            case .eraseUnsent: message = EraseText.unsent(provider)
            }
        }
    }
}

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
            Button(role: .destructive, action: disconnect) {
                HStack { Text("Disconnect from \(provider.label)"); Spacer(); if ask.working && ask.purpose == .disconnect { ProgressView() } }
            }
            .disabled(disabled || ask != .idle)
        }
    }
}

struct AskQuestion: View {
    let title: String
    let detail: String?
    let yes: String
    let role: ButtonRole?
    let disabled: Bool
    let onYes: () -> Void
    let onCancel: () -> Void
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
            ViewThatFits(in: .horizontal) {
                HStack { cancelButton; Spacer(); yesButton(stacked: false) }
                VStack(alignment: .leading, spacing: 12) { cancelButton; yesButton(stacked: true) }
            }
            // Each button in the list row must take only its own taps.
            .buttonStyle(.borderless)
        }
        .padding(.vertical, 4)
        .onAppear { questionFocused = true }
    }

    private var cancelButton: some View { Button("Cancel", role: .cancel, action: onCancel) }
    @ViewBuilder
    private func yesButton(stacked: Bool) -> some View {
        let button = Button(role: role, action: onYes) { Text(yes).multilineTextAlignment(.leading) }.disabled(disabled)
        if stacked { HStack(spacing: 0) { button; Spacer(minLength: 0) } } else { button }
    }
}

/// The provider is the connected cloud. Change state only through `transition`.
enum DisconnectAsk: Equatable {
    enum Purpose: Hashable {
        case disconnect
        case switchTo(CloudProvider)
    }

    case idle
    case checking(CloudProvider, for: Purpose = .disconnect)
    case confirm(CloudProvider, for: Purpose = .disconnect)
    case notErased(CloudProvider, for: Purpose = .disconnect)
    case closing(CloudProvider, for: Purpose = .disconnect)

    enum Event: Equatable {
        case tapped(CloudProvider, for: Purpose = .disconnect)
        case answered(EraseHeldAnswer?, connected: CloudProvider?)
        case confirmed
        case cancelled
        /// A switch finishing late must never reset an ask opened since.
        case ended(CloudSync.DisconnectOutcome, from: CloudProvider, for: Purpose = .disconnect)
        case providerChanged(CloudProvider?)
    }

    enum Step: Equatable {
        case ask
        /// Acknowledge only a refused erase.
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
        case (_, .providerChanged(let connected)) where state.provider != nil && state.provider != connected: .idle
        case (.idle, .tapped(let provider, let purpose)): .checking(provider, for: purpose)
        case (.checking(let provider, _), .answered(_, let connected)) where connected != provider: .idle
        case (.checking(let provider, let purpose), .answered(let held, _)):
            held == .definite ? .notErased(provider, for: purpose) : .confirm(provider, for: purpose)
        case (_, .confirmed): press(state)?.next ?? state
        case (.confirm, .cancelled), (.notErased, .cancelled): .idle
        case (.closing(let provider, let purpose), .ended(let outcome, let from, let ended)) where from == provider && ended == purpose:
            outcome == .eraseRefused ? .notErased(provider, for: purpose) : .idle
        default: state
        }
    }

    var working: Bool { self != .idle && Self.press(self) == nil }

    static func press(_ state: Self) -> (next: Self, acknowledging: Bool)? {
        switch state {
        case .confirm(let provider, let purpose): (.closing(provider, for: purpose), false)
        case .notErased(let provider, let purpose): (.closing(provider, for: purpose), true)
        case .idle, .checking, .closing: nil
        }
    }

    var provider: CloudProvider? {
        switch self {
        case .idle: nil
        case .checking(let provider, _), .confirm(let provider, _), .notErased(let provider, _), .closing(let provider, _): provider
        }
    }

    var purpose: Purpose? {
        switch self {
        case .idle: nil
        case .checking(_, let purpose), .confirm(_, let purpose), .notErased(_, let purpose), .closing(_, let purpose): purpose
        }
    }

    var question: Purpose? { Self.press(self) == nil ? nil : purpose }
}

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
