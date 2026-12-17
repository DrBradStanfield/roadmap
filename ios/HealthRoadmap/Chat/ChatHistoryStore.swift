import Foundation
import Observation
import os

/// The chat history file, `chat-history.json`, beside the record in the app's own
/// storage (US-52 AC6). Every change is health-core's `ChatSession` rule, run in the
/// engine; this type only reads and writes the file. The web twin keeps the same
/// file in the user's cloud or the browser (widget-src/src/lib/chat-sync.ts).
@MainActor
@Observable
final class ChatHistoryStore {
    enum HistoryList: Equatable {
        case loaded([ChatConversation]), unavailable
        enum Event { case read([ChatConversation]?), deleting(String) }

        var conversations: [ChatConversation] {
            if case .loaded(let rows) = self { rows } else { [] }
        }

        var notice: String? {
            switch self {
            case .unavailable: "Chat history unavailable"
            case .loaded(let rows): rows.isEmpty ? "No saved conversations yet." : nil
            }
        }

        static func transition(_ state: Self, _ event: Event) -> Self {
            switch (state, event) {
            case (_, .read(let rows)): rows.map(Self.loaded) ?? .unavailable
            case (.loaded(let rows), .deleting(let id)): .loaded(rows.filter { $0.id != id })
            case (.unavailable, .deleting): state
            }
        }
    }

    private(set) var list = HistoryList.loaded([])
    var conversations: [ChatConversation] { list.conversations }
    /// Moves the moment an erase begins (`eraseBegan`) and again when it writes the chat file
    /// (`writeErased`), in either mode. An answer asked for before it is never saved after it
    /// (re-check N1), even when the erase is then refused (US-11 AC2h): a new conversation has no
    /// tombstone of its own to refuse it, and the record erase that moves RecordStore.erasures may
    /// still be uploading. Read and moved on any thread: a cloud erase writes the file on the
    /// engine's queue (`writeErased`).
    nonisolated static var erasures: Int { erased.withLock { $0 } }
    private nonisolated static let erased = OSAllocatedUnfairLock(initialState: 0)

    /// An erase begins, here or taken in from another device: no reply asked before now is saved.
    /// The web's `eraseBegan` (widget-src/src/lib/chat-erase.ts).
    nonisolated static func eraseBegan() { erased.withLock { $0 += 1 } }

    private let engine: HealthEngine
    private let file: URL
    /// The record the file was last counted at (`ChatErase.Count`, US-25 AC79).
    private let countFile: URL
    private let deviceId: String

    /// Empty until the first `refresh`.
    init(engine: HealthEngine, folder: URL, deviceId: String) {
        self.engine = engine
        self.deviceId = deviceId
        file = folder.appending(path: "chat-history.json")
        countFile = folder.appending(path: "chat-erase-count.json")
    }

    /// Reads the list again, on the engine's queue. A newer refresh wins over an older one.
    func refresh() async {
        refreshes += 1
        let (file, deviceId, mine) = (file, deviceId, refreshes)
        let read = await engine.perform { try? $0.chatConversations(historyJSON: Self.stored(file), now: .now, deviceId: deviceId) }
        if mine == refreshes { list = HistoryList.transition(list, .read(read?.filter { !deleting.contains($0.id) })) }
    }

    @ObservationIgnored private var refreshes = 0
    /// Swiped conversations whose tombstones are not yet written: a list read before
    /// then (an earlier delete's refresh) never shows them again (re-check N3).
    @ObservationIgnored private var deleting: Set<String> = []

    /// The read of the conversation opened from History (US-52 AC17).
    private(set) var thread = ChatThreadRead.ready(attempt: 0)

    /// A saved conversation's messages for the screen, read by the engine. Nil when the
    /// screen moved on while they were read (New chat, `leave`, or another `open`): a late
    /// load never replaces what the screen shows then (Codex). Its turn is taken in the tap.
    /// Nil too when the file is there but cannot be read: `thread` is then `failed`, never an empty conversation.
    func open(_ conversationId: String) -> Task<[ChatMessage]?, Never> {
        send(.open(id: conversationId))
        let (file, deviceId, attempt) = (file, deviceId, thread.attempt)
        return Task {
            let read = await engine.perform { try? $0.chatMessages(historyJSON: Self.stored(file), conversationId: conversationId, now: .now, deviceId: deviceId) }
            send(read == nil ? .unreadable(attempt: attempt) : .loaded(attempt: attempt))
            return thread == .ready(attempt: attempt) ? read : nil
        }
    }

    /// New chat, or an erase: a conversation still loading is dropped, and a failed read is let go.
    func leave() {
        send(.leave)
    }

    /// The one door to `thread`; an event that changes nothing redraws nothing.
    private func send(_ event: ChatThreadRead.Event) {
        let next = ChatThreadRead.transition(thread, event)
        if next != thread { thread = next }
    }

