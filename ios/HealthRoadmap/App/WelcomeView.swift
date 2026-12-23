import AuthenticationServices
import SwiftUI

/// Education disclaimer stays above both buttons (App Review 1.4.1).
struct WelcomeView: View {
    let sync: CloudSync?
    let start: () -> Void
    var connected: () -> Void = {}
    var regionUnits: @MainActor () async -> String? = { nil }
    @State private var shown = false
    /// Keep the sheet and connect error here since the row can hide mid-sign-in.
    @State private var cloudSheet = WelcomeConnect.Sheet.closed
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Read sign-in here because this view stays while the sheet drops the switch rows.
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession

    /// Unknown until measured so the first frame shows the words, never a cut story.
    @State private var storyNeeds = CGSize(width: CGFloat.infinity, height: .infinity)
    @State private var width = CGFloat.zero

    private var showsStory: Bool {
        storyNeeds.width <= width && storyNeeds.height <= WelcomeStory.height
    }

    private var phase: WelcomeConnect.Phase {
        guard let sync else { return .choosing }
        return WelcomeConnect.phase(provider: sync.provider, status: sync.status, recordOpen: sync.recordOpen)
    }

    var body: some View {
        VStack(spacing: 0) {
            if showsStory {
                Spacer(minLength: 12)
                heading
                Spacer(minLength: 16)
                WelcomeStory(regionUnits: regionUnits)
                    .opacity(shown ? 1 : 0)
                    .offset(y: shown || reduceMotion ? 0 : 20)
                Spacer(minLength: 16)
                disclaimer
            } else {
                ScrollView {
                    VStack(spacing: 16) {
                        heading
                        Text(WelcomeStory.summary).font(.body).multilineTextAlignment(.center)
                            .opacity(shown ? 1 : 0)
                        disclaimer
                    }
                    .padding(.top, 12)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
            Button("Get started") { apply(.getStarted) }
            .buttonStyle(.accent)
            .padding(.top, 16)
            .accessibilityIdentifier("welcome.start")
            if sync != nil {
                Button("I already use Health Roadmap") { apply(.existing) }
                    .padding(.top, 10)
                    .accessibilityIdentifier("welcome.existing")
            }
        }
        .background(alignment: .topLeading) {
            WelcomeStory.needs.hidden().onGeometryChange(for: CGSize.self) { $0.size } action: { storyNeeds = $0 }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onChange(of: phase) { apply(.phaseChanged) }
        .sheet(isPresented: Binding(get: { cloudSheet.isShown }, set: { if !$0 { send(.close) } })) {
            if let sync { cloudChooser(sync) }
        }
        .padding(.horizontal, 28)
        .padding(.bottom, 12)
        .onAppear {
            withAnimation(.spring(duration: 0.8, bounce: 0.35)) { shown = true }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: shown && !reduceMotion)
    }

    private var heading: some View {
        VStack(spacing: 0) {
            hero
                .scaleEffect(shown || reduceMotion ? 1 : 0.6)
                .opacity(shown ? 1 : 0)
            Text("Your health roadmap")
                .font(.largeTitle.bold())
                .multilineTextAlignment(.center)
                .padding(.top, 20)
            Text("By Dr Brad Stanfield")
                .font(.headline)
                .foregroundStyle(.secondary)
                .padding(.top, 4)
        }
    }

    private var disclaimer: some View {
        Text(EducationNote.text)
            .font(.footnote)
            .foregroundStyle(.secondary)
            .multilineTextAlignment(.center)
    }

    private var hero: some View {
        LogoMark(bounce: shown && !reduceMotion)
            .accessibilityHidden(true)
    }

    private func cloudChooser(_ sync: CloudSync) -> some View {
        NavigationStack {
            List {
                Section { SyncDiagram() }
                if WelcomeConnect.showsConnect(phase) {
                    Section {
                        ForEach(CloudProvider.allCases) { provider in
                            // Only the phase change should advance the flow. Leave the button callback empty.
                            ConnectCloudButton(sync: sync, provider: provider, message: connectMessage, connected: {}) {
                                Label("Connect \(provider.label)", systemImage: provider == .dropbox ? "shippingbox" : "externaldrive")
                            }
                        }
                    } footer: {
                        Text("Choose the cloud you connected on the website. Your record comes in from there, ready to use.")
                    }
                }
                switch phase {
                case .opening: busy("Opening your record")
                case .disconnecting: busy("Disconnecting…")
                case .failed(let problem):
                    if let provider = sync.provider {
                        let failure = WelcomeConnect.failure(problem, provider: provider)
                        Section {
                            Text(failure.words).foregroundStyle(.secondary)
                            if failure.offersTryAgain { Button("Try again") { apply(.tryAgain) } }
                        }
                    }
                case .choosing, .opened:
                    EmptyView()
                }
                if WelcomeConnect.showsRecovery(phase), let provider = sync.provider {
                    Section {
                        ConnectCloudButton(sync: sync, provider: provider, message: connectMessage, connected: {}) {
                            Label("Sign in to \(provider.label) again", systemImage: "person.badge.key")
                        }
                        ForEach(SwitchCloudRow.targets(from: provider)) { SwitchCloudRow(sync: sync, provider: $0, authenticate: webAuthenticationSession.signIn, message: connectMessage) }
                    }
                }
            }
            .messageAlert("Your record", connectMessage)
            .navigationTitle("Your record")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { send(.close) } }
            }
        }
        .partSheetDetents([.medium])
    }

    private func busy(_ words: LocalizedStringKey) -> some View {
        Section {
            HStack {
                ProgressView()
                Text(words).foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(words)
        }
    }

    /// Wait for the connected cloud's record before asking questions.
    /// Answers on the empty phone record would later win the merge.
    private func apply(_ event: WelcomeConnect.Event) { send(.flow(event)) }

    private func send(_ event: WelcomeConnect.SheetEvent) {
        let next = WelcomeConnect.transition(cloudSheet, event, phase: phase)
        cloudSheet = next.sheet
        switch next.effect {
        case .start: start()
        case .connected: connected()
        case .open: openRecord()
        case .nothing: break
        }
    }

    private var connectMessage: Binding<String?> {
        Binding(get: { cloudSheet.message }, set: { send(.message($0)) })
    }

    /// An open already running is joined.
    private func openRecord() {
        guard let sync else { return }
        Task { await sync.foreground() }
    }
}

#Preview { WelcomeView(sync: nil, start: {}) }
