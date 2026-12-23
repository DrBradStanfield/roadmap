import SwiftUI

struct RecordSection: View {
    let store: RecordStore
    let sync: CloudSync
    @State private var guide: LibraryLink?

    var body: some View {
        Section {
            if let json = store.readable?.json {
                ShareLink(item: RecordExport(json: json), preview: SharePreview(RecordExport.fileName)) {
                    Label("Export my record", systemImage: "square.and.arrow.up")
                }
            }
            if let guide {
                NavigationLink { LibraryPageView(engine: store.engine, id: guide.id) } label: {
                    Label(guide.displayLabel, systemImage: "book.closed")
                }
            }
            NavigationLink {
                EraseView(sync: sync)
            } label: {
                Label(EraseText.title, systemImage: "trash").foregroundStyle(.red)
            }
            // On the one row always drawn, so the guide is asked for once.
            .task { guide = await store.engine.guideLink(.recordExport) }
        } header: {
            SectionTitle.record()
        } footer: {
            Text("Export shares \(RecordExport.fileName), the same file the website keeps. Anyone you give it to can read your health record.")
        }
    }
}

private struct EraseView: View {
    let sync: CloudSync
    @Environment(DataEraser.self) private var eraser
    @Environment(\.dismiss) private var dismiss
    @State private var confirming = false

    var body: some View {
        List {
            Section {
                Text(EraseText.confirm(provider: sync.provider, earlier: sync.syncedBefore, appleHealth: eraser.appleHealthConnected))
            }
            Section {
                Button(role: .destructive) {
                    confirming = true
                } label: {
                    HStack {
                        Text(EraseText.deleteButton)
                        Spacer()
                        if eraser.erasing { ProgressView() }
                    }
                }
                .disabled(eraser.erasing)
            }
        }
        // Leaving mid-erase would reach Sync's Disconnect. CloudSync refuses it then too.
        .navigationBarBackButtonHidden(eraser.erasing)
        .interactiveDismissDisabled(eraser.erasing)
        .navigationTitle(EraseText.title)
        .navigationBarTitleDisplayMode(.inline)
        .alert(EraseText.finalTitle, isPresented: $confirming) {
            Button(EraseText.deleteButton, role: .destructive) {
                Task { await eraser.eraseAll() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(EraseText.finalMessage)
        }
        // An unreadable phone-only record needs separate confirmation.
        // Dismissal can precede the button action. Wait for it before treating dismissal as Cancel.
        .alert(EraseText.finalTitle, isPresented: Binding(get: { eraser.localRemoval != nil }, set: { shown in
            if !shown { Task { @MainActor in if eraser.localRemoval != nil { eraser.seen() } } }
        })) {
            Button(EraseText.deleteButton, role: .destructive) { eraser.removeLocal() }
            Button("Cancel", role: .cancel) { eraser.seen() }
        } message: {
            Text(EraseText.confirmLocal)
        }
        // Keep the outcome on the eraser so it survives this page closing.
        .alert(EraseText.title, isPresented: Binding(get: { eraser.outcome != nil }, set: { if !$0 { finish() } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(eraser.outcome?.words ?? "")
        }
    }

    /// A refusal stays here to try again.
    private func finish() {
        guard eraser.outcome != nil else { return }
        if eraser.awaitingDismissal { dismiss() }
        eraser.seen()
    }
}
