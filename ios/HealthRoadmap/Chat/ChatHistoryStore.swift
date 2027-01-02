import Foundation
import Observation
import os

@MainActor
@Observable
final class ChatHistoryStore {
    enum HistoryList: Equatable {
        case loaded([ChatConversation]), unavailable
        enum Event { case read([ChatConversation]?), deleting(String) }

        var conversations: [ChatConversation] {
            if case .loaded(let rows) = self { rows } else { [] }
        }

        func notice(_ words: ResolvedWords) -> String? {
            switch self {
            case .unavailable: "Chat history unavailable"
            case .loaded(let rows): rows.isEmpty ? words.chat.empty : nil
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
    /// Advance at erase start and again on each writeErased attempt, even if it fails.
    /// Keep the lock because cloud erases update this on the engine queue.
    nonisolated static var erasures: Int { erased.withLock { $0 } }
    private nonisolated static let erased = OSAllocatedUnfairLock(initialState: 0)

    // Call at the start of local and remote erases. Even a refused erase must block earlier replies.
    // A new conversation has no tombstone to block them.
    nonisolated static func eraseBegan() { erased.withLock { $0 += 1 } }

    nonisolated static let fileName = "chat-history.json", countName = "chat-erase-count.json"
    private let engine: HealthEngine
    private let file: URL
    /// The record source and epoch last counted for this chat file.
    private let countFile: URL
    private let deviceId: String

    init(engine: HealthEngine, folder: URL, deviceId: String) {
        self.engine = engine
        self.deviceId = deviceId
        file = folder.appending(path: Self.fileName)
        countFile = folder.appending(path: Self.countName)
    }

    func refresh() async {
        try? await engine.gate.run { await readList() }
    }

    private func readList() async {
        refreshes += 1
        let (file, deviceId, mine) = (file, deviceId, refreshes)
        let read = try? await engine.perform { try $0.chatConversations(historyJSON: Self.stored(file), now: .now, deviceId: deviceId) }
        if mine == refreshes { list = HistoryList.transition(list, .read(read?.filter { !deleting.contains($0.id) })) }
    }

    @ObservationIgnored private var refreshes = 0
    /// Hide pending deletions from concurrent refreshes until the tombstone write finishes.
    @ObservationIgnored private var deleting: Set<String> = []

    /// Chats whose last delete did not get through, kept until a new try or the app closes.
    private(set) var undeleted: Set<String> = []

    private(set) var thread = ChatThreadRead.ready(attempt: 0)

    /// The task yields nil for a stale load. An unreadable current thread fails instead of opening empty.
    func open(_ conversationId: String) -> Task<[ChatMessage]?, Never> {
        send(.open(id: conversationId))
        let (file, deviceId, attempt) = (file, deviceId, thread.attempt)
        return Task {
            let read = try? await engine.perform { try $0.chatMessages(historyJSON: Self.stored(file), conversationId: conversationId, now: .now, deviceId: deviceId) }
            send(read == nil ? .unreadable(attempt: attempt) : .loaded(attempt: attempt))
            return thread == .ready(attempt: attempt) ? read : nil
        }
    }

    func leave() {
        send(.leave)
    }

    private func send(_ event: ChatThreadRead.Event) {
        let next = ChatThreadRead.transition(thread, event)
        if next != thread { thread = next }
    }

    /// Pass `erasures` captured when the question was sent. Any intervening erase refuses the save.
    /// Runs on the engine queue so an erase cannot land between read and write.
    // A failed delete brings the row back on the next successful read.
    @discardableResult
    func record(_ exchange: ChatExchange, askedAt: Int) async -> ChatHistorySave.Event {
        let (file, deviceId) = (file, deviceId)
        let result = try? await engine.gate.run {
            let result = try await engine.perform { engine -> ChatHistorySave.Event in
                guard askedAt == Self.erasures,
                      let next = try? engine.recordChatExchange(historyJSON: Self.stored(file), exchange: exchange, now: .now, deviceId: deviceId),
                      next.holdsReply
                else { return .failed }
                return Self.write(next.value, to: file) ? .written : .failed
            }
            if result == .written { await refresh() }
            return result
        }
        return result ?? .failed
    }

    @discardableResult
    func delete(_ conversationId: String) -> Task<Void, Never> {
        let gate = engine.gate
        guard let ticket = gate.admit() else { return Task {} }
        list = HistoryList.transition(list, .deleting(conversationId))
        deleting.insert(conversationId)
        undeleted.remove(conversationId)
        refreshes += 1
        let (file, deviceId) = (file, deviceId)
        return Task {
            await gate.carry(ticket) {
                let deleted = try? await engine.perform { engine in
                    guard let next = try? engine.deleteChat(historyJSON: Self.stored(file), conversationId: conversationId, now: .now, deviceId: deviceId) else { return false }
                    return Self.write(next, to: file)
                }
                deleting.remove(conversationId)
                if deleted != true { undeleted.insert(conversationId) }
                await refresh()
            }
        }
    }

    // An unreadable file also gives nil here. An erase can then remove it.
    func textForErase() -> String? {
        (try? Self.stored(file)) ?? nil
    }

    // Only a missing file means nil. A read error must stop replies and swipe deletes from overwriting it.
    nonisolated static func stored(_ file: URL) throws -> String? {
        guard FileManager.default.fileExists(atPath: file.path(percentEncoded: false)) else { return nil }
        return try String(contentsOf: file, encoding: .utf8)
    }

    /// Erase only. Nil removes the file, even unreadable history.
    /// False means the write or removal failed. Refresh after the erase.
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

    /// Serialize removal with saves so an earlier reply cannot write the file back.
    func removeForErase() async -> Bool {
        let remove = writeErased
        return (try? await engine.perform { _ in remove(nil) }) ?? false
    }

    /// When an erase is due, count it only after the chat write or removal succeeds.
    /// Retry failed erases on the next record change. Serialize with saves and other followErase calls.
    @discardableResult
    func followErase(source: String, copiedFrom: String?, epoch: Int?, open: Bool) async -> ChatErase {
        (try? await engine.gate.run { try await eraseIfDue(source: source, copiedFrom: copiedFrom, epoch: epoch, open: open) }) ?? ChatErase.none
    }

    private func eraseIfDue(source: String, copiedFrom: String?, epoch: Int?, open: Bool) async throws -> ChatErase {
        let (file, countFile, deviceId, keep) = (file, countFile, deviceId, writeErased)
        let due = try await engine.perform { engine -> ChatErase in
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
