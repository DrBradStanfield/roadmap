import SwiftUI

/// The last section of Settings (US-25 AC16): "Export my record", the guide health-core links beside it (US-77 AC44:
/// questions to ask your doctor) and "Delete all my data". The delete is two steps: a page that says what goes and
/// what stays, then iOS's own "Delete everything?" alert.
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

/// Step one: what an erase deletes, where, and what it cannot reach. Step two is
/// the alert behind its button.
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
        // Leaving mid-erase would reach Sync's Disconnect; CloudSync refuses it then too (review R2).
        .navigationBarBackButtonHidden(eraser.erasing)
        // Nor may the Settings sheet be swiped shut; the words are held either way (US-25 AC16d).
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
        // A phone-only record the app cannot interpret goes only after its own question (US-25 AC68).
        // Delete everything moves the phase at once. Any other close is a Cancel (`seen`), sent once the
        // tap's own action has run, so a dismissal reported before the button's action never drops it.
        .alert(EraseText.finalTitle, isPresented: Binding(get: { eraser.localRemoval != nil }, set: { shown in
            if !shown { Task { @MainActor in if eraser.localRemoval != nil { eraser.seen() } } }
        })) {
            Button(EraseText.deleteButton, role: .destructive) { eraser.removeLocal() }
            Button("Cancel", role: .cancel) { eraser.seen() }
        } message: {
            Text(EraseText.confirmLocal)
        }
        // The eraser's words, so an erase finished while this page was gone shows here next time.
        .alert(EraseText.title, isPresented: Binding(get: { eraser.outcome != nil }, set: { if !$0 { finish() } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(eraser.outcome?.words ?? "")
        }
    }

    /// After an erase, the new-user questions on the empty record (US-54 AC7);
    /// a refusal stays here to try again.
    private func finish() {
        guard eraser.outcome != nil else { return }
        if eraser.awaitingDismissal { dismiss() }
        eraser.seen()
    }
}
