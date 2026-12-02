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
    /// Disconnect's one dialog per tap (US-25 AC35).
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
            }
            Button {
                Task { await sync.syncNow() }
            } label: {
                Label("Sync now", systemImage: "arrow.triangle.2.circlepath")
            }
            .disabled(sync.status == .connecting || sync.status == .saving)
        } footer: {
            Text("The app reads \(provider.label) when it opens, when you come back to it, and every minute while it is on screen. Changes made on the website appear here on their own.")
        }

        Section {
            // One step to another cloud (US-25 AC11n).
            ForEach(SwitchCloudRow.targets(from: provider)) { SwitchCloudRow(sync: sync, provider: $0, authenticate: webAuthenticationSession.signIn, message: $message) }
                .disabled(ask.checking)
            Button("Disconnect from \(provider.label)", role: .destructive) { askFirst(provider) }
                .disabled(sync.eraseRunning() || sync.status == .disconnecting || ask.checking)
                .confirmationDialog("Disconnect from \(provider.label)?", isPresented: shown(.confirm), titleVisibility: .visible) {
                    Button("Disconnect", role: .destructive) { Task { await disconnect(provider) } }
                } message: {
                    Text("Your record stays in \(provider.label). This iPhone keeps a copy and saves only here from now on.")
                }
        }
        // In place of the confirm above, never beside it: the ask picks one (US-25 AC35). On the
        // Section, as two dialogs on one view may not both present.
        .confirmationDialog(EraseText.notErased(provider), isPresented: shown(.notErased), titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) { Task { await disconnect(provider, acknowledging: true) } }
        }
    }

    // MARK: Actions

    /// The tap: ask the engine first, then show the dialog its answer picks. A tap while it asks
    /// changes nothing.
    private func askFirst(_ provider: CloudProvider) {
        let next = DisconnectAsk.transition(ask, .tapped(provider))
        guard next != ask else { return }
        ask = next
        Task {
            let held = await sync.eraseHeld()
            ask = DisconnectAsk.transition(ask, .answered(held))
        }
    }

    /// True while `ask` shows that dialog; its dismissal (Cancel, or a button) ends it.
    private func shown(_ dialog: DisconnectAsk.Dialog) -> Binding<Bool> {
        Binding(get: { ask.dialog == dialog }, set: { if !$0 { ask = DisconnectAsk.transition(ask, .dismissed) } })
    }

    private func disconnect(_ provider: CloudProvider, acknowledging: Bool = false) async {
        switch await sync.disconnectOutcome(acknowledging: acknowledging) {
        // Refused, not unreachable (re-check N3). `unreachable` is a switch's stop only (AC11n).
        case .done(copied: true), .refused, .unreachable: break
        case .done(copied: false):
            message = "\(provider.label) could not be reached, so changes made on other devices since the last sync are not on this iPhone. Everything saved on this iPhone is kept."
        case .failed: message = SyncStatusText.disconnectFailed(provider)
        case .eraseUnsent: message = EraseText.unsent(provider)
        // The engine's answer changed after the ask: ask again, so the question shows once
        // two engine calls have run since this dialog began to go.
        case .eraseRefused: askFirst(provider)
        }
    }
}

/// Disconnect's dialog on the Sync screen (US-25 AC35), one per tap: the tap asks the engine,
/// then the ordinary confirm shows, or the question when the provider refused an erase made
/// here. Plain view state, changed only by `transition`.
enum DisconnectAsk: Equatable {
    case idle
    /// The engine is asked; Disconnect and the switch rows are off.
    case checking(CloudProvider)
    case confirm(CloudProvider)
    case notErased(CloudProvider)

    enum Event: Equatable {
        case tapped(CloudProvider)
        case answered(HealthEngine.EraseHeld?)
        /// Cancel, or a button that closed the dialog.
        case dismissed
    }

    enum Dialog { case confirm, notErased }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        case (.idle, .tapped(let provider)): .checking(provider)
        case (.checking(let provider), .answered(let held)): held == .definite ? .notErased(provider) : .confirm(provider)
        case (.confirm, .dismissed), (.notErased, .dismissed): .idle
        default: state
        }
    }

    var checking: Bool {
        if case .checking = self { true } else { false }
    }

    var dialog: Dialog? {
        switch self {
        case .confirm: .confirm
        case .notErased: .notErased
        case .idle, .checking: nil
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
