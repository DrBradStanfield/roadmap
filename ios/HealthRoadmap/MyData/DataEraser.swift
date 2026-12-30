import Foundation
import Observation
import os

/// "Delete all my data" (US-25 AC16; US-11 on the iPhone). It decides which erase
/// runs and keeps the files and views around it in step; the erase itself is the
/// engine's (HealthEngine+Erase.swift):
/// - No cloud: the phone's file, by health-core's buildErasedFile.
/// - A cloud open: RecordSession.deleteAllData, through CloudSync. The cloud file
///   keeps the erase (a higher eraseEpoch), so other devices take it in.
/// - A cloud connected but not open: refused, as the web refuses an erase in its
///   on-device fallback. It cannot read the record, so it cannot list what it erases.
/// The web's order holds: the record is read first, and a refusal there changes
/// nothing; then the chat tombstones; then the record. Reminders follow the
/// record's erase epoch (ReminderScheduler), so a refresh after the erase ends them.
/// The email reminders the record had opted into are stopped on Brad's server, once,
/// when the erase stands (US-25 AC16c, `cancelEmailReminders`).
@MainActor
@Observable
final class DataEraser {
    enum Outcome: Equatable {
        /// Erased everywhere it was meant to be. The words to show.
        case erased(String)
        /// Erased on this iPhone; the cloud takes it on the next save.
        case notSent(String)
        /// Nothing was erased (or, rarely, only the chat history, and the words say so).
        case refused(String)

        var words: String {
            switch self { case .erased(let text), .notSent(let text), .refused(let text): text }
        }
    }

    /// One erase at a time, then its words until the person has seen them (US-25 AC16d). The
    /// words live here, not in the page: `done` shows them on the Delete page; `held` once
    /// the Settings sheet has closed on them, where RootView shows them. `erasingClosed`: still
    /// erasing, but the sheet has closed, so the words go straight to RootView. `confirmingLocal`:
    /// the phone-only file the app cannot interpret, waiting on its own confirmation (US-25 AC68).
    enum Phase: Equatable { case idle, erasing, erasingClosed, confirmingLocal(LocalRemoval), done(Outcome), held(Outcome) }
    /// `asks`: the erase found that file and changed nothing. `confirmed`: the person confirmed its
    /// removal; `seen` on its question is the Cancel.
    enum Event { case started, finished(Outcome), asks(LocalRemoval), confirmed, settingsClosed, seen }

    static func transition(_ phase: Phase, _ event: Event) -> Phase {
        switch (phase, event) {
        // Unseen erase words are never dropped by a second erase; a refusal's may be.
        case (.idle, .started), (.done(.refused), .started), (.held(.refused), .started): .erasing
        case (.erasing, .finished(let outcome)): .done(outcome)
        case (.erasing, .settingsClosed): .erasingClosed
        case (.erasingClosed, .finished(let outcome)): .held(outcome)
        case (.erasing, .asks(let removal)): .confirmingLocal(removal)
        // No page is left to ask on: the refusal's words, and the person may try again.
        case (.erasingClosed, .asks): .held(.refused(EraseText.unreadable))
        case (.confirmingLocal, .confirmed): .erasing
        case (.confirmingLocal, .seen), (.confirmingLocal, .settingsClosed): .idle
        case (.done(let outcome), .settingsClosed): .held(outcome)
        case (.done, .seen), (.held, .seen): .idle
        default: phase
        }
    }

    private(set) var phase = Phase.idle
    /// Counts erases the person has seen the words for: each one starts the new-user
    /// questions again (US-54 AC7, RootView).
    private(set) var startsOver = 0
    /// Counts the times `holdsRemoteErases` turned false: RootView looks at the record again
    /// then, so an erase from elsewhere that landed meanwhile is not lost.
    private(set) var holdLifts = 0

