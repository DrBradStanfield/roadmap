import SwiftUI

/// The saved conversations, newest first; swipe to delete (a tombstone, as on the web).
struct ChatHistoryList: View {
    let history: ChatHistoryStore
    let open: (String) -> Void
    let activeId: String
    let startNew: () -> Void
    @Environment(\.dismiss) private var dismiss

    @discardableResult
    func delete(_ id: String) -> Task<Void, Never> {
        if id == activeId { startNew() }
        return history.delete(id)
    }

    var body: some View {
        NavigationStack {
            List {
                if let notice = history.list.notice {
                    Text(notice).foregroundStyle(.secondary)
                }
                ForEach(history.conversations) { conversation in
                    Button(conversation.title.isEmpty ? "Chat" : conversation.title) { open(conversation.id) }
                }
                .onDelete { offsets in
                    for id in offsets.map({ history.conversations[$0].id }) { delete(id) }
                }
            }
            .navigationTitle("History")
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}