    /// Saves one exchange. The answer is already on screen.
    /// `askedAt` is `erasures` when the question was sent; an erase since refuses it.
    /// Read, changed and written in one step on the engine's queue, where an erase writes
    /// its tombstones (`writeErased`), so neither can land between the other's read and write.
    @discardableResult
    func record(_ exchange: ChatExchange, askedAt: Int) async -> ChatHistorySave.Event {
        let (file, deviceId) = (file, deviceId)
        let result = await engine.perform { engine -> ChatHistorySave.Event in
            guard askedAt == Self.erasures,
                  let next = try? engine.recordChatExchange(historyJSON: Self.stored(file), exchange: exchange, now: .now, deviceId: deviceId),
                  next.holdsReply
            else { return .failed }
            return Self.write(next.value, to: file) ? .written : .failed
        }
        if result == .written { await refresh() }
        return result
    }

    /// Swipe to delete: the row leaves the list at once (R9), and a read of the list under
    /// way is dropped, and any read before its write leaves it out; then the engine writes the
    /// tombstone and the list is read again, so a delete that failed shows its row once more.
    @discardableResult
    func delete(_ conversationId: String) -> Task<Void, Never> {
        list = HistoryList.transition(list, .deleting(conversationId))
        deleting.insert(conversationId)
        refreshes += 1
        let (file, deviceId) = (file, deviceId)
        return Task {
            await engine.perform { engine in
                guard let next = try? engine.deleteChat(historyJSON: Self.stored(file), conversationId: conversationId, now: .now, deviceId: deviceId) else { return }
                Self.write(next, to: file)
            }
            deleting.remove(conversationId)
            await refresh()
        }
    }

    /// The file's text for "Delete all my data"; nil when there is none or it is not text,
    /// which the erase then removes (`writeErased`, US-52 AC27).
    func textForErase() -> String? {
        (try? Self.stored(file)) ?? nil
    }

    /// The file's text; nil when there is none. Throws when it is there but cannot be read.
    nonisolated static func stored(_ file: URL) throws -> String? {
        guard FileManager.default.fileExists(atPath: file.path(percentEncoded: false)) else { return nil }
        return try String(contentsOf: file, encoding: .utf8)
    }

    /// Keeps the tombstoned file the engine made for an erase (US-11 AC2). Nil: no tombstones,
    /// because there was no chat or the engine could not read it (not text, not a chat file), so
    /// whatever file is there is removed and History works again (US-52 AC27). Only an erase calls
    /// this: a reply or a swipe-delete leaves a chat file the engine cannot read as it is (a reply
    /// still starts a new file over one that is not text, as `text` reads it as none). False when the phone
    /// refused the write or the removal, so the erase can say so. Called on the engine's queue
    /// (a phone erase, a cloud erase's chat step) or after a cloud erase landed. Refresh after.
    nonisolated var writeErased: @Sendable (String?) -> Bool {
        let file = file
        return { json in
            ChatHistoryStore.eraseBegan()
            guard let json else {
                return (try? FileManager.default.removeItem(at: file)) != nil || !FileManager.default.fileExists(atPath: file.path(percentEncoded: false))
            }
            return ChatHistoryStore.write(json, to: file)
        }
    }

    /// A cloud erase that landed without asking to write the chat (no chat text, or none the engine
    /// could read) removes the file (`writeErased` with none), on the engine's queue: a reply's save
    /// reads `erasures` and writes in one step there, so it lands wholly before the removal or is
    /// refused after it, never written back over it (US-52 AC27).
    func removeForErase() async -> Bool {
        let remove = writeErased
        return await engine.perform { _ in remove(nil) }
    }

    /// The record shown, from RootView at launch and at each record change (US-25 AC79): an erase
    /// from another device erases the saved conversations as "Delete all my data" does, by the
    /// engine's phone-erase door (its chat step alone: the record it is handed is a new one, and its
    /// erased copy is dropped), written by `writeErased`. The count moves only once that write held,
    /// so a failed one is tried again at the next change. One engine step, in line with a reply's
    /// save and with another call of this, so two record changes never erase twice.
    @discardableResult
    func followErase(source: String, copiedFrom: String?, epoch: Int?, open: Bool) async -> ChatErase {
        let (file, countFile, deviceId, keep) = (file, countFile, deviceId, writeErased)
        let due = await engine.perform { engine -> ChatErase in
            let counted = (try? Data(contentsOf: countFile)).flatMap { try? JSONDecoder().decode(ChatErase.Count.self, from: $0) }
            let due = ChatErase.due(source: source, copiedFrom: copiedFrom, epoch: epoch, counted: counted, open: open)
            guard due != .none, let epoch else { return due }
            if due == .erase {
                Self.eraseBegan()
                let history = (try? Self.stored(file)) ?? nil
                guard let erased = try? engine.eraseOnPhone(recordJSON: engine.newRecord(now: .now, deviceId: deviceId), historyJSON: history, now: .now, deviceId: deviceId),
                      keep(erased.chatHistory) else { return due }
            }
            try? JSONEncoder().encode(ChatErase.Count(source: source, epoch: epoch)).write(to: countFile, options: .atomic)
            return due
        }
        if due == .erase {
            leave()
            await refresh()
        }
        return due
    }

    @discardableResult
    private nonisolated static func write(_ json: String, to file: URL) -> Bool {
        (try? Data(json.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil
    }
}