    var erasing: Bool { phase == .erasing || phase == .erasingClosed }
    /// The finished erase's words, until they are seen.
    var outcome: Outcome? {
        switch phase {
        case .done(let outcome), .held(let outcome): outcome
        case .idle, .erasing, .erasingClosed, .confirmingLocal: nil
        }
    }
    /// The file whose removal waits on the person's confirmation, for the Delete page to ask.
    var localRemoval: LocalRemoval? {
        if case .confirmingLocal(let removal) = phase { removal } else { nil }
    }
    /// The words the Settings sheet closed on, for RootView to show.
    var held: Outcome? {
        if case .held(let outcome) = phase { outcome } else { nil }
    }
    /// An erase is done but its words are not yet seen: nothing else may cover them.
    /// A refusal changed nothing, so it holds nothing back.
    var awaitingDismissal: Bool {
        switch outcome {
        case .erased, .notSent: true
        case .refused, nil: false
        }
    }
    /// While true, an erase from another device waits (RootView.recordChanged).
    var holdsRemoteErases: Bool { erasing || awaitingDismissal }

    private let store: RecordStore
    private let sync: CloudSync
    private let chat: ChatHistoryStore
    private let reminders: ReminderScheduler?
    private let health: AppleHealthSync?
    /// US-56's kept readings (AC2).
    private let live: LiveHealth?
    private let emailReminders: ReminderCancelClient

    init(store: RecordStore, sync: CloudSync, chat: ChatHistoryStore, reminders: ReminderScheduler?, health: AppleHealthSync?, live: LiveHealth?, emailReminders: ReminderCancelClient = ReminderCancelClient()) {
        self.store = store
        self.sync = sync
        self.chat = chat
        self.reminders = reminders
        self.health = health
        self.live = live
        self.emailReminders = emailReminders
        sync.waitsFor(self)
    }

    /// The erase's words were dismissed: after an erase the questions start again on the
    /// empty record; a refusal's words just go.
    func seen() {
        let erased = awaitingDismissal
        send(.seen)
        if erased { startsOver += 1 }
    }

    /// The Settings sheet closed: words still unseen go to RootView.
    func settingsClosed() { send(.settingsClosed) }

    private func send(_ event: Event) {
        let holding = holdsRemoteErases
        phase = Self.transition(phase, event)
        if holding, !holdsRemoteErases { holdLifts += 1 }
    }

    /// Whether the confirmation names Apple Health.
    var appleHealthConnected: Bool { health?.everConnected ?? false }

    /// The erase's words; nil when it stopped to ask about a file it cannot interpret (`localRemoval`).
    @discardableResult
    func eraseAll() async -> Outcome? {
        guard Self.transition(phase, .started) == .erasing, !erasing else {
            return .refused(erasing ? "Your data is already being deleted." : "The result of the last deletion has not been seen yet.")
        }
        send(.started)
        send(await erase(removing: nil))
        return outcome
    }

    /// The person confirmed removing the file the app cannot interpret (US-25 AC68): it goes only
    /// while it holds the same bytes and no cloud is connected, then the erase's other steps run.
    /// The phase moves now, so the question closes on the tap; the task answers the erase's words.
    @discardableResult
    func removeLocal() -> Task<Outcome?, Never>? {
        guard case .confirmingLocal(let removal) = phase else { return nil }
        send(.confirmed)
        return Task {
            send(await erase(removing: removal))
            return outcome
        }
    }

    private func erase(removing removal: LocalRemoval?) async -> Event {
        // Before any step: a reply asked before now is never saved, even when this erase is refused (US-11 AC2h).
        ChatHistoryStore.eraseBegan()
        #if DEBUG
        await DemoRecord.slowErase()
        #endif
        let units = store.myData?.unitSystem
        let healthWasConnected = appleHealthConnected
        // `epoch`: the eraseEpoch the cloud erase's answer names, for Apple Health (H130); nil on the phone.
        // `cancel`: the email reminders' tokens, named only by an erase that stands.
        let (step, epoch, cancel): (Event, Int?, [String]) = if removal == nil, let provider = sync.provider { await eraseInCloud(provider) } else { await eraseOnPhone(removal) }
        guard case .finished(let outcome) = step else { return step }
        // Either way, the chat list is read again: its file may have been erased, even by a
        // refused erase that got as far as the chat step.
        await chat.refresh()
        if case .refused = outcome { return step }
        cancelEmailReminders(cancel)
        // The erase has landed and been counted: the reminders end before the slow Health step (S68).
        await reminders?.refresh()
        // After the record: an erase refused there must change nothing (Health stays connected,
        // its anchors where they were), and Health's copies of typed values are only copies (D6).
        // Then Health disconnects (US-72 AC10).
        let healthErased = await health?.erased(wasConnected: healthWasConnected, epoch: epoch) ?? true
        await live?.forget()
        await keepUnits(units)
        let after = (healthWasConnected ? EraseText.healthDisconnected : "") + (healthErased ? "" : EraseText.healthNotErased)
        switch outcome {
        case .erased(let text): return .finished(.erased(text + after))
        case .notSent(let text): return .finished(.notSent(text + after))
        case .refused: return step
        }
    }

