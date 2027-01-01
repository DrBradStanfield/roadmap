import SwiftUI

/// The saved conversations, newest first; swipe to delete (a tombstone, as on the web).
struct ChatHistoryList: View {
    @Environment(\.phoneWords) private var phoneWords
    let history: ChatHistoryStore
    let open: (String) -> Void
    let activeId: String
    let startNew: () -> Void
    /// Tests replace it. VoiceOver is off in the simulator.
    var announce: (String) -> Void = { AccessibilityNotification.Announcement($0).post() }
    @Environment(\.dismiss) private var dismiss

    @discardableResult
    func delete(_ id: String) -> Task<Void, Never> {
        if id == activeId { startNew() }
        return history.delete(id)
    }

    func row(_ conversation: ChatConversation) -> ChatHistoryRow {
        ChatHistoryRow(conversation: conversation, undeleted: history.undeleted.contains(conversation.id))
    }

    var body: some View {
        NavigationStack {
            List {
                if let notice = history.list.notice(phoneWords) {
                    Text(notice).foregroundStyle(.secondary)
                }
                ForEach(history.conversations) { conversation in
                    Button { open(conversation.id) } label: { row(conversation) }
                }
                .onDelete { offsets in
                    for id in offsets.map({ history.conversations[$0].id }) { delete(id) }
                }
            }
            .navigationTitle(phoneWords.chat.history)
            .toolbar { Button(phoneWords.common.done) { dismiss() } }
            .onChange(of: history.undeleted.intersection(history.conversations.map(\.id))) { before, now in
                if !now.isSubset(of: before) { announce(ChatHistoryRow.maybeKept) }
            }
        }
    }
}

struct ChatHistoryRow: View {
    @Environment(\.phoneWords) private var phoneWords
    let conversation: ChatConversation
    let undeleted: Bool

    static let maybeKept = "This chat may not have been deleted. Please try again."

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(conversation.title.isEmpty ? phoneWords.chat.chat : conversation.title)
            if undeleted { Text(Self.maybeKept).font(.footnote).foregroundStyle(.red) }
        }
    }
}
