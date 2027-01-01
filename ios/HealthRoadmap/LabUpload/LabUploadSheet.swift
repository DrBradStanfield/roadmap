import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

let uploadLabsLabel = "Upload labs"

struct LabUploadSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let engine: HealthEngine
    let store: RecordStore
    /// Opens on the Inbox's files, already read.
    private let review: Inbox.Review?

    @Environment(Inbox.self) private var inbox: Inbox?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.analytics) private var analytics
    @Environment(AppleHealthSync.self) private var health: AppleHealthSync?
    @State private var step: LabUploadFlow.Step
    @State private var pick: Pick?
    @State private var photo: PhotosPickerItem?
    @State private var work: Task<Void, Never>?
    init(engine: HealthEngine, store: RecordStore, review: Inbox.Review? = nil) {
        (self.engine, self.store, self.review) = (engine, store, review)
        _step = State(initialValue: review.map { .shared($0.session) } ?? .choose)
    }

    // Hold Close and swipe-down from the Save tap, even before the saving view appears.
    private var closeHeld: Bool {
        guard case .shared(let shared) = step else { return false }
        if shared.saveClaimed { return true }
        guard case .drawn(let text) = shared.model.state else { return false }
        return shared.page(text)?.closeEnabled == false
    }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(uploadLabsLabel)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button(phoneWords.common.close) { close() }.disabled(closeHeld) }
                    if case .choose = step, AIConsent.labUpload.given {
                        ToolbarItem(placement: .primaryAction) {
                            Menu {
                                Button("Stop sharing", systemImage: "hand.raised", role: .destructive) {
                                    AIConsent.labUpload.withdraw()
                                    inbox?.stopSharing()
                                    send(.restart)
                                }
                            } label: { Image(systemName: "ellipsis.circle") }
                        }
                    }
                }
        }
        .interactiveDismissDisabled(closeHeld)
        .onDisappear { leave() }
        .fileImporter(isPresented: presented(.files), allowedContentTypes: [.folder, .pdf, .jpeg, .png, .zip], allowsMultipleSelection: false) { result in
            if case .success(let urls) = result, let url = urls.first {
                start { [engine] in try await LabFileReader.picked(url, ask: { await engine.uploadRules(files: $0, members: $1) }) }
            }
        }
        // Present from sheet root: an inline PhotosPicker row dismissed the whole sheet on iOS 27.
        .photosPicker(isPresented: presented(.photos), selection: $photo, matching: .images)
        .onChange(of: photo) {
            guard let item = photo else { return }
            photo = nil
            start { [try await LabFileReader.picked(photoLoad: { try await item.loadTransferable(type: Data.self) })] }
        }
        .fullScreenCover(isPresented: presented(.scan)) {
            DocumentScanner { pages in
                pick = Pick.transition(pick, .lower(.scan))
                if !pages.isEmpty { start { [engine] in [try await LabFileReader.picked(scan: pages, ask: { await engine.uploadRules(files: $0, members: $1) })] } }
            }
            .ignoresSafeArea()
        }
    }

    @ViewBuilder private var content: some View {
        switch step {
        case .choose:
            chooser
        case .shared(let shared):
            sharedPage(shared)
        case .failed(let message):
            VStack(spacing: 16) {
                Text(message).multilineTextAlignment(.center)
                Button("Choose another file") { send(.restart) }.buttonStyle(.bordered)
            }
            .padding()
        case .finished:
            EmptyView()
        }
    }

    @ViewBuilder private func sharedPage(_ shared: UploadSession) -> some View {
        switch shared.model.state {
        case .drawn(let text):
            if let page = shared.page(text) {
                if page.phase == "consent" {
                    // Wait for consent before hashing or sending the report.
                    AIConsentView(consent: .labUpload) { Task { await shared.runner.consented() } }
                } else {
                    UploadReviewView(page: page, send: shared.send, letter: shared.letter, saveClaimed: shared.saveClaimed, decline: decline) {
                        if review == nil { shared.send(.close) } else { leave() }
                        dismiss()
                    }
                    .environment(\.analytics, review == nil ? analytics : nil)
                }
            } else if let words = shared.engineError {
                Text(verbatim: words).multilineTextAlignment(.center).padding()
            }
        case .refused(let refusal):
            VStack(spacing: 16) {
                if let words = refusal?.message ?? shared.engineError { Text(verbatim: words).multilineTextAlignment(.center) }
                if review == nil { Button("Choose another file") { shared.send(.discard); send(.restart) }.buttonStyle(.bordered) }
            }
            .padding()
        case .starting, .unavailable:
            ProgressView()
        }
    }

    private func send(_ event: LabUploadFlow.Event) {
        let before = step
        step = LabUploadFlow.transition(step, event)
        if case .shared(let session) = before, !isShared(step, session) { session.end() }
        if case .finished = step { dismiss() }
    }

    private func isShared(_ step: LabUploadFlow.Step, _ session: UploadSession) -> Bool {
        if case .shared(let now) = step { now === session } else { false }
    }

    private func close() {
        guard !closeHeld else { return }
        leave()
        dismiss()
    }

    // Never hold or send a pick still being read when the sheet closes.
    // End the session to unpin its record.
    // An Inbox review ends itself: `finish` reads the state first, and only the first ending counts.
    private func leave() {
        work?.cancel()
        if let review {
            inbox?.finish(review, .closed)
        } else if case .shared(let shared) = step {
            shared.send(.discard)
            shared.end()
        }
    }

    private var decline: UploadReviewView.Decline? {
        review.map { review in
            .init(label: review.decline, disabled: closeHeld) {
                inbox?.finish(review, .declined)
                dismiss()
            }
        }
    }

    private var chooser: some View {
        List {
            Section { LabUploadExplainer() }
            let records = health?.offersHealthRecords == true
            if let health, records { recordsCard(health) }
            Section {
                Button { pick = Pick.transition(pick, .raise(.files)) } label: {
                    SourceRow(title: "Files", symbol: "folder", detail: "A PDF, photo, ZIP or folder")
                }
                .accessibilityIdentifier("labSource.files")
            } header: {
                if !records { Text(Self.sourcesHeader) }
            } footer: {
                Text("Files reaches Dropbox, Google Drive and iCloud Drive when their apps are on this iPhone. The app gets only the file you pick.")
            }
            Section {
                Button { pick = Pick.transition(pick, .raise(.photos)) } label: {
                    SourceRow(title: "Photos", symbol: "photo.on.rectangle", detail: "A photo of a paper report")
                }
                .accessibilityIdentifier("labSource.photos")
                if DocumentScanner.isAvailable {
                    Button { pick = Pick.transition(pick, .raise(.scan)) } label: {
                        SourceRow(title: "Scan", symbol: "doc.viewfinder", detail: "Use the camera, one page at a time")
                    }
                    .accessibilityIdentifier("labSource.scan")
                }
            }
            if let health, !records { recordsCard(health) }
            if let words = inbox?.view?.picker {
                Section {
                } footer: {
                    Text(verbatim: words).accessibilityIdentifier("labSource.inbox")
                }
            }
        }
    }

    private func recordsCard(_ health: AppleHealthSync) -> some View {
        let offered = health.offersHealthRecords
        return Section {
            NavigationLink {
                HealthRecordsPage(health: health) { dismiss() }
            } label: {
                SourceRow(title: HealthRecordsText.source, symbol: "heart.text.square",
                          detail: offered ? HealthRecordsText.sourceDetail : HealthRecordsText.settingsUnavailable)
            }
            .accessibilityIdentifier("labSource.appleHealth")
        } header: {
            if offered { Text(Self.sourcesHeader) }
        } footer: {
            if offered { Text(HealthRecordsText.sourceFooter) }
        }
    }

    private func start(_ files: @escaping @Sendable () async throws -> [UploadRunner.Picked]) {
        guard case .choose = step else { return }
        let session = UploadSession(engine: engine, store: store, analytics: analytics)
        send(.sharedPicked(session))
        work?.cancel()
        work = Task {
            let started = await session.start({ try await files() }, needsConsent: !AIConsent.labUpload.given)
            guard !Task.isCancelled else { return }
            switch started {
            case .running: break
            case .refused(let message): send(.failed(message))
            case .fallback: send(.failed(Self.notRead))
            }
        }
    }

    private func presented(_ source: Pick) -> Binding<Bool> {
        Binding(get: { pick == source }, set: { pick = Pick.transition(pick, $0 ? .raise(source) : .lower(source)) })
    }

    enum Pick: Equatable {
        case files, photos, scan

        enum Event: Equatable {
            case raise(Pick)
            case lower(Pick)
        }

        static func transition(_ pick: Pick?, _ event: Event) -> Pick? {
            switch event {
            case .raise(let source): source
            // SwiftUI can lower a picker after another has taken its place.
            case .lower(let source): pick == source ? nil : pick
            }
        }
    }

    static let sourcesHeader = "Where are your medical records?"

    static let notRead = "Something went wrong, so this report was not read. Please try again."
}

struct SourceRow: View {
    let title: String
    let symbol: String
    let detail: String
    // At the largest text sizes a fixed 30 points lets the icon touch its words.
    @ScaledMetric(relativeTo: .title3) private var iconWidth = 30.0

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: symbol)
                .font(.title3)
                .foregroundStyle(.tint)
                .frame(width: iconWidth)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(Color.primary)
                Text(detail)
                    .font(.footnote)
                    .foregroundStyle(Color.secondary)
            }
        }
        .padding(.vertical, 2)
    }
}