    /// US-25 AC16c: a cloud erase stands (written, or held for the next save, as the web's),
    /// so Brad's server is asked once to stop the email reminders the record had opted into. In
    /// a background task, so it survives the app leaving. No retry; a failure changes nothing the
    /// person sees, as on the web, and each email's unsubscribe link still works.
    private func cancelEmailReminders(_ tokens: [String]) {
        guard !tokens.isEmpty else { return }
        let (client, task) = (emailReminders, BackgroundTask(name: "Stop email reminders"))
        Task {
            await client.send(tokens)
            task.end()
        }
    }

    private func eraseOnPhone(_ removal: LocalRemoval?) async -> (Event, Int?, [String]) {
        // One step in the store's line: an edit asked for meanwhile lands after the erase.
        // The chat file is written on the engine's queue, in line with the chat's own writes.
        switch await store.erasePhone(historyJSON: chat.textForErase(), removing: removal, keepChat: chat.writeErased) {
        case .unreadable: return (.finished(.refused(EraseText.unreadable)), nil, [])
        case .uninterpretable(let found): return (.asks(found), nil, [])
        case .notWritten(let why, let chatErased): return (.finished(.refused(EraseText.notWritten(why, chatErased: chatErased))), nil, [])
        // No email reminders cancel: the phone's rows came from a cloud record that may still stand,
        // with the person's consent, on the web (US-25 AC16c).
        case .erased(let chatErased): return (.finished(.erased(EraseText.done(provider: nil, chatErased: chatErased, cloudChat: nil))), nil, [])
        }
    }

    private func eraseInCloud(_ provider: CloudProvider) async -> (Event, Int?, [String]) {
        let history = chat.textForErase()
        // Written on the engine's queue, inside the erase; read here once it is over. Nil: never asked.
        let written = OSAllocatedUnfairLock<Bool?>(initialState: nil)
        let writeErased = chat.writeErased
        var chatWritten: Bool { written.withLock { $0 } ?? false }
        let answer: HealthEngine.CloudErase?
        do {
            answer = try await sync.erase(chatHistory: history) { json in
                let ok = writeErased(json)
                written.withLock { $0 = ok }
                return ok
            }
        } catch {
            // The engine answered nothing, so whether the cloud chat went is unknown; a
            // rejection after its chat step does not happen (RecordSession refuses instead).
            return (.finished(.refused(EraseText.failed(error.localizedDescription, chatErased: chatWritten, cloudChatErased: false, provider: provider))), nil, [])
        }
        guard let result = answer, result.erased else {
            // No open session: nothing was read, so nothing went. Otherwise the engine's typed
            // reason and words, which name a chat file erased before a later failure (re-check N2, L1).
            return (.finished(.refused(answer.map { EraseText.refused($0, chatErased: chatWritten, provider: provider) } ?? EraseText.unreachable(provider))), nil, [])
        }
        // Asked nothing: no chat text, or text the engine could not read. The file goes (US-52 AC27),
        // on the engine's queue, in line with a reply's save.
        let asked = written.withLock { $0 }
        let chatErased = if let asked { asked } else { await chat.removeForErase() }
        let outcome: Outcome = result.success
            ? .erased(EraseText.done(provider: provider, chatErased: chatErased, cloudChat: result.cloudChat, warning: result.warning))
            : .notSent(EraseText.notSent(provider: provider, refused: result.refused, chatErased: chatErased, cloudChat: result.cloudChat))
        // A held erase names its tokens too: its erased copy stands, as the web's does (US-25 AC16c).
        return (.finished(outcome), result.view?.eraseEpoch, result.cancel ?? [])
    }

    /// The units are a setting, not a health value: the web keeps its unit
    /// preference through an erase, so the app puts the user's choice back.
    private func keepUnits(_ units: String?) async {
        guard let units, let now = store.myData?.unitSystem, now != units else { return }
        _ = await store.apply(.units(units))
    }
}
