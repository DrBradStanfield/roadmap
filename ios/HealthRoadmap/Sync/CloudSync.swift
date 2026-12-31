import Foundation
import Observation

/// RecordSession owns cloud writes and accesses PhoneFiles on the engine queue (US-25 AC11).
/// Only CloudConnection.transition may change the connection (AC11m).
@MainActor
@Observable
final class CloudSync: CloudPort {
    enum Status: Equatable {
        /// Not connected: the record is the phone's file.
        case onPhone
        case connecting
        case synced(Date)
        case saving
        case problem(SyncProblem)
        case disconnecting
    }

    /// What a Disconnect did, for the screen that asked.
    enum DisconnectOutcome: Equatable {
        /// On the phone. `copied`: the cloud record was merged down first.
        case done(copied: Bool)
        /// An erase or another Disconnect is running: nothing changed.
        case refused
        /// The provider file could not be removed: still connected, nothing else touched.
        case failed
        /// A switch's copy-down could not reach the cloud with a session open, or the engine
        /// threw: still connected, nothing removed (US-25 AC11n). A plain Disconnect never stops.
        case unreachable
        /// An erase made here is unsent over a failure that may pass: still open, nothing
        /// closed or removed (US-25 AC16i). The next Disconnect asks again.
        case eraseUnsent
        /// The provider refused an erase made here and none of it reached the cloud: still open,
        /// nothing closed or removed (US-25 AC35, AC36). Disconnect and a switch ask the person
        /// first; a yes calls again with `acknowledging`.
        case eraseRefused
    }

    /// What a switch did (US-25 AC11n).
    enum SwitchOutcome {
        /// No sign-in started: the Disconnect was refused, failed or stopped (`unreachable`).
        case stopped(DisconnectOutcome)
        /// Disconnected, then connected.
        case moved
        /// Disconnected, then the connect threw this.
        case failed(Error)
    }

    /// The one source for the provider, the status and the open session.
    private(set) var connection = CloudConnection.phone(attempt: 0)
    /// The connected cloud; nil when the record is the phone's file.
    var provider: CloudProvider? { connection.provider }
    var status: Status { CloudConnection.status(connection, pending: files.exists(files.pending)) }
    /// True once the cloud record is open and shown. A connect can succeed and
    /// the open still fail (offline, a provider error): onboarding waits for this (US-54 AC2).
    var recordOpen: Bool { connection.shownSession != nil }
    /// The connected account's email, which Sync shows; nil when the provider gave
    /// none. On the phone only (SyncFiles.email), never logged.
    private(set) var accountEmail: String?
    /// Tells the engine when the network comes back (US-09 AC30); kept for the app's life.
    private var network: NetworkReturn?
    /// The cloud the record was last synced with, kept after Disconnect: the copy
    /// there stays, so the app never says the record never left the phone.
    private(set) var syncedBefore: CloudProvider?
    /// True while "Delete all my data" runs, from the tap until its words show: a reader of
    /// `DataEraser.phase`, wired only by `waitsFor`, read at each decision and never kept.
    /// Connect and Disconnect wait (US-25 AC16e): either would swap the session the erase
    /// writes under, and a first connect would lift a half-erased record.
    private(set) var eraseRunning: @MainActor () -> Bool = { false }
    /// Connect and a switch refuse with these words while an erase runs (AC16e).
    private static let waitForErase = OAuthClient.Failure.refused("Wait for the erase to finish, then connect.")

    /// The one wiring of `eraseRunning`, called by DataEraser's init: it takes this CloudSync,
    /// so every eraser built on it is the one Connect and Disconnect wait for.
    func waitsFor(_ eraser: DataEraser) {
        eraseRunning = { [weak eraser] in eraser?.erasing ?? false }
    }

    let reminders: ReminderScheduler?
    let engine: HealthEngine
    let emailReminders: ReminderCancelClient
    let healthDays: HealthDaysMemory
    let store: RecordStore
    private let oauth: OAuthClient
    private let files: SyncFiles
    private let phone: PhoneFiles

    init(engine: HealthEngine, store: RecordStore, oauth: OAuthClient, reminders: ReminderScheduler? = nil, emailReminders: ReminderCancelClient = ReminderCancelClient(),
         healthDays: HealthDaysMemory = HealthDaysMemory()) {
        self.reminders = reminders
        self.healthDays = healthDays
        self.emailReminders = emailReminders
        self.engine = engine
        self.store = store
        self.oauth = oauth
        files = SyncFiles(folder: store.file.deletingLastPathComponent())
        phone = PhoneFiles(record: store.file, pending: files.pending, sync: files)
        let onFile = files.linkedProvider
        // The provider file is the decision; without it, what a Disconnect or a failed
        // connect left behind goes now (AC11m).
        if onFile == nil { removeLeftovers() }
        syncedBefore = files.read(files.history).flatMap(CloudProvider.init(rawValue:))
        accountEmail = onFile == nil ? nil : files.read(files.email)
        send(.launched(onFile, firstConnect: onFile != nil && files.read(files.firstConnect) == onFile?.rawValue))
        // Queued, not waited for: the engine's queue runs it before any call made after this.
        engine.enqueue { [phone] in $0.attach(self, phone: phone) }
        store.onEdit = { [weak self] in _ = self?.send(.edited) }
        network = NetworkReturn { [weak self] in Task { await self?.online() } }
        engine.gate.atRetirement { [weak network] in network?.stop() }
    }

    // Each way in asks the gate first (PartsGate): one that starts finishes, and a refused one changes nothing.

    /// At launch: open the cloud record, if a cloud is connected.
    func start() async {
        _ = try? await engine.gate.run { await run(send(.openStarted)) }
    }

    /// Sign in and connect. On a first connect the phone's record is merged up
    /// into the cloud's. Signing in again as a different account is refused:
    /// it would merge one person's record into another's.
    func connect(_ provider: CloudProvider, authenticate: OAuthClient.Authenticate) async throws {
        try await engine.gate.run { try await signInAndOpen(provider, authenticate: authenticate) }
    }

    private func signInAndOpen(_ provider: CloudProvider, authenticate: OAuthClient.Authenticate) async throws {
        #if DEBUG
        // A demo record never reaches anyone's cloud (DemoRecord).
        guard !DemoRecord.isOn else { throw OAuthClient.Failure.refused("A demo record never syncs.") }
        #endif
        guard !eraseRunning() else { throw Self.waitForErase }
        guard self.provider != nil || files.removeInbox() else { throw OAuthClient.Failure.refused(SyncStatusText.connectFailed(provider)) }
        // Before the sign-in shows, so nobody goes through a consent only to be refused.
        try verdict(send(.signInStarted(provider)))
        let key = connection.signInKey
        let signedIn: OAuthClient.SignedIn
        do {
            signedIn = try await oauth.signIn(provider, authenticate: authenticate)
        } catch {
            // A sign-in that failed after a Disconnect is voided too: its error would show for
            // a sign-in the person walked away from. Otherwise the error stands unchanged.
            if connection.signInKey != key { throw OAuthClient.Failure.cancelled }
            throw error
        }
        // A sign-in begun before the erase may finish during it.
        guard !eraseRunning() else { throw Self.waitForErase }
        let known = files.read(files.account)
        let effects = send(.signInReturned(key: key, provider: provider, otherAccount: known != nil && known != signedIn.account))
        try verdict(effects)
        do {
            try keep(signedIn)
        } catch {
            await run(send(.keepFailed(attempt: connection.attempt, SyncProblem(error), onFile: files.exists(files.provider))))
            throw error
        }
        if let refusal = await run(effects) { throw refusal }
    }

    /// The app came to the foreground: re-read, or try again to open.
    func foreground() async {
        try? await engine.gate.run {
            if recordOpen {
                try? await engine.cloudVisible()
            } else {
                await run(send(.openStarted))
            }
        }
    }

    /// On network return, retry at most once per minute and skip refused sign-ins (US-09 AC30).
    /// The catch-up read independently retries pending saves first, including refusals.
    func online() async {
        guard recordOpen else { return }
        _ = try? await engine.cloudOnline()
    }

    /// The app is leaving the screen: stop re-reading, and save what waits.
    func background() async {
        guard recordOpen else { return }
        try? await engine.gate.run {
            try? await engine.cloudHidden()
            _ = try? await engine.cloudFlush()
        }
    }

    /// "Sync now": save what waits and read the cloud again.
    func syncNow() async {
        try? await engine.gate.run { await saveAndRead() }
    }

    private func saveAndRead() async {
        guard let session = connection.shownSession else {
            await run(send(.openStarted))
            return
        }
        send(.syncStarted)
        do {
            let saved = try await engine.cloudFlush()
            _ = try await engine.cloudRefresh()
            send(.syncEnded(session: session, saved ? .done : .waiting, at: .now))
        } catch {
            send(.syncEnded(session: session, .failed(SyncProblem(error)), at: .now))
        }
    }

    /// "Delete all my data" through the open session (US-25 AC16; the erase is the
    /// engine's RecordSession.deleteAllData). Nil when no session is open: the phone
    /// then cannot read the cloud record, so it cannot list what it erases, and
    /// refuses as the web does (US-09 AC23).
    func erase(chatHistory: String?, keepChat: @escaping @Sendable (String) -> Bool) async throws -> HealthEngine.CloudErase? {
        try await engine.gate.run { try await eraseOpen(chatHistory, keepChat) }
    }

    private func eraseOpen(_ chatHistory: String?, _ keepChat: @escaping @Sendable (String) -> Bool) async throws -> HealthEngine.CloudErase? {
        guard let session = connection.shownSession else { return nil }
        send(.syncStarted)
        let result: HealthEngine.CloudErase
        do {
            result = try await engine.cloudErase(historyJSON: chatHistory, now: .now, keepChat: keepChat)
        } catch {
            send(.eraseEnded(session: session, .failed(SyncProblem(error)), at: .now))
            throw error
        }
        // "Delete all my data" takes the account's email too; the connection stays.
        if result.erased {
            forgetEmail()
            Inbox.owesOff = false
        }
        // Always reaches the store (AC16g). A Disconnect or reopen during the await owns the
        // screen now: the store then lands it only on this session's record, and
        // `eraseEnded` changes nothing for a session no longer shown.
        let shown = result.erased ? store.showErased(result.view) { [weak self] in self?.connection.shownSession == session } : nil
        send(.eraseEnded(session: session, result.success ? .done : .failed(SyncProblem(kind: .unreachable)), at: .now))
        // Done once the screen shows the erased record.
        await shown?.value
        return await emptyHealthDays(after: result)
    }

    /// What the engine says of an erase made here, asked at a Disconnect tap (US-25 AC35); nil
    /// for an unknown word, an engine without the door, or a throw: Disconnect runs as before.
    func eraseHeld() async -> EraseHeldAnswer? {
        try? await engine.eraseHeld()
    }

    /// Back to the phone: true unless the cloud could not be read for the copy down, or
    /// the Disconnect was refused or failed (`disconnectOutcome`).
    @discardableResult
    func disconnect() async -> Bool {
        if case .done(let copied) = await disconnectOutcome() { return copied }
        return false
    }

    /// Merge before removing the local provider file that controls relaunch. Only then clear tokens and retry leftover cleanup at launch. Leave the cloud file intact.
    /// `acknowledging`: the person said yes to `eraseRefused`'s question (US-25 AC35, AC36).
    /// `forSwitch` (AC11n): an unreachable copy-down, or an engine throw, stops the switch still connected.
    /// With no session open (`notOpen`) there is nothing to copy, so the switch goes on. The caller's connect follows with no await between them.
    func disconnectOutcome(forSwitch: Bool = false, acknowledging: Bool = false) async -> DisconnectOutcome {
        (try? await engine.gate.run { await close(forSwitch: forSwitch, acknowledging: acknowledging) }) ?? .refused
    }

    private func close(forSwitch: Bool, acknowledging: Bool) async -> DisconnectOutcome {
        guard provider != nil else { return .done(copied: true) }
        guard !eraseRunning() else { return .refused }
        // Asked before anything closes; it flushes, so a cloud that answers now takes the erase.
        // A refused erase that never reached the cloud: Disconnect and a switch ask the person first
        // and a yes asks again (AC35, AC36). Only `transient` (unsent over a failure that may pass)
        // holds; `definite` (refused, none of it reached the cloud) asks; `deliveryUnknown` (it may
        // have reached it), `expired` (unsent for 24 hours) and `notHeld` let it run.
        switch try? await engine.eraseHeld() {
        case .transient?: return .eraseUnsent
        case .definite? where !acknowledging: return .eraseRefused
        default: break
        }
        guard !eraseRunning(), send(.disconnectStarted).isEmpty, case .closing(let closing) = connection else { return .refused }
        let closed = try? await engine.cloudClose(copyDown: true)
        // Each step after an await checks this Disconnect still owns the connection.
        guard connection.attempt == closing.attempt else { return .refused }
        if forSwitch, closed == nil || closed == .unreachable {
            await stayConnected(closing.attempt)
            return .unreachable
        }
        guard files.removeInbox(), removeProviderFile() else {
            await stayConnected(closing.attempt)
            return .failed
        }
        signOutAll()
        forgetEmail()
        files.remove(files.pending)
        let shown = store.showPhone()
        send(.disconnectEnded(attempt: closing.attempt, close: closed))
        reminders?.cloudRead(.compatible)
        if !forSwitch { await shown.value }
        return .done(copied: closed == .copied)
    }

    /// One step from the connected cloud to `provider` (US-25 AC11n): Disconnect, then connect,
    /// with no await between the Disconnect's end and connect's first step, so no erase or other
    /// connect starts between them. Throws only the erase refusal, before anything changes.
    /// `acknowledging`: the person said yes to the not-erased question (US-25 AC36).
    func switchTo(_ provider: CloudProvider, acknowledging: Bool = false, authenticate: OAuthClient.Authenticate) async throws -> SwitchOutcome {
        try await engine.gate.run { try await move(to: provider, acknowledging: acknowledging, authenticate: authenticate) }
    }

    private func move(to provider: CloudProvider, acknowledging: Bool, authenticate: OAuthClient.Authenticate) async throws -> SwitchOutcome {
        guard !eraseRunning() else { throw Self.waitForErase }
        // No cloud to switch from: one tapped during a switch's own sign-in.
        guard self.provider != nil else { return .stopped(.refused) }
        let closed = await disconnectOutcome(forSwitch: true, acknowledging: acknowledging)
        guard case .done = closed else { return .stopped(closed) }
        do {
            try await connect(provider, authenticate: authenticate)
            return .moved
        } catch {
            return .failed(error)
        }
    }


    /// The one way the connection changes. The store's pending marker and account follow it.
    @discardableResult
    private func send(_ event: CloudConnection.Event) -> [CloudConnection.Effect] {
        let step = CloudConnection.transition(connection, event)
        if connection.firstConnect, !step.next.firstConnect { files.remove(files.firstConnect) }
        if step.next != connection { connection = step.next }
        linkStore()
        return step.effects
    }

    /// Connected, edits the phone takes are marked pending for the next open; the record's
    /// source for Apple Health's erase gate (US-72 AC10) is the provider and the account,
    /// so another account on the same provider is a new source.
    private func linkStore() {
        store.link(provider.map { provider in
            RecordStore.Source.Link(account: provider.rawValue + (files.read(files.account).map { ":" + $0 } ?? ""), pending: phone)
        })
    }

    /// Throws for a refused or dropped sign-in.
    private func verdict(_ effects: [CloudConnection.Effect]) throws {
        for effect in effects {
            if case .refuse(let words) = effect { throw OAuthClient.Failure.refused(words) }
            if effect == .cancel { throw OAuthClient.Failure.cancelled }
        }
    }

    /// Runs a step's effects in order: those that need no wait now, then the rest. Returns `open`'s refusal.
    @discardableResult
    private func run(_ effects: [CloudConnection.Effect]) async -> Error? {
        var refusal: Error?
        for effect in runNow(effects) {
            // Each runs only while the connection is at the attempt that decided it.
            if case let .open(attempt, firstConnect, mergePhone) = effect, connection.attempt == attempt {
                refusal = await open(firstConnect: firstConnect, mergePhone: mergePhone)
            }
            if case .closeSession(let attempt) = effect, connection.attempt == attempt { _ = try? await engine.cloudClose(copyDown: false) }
        }
        return refusal
    }

    /// Runs the effects that need no wait; returns the open and the close, which do.
    private func runNow(_ effects: [CloudConnection.Effect]) -> [CloudConnection.Effect] {
        var later: [CloudConnection.Effect] = []
        for effect in effects {
            switch effect {
            case .showPhone: store.showPhone()
            case .showCloud(let view): store.showCloud(view)
            case .remember(let provider):
                syncedBefore = provider
                try? files.write(provider.rawValue, to: files.history)
            case .unkeep:
                signOutAll()
                forgetEmail()
            case .open, .closeSession: later.append(effect)
            // connect's own: it throws, or keeps, before the rest run.
            case .refuse, .cancel, .keep: break
            }
        }
        return later
    }

    /// Keeps a sign-in: the account file first, so a launch finding it without a provider file
    /// knows tokens may be left (`removeLeftovers`), then the tokens, then the mark of an unfinished
    /// first connect, which `send` removes once it ends (US-25 AC85), and the provider file
    /// last, since it is what a relaunch reads. A throw leaves no provider file it wrote, so
    /// the step's `keepFailed` decides.
    private func keep(_ signedIn: OAuthClient.SignedIn) throws {
        try files.write(signedIn.account, to: files.account)
        try oauth.keep(signedIn)
        if let email = signedIn.email { try files.write(email, to: files.email) } else { files.remove(files.email) }
        if connection.firstConnect { try files.write(signedIn.provider.rawValue, to: files.firstConnect) }
        try files.write(signedIn.provider.rawValue, to: files.provider)
        // One cloud at a time: any other cloud's token is a leftover (a delete the Keychain
        // refused, a reinstall). Best effort, and never the cloud just kept.
        for other in CloudProvider.allCases where other != signedIn.provider { oauth.signOut(other) }
        accountEmail = signedIn.email
        linkStore()
    }

    /// Runs the open the state names. While it opens, edits go to the phone's file, marked
    /// pending; if any landed, the transition opens again so the session merges them in,
    /// rather than showing a record without them. Returns the refusal of an account that holds a different record.
    private func open(firstConnect: Bool, mergePhone: Bool) async -> Error? {
        guard case .opening(let opening) = connection else { return nil }
        let view: HealthEngine.CloudView
        do {
            // A reopen merges the phone's file in, whatever its marker says: it holds
            // the edits that made this open go round again.
            view = try await engine.cloudOpen(provider: opening.provider, deviceId: store.deviceId,
                                              firstConnect: firstConnect, mergePhone: mergePhone, sameRecordOnly: syncedBefore != nil)
        } catch {
            let problem = SyncProblem(error)
            guard problem.kind == .differentRecord else { return await run(send(.openFailed(attempt: opening.attempt, problem))) }
            // A Disconnect or a second sign-in during the open owns the files now.
            guard case .opening(let now) = connection, now.attempt == opening.attempt else { return nil }
            let removed = removeProviderFile()
            if removed { files.remove(files.pending) }
            await run(send(.keepFailed(attempt: opening.attempt, problem, onFile: !removed)))
            return error
        }
        // Decided as a step in the store's line: every edit asked for before it has
        // landed on the phone's file and been counted (US-09 AC4). The
        // session is shown in the same turn as what it held; news after that turn is its own.
        var later: [CloudConnection.Effect] = []
        let accepted = await store.handOver(to: view) { [weak self] in
            guard let self else { return false }
            later = self.runNow(self.send(.opened(attempt: opening.attempt, session: view.session, at: .now)))
            return self.connection.shownSession == view.session
        }
        remindersOpened(session: view.session, accepted: accepted)
        return await run(later)
    }

    /// A Disconnect that did not happen: connected as before, as a relaunch reads it, and the
    /// record opens again (the engine closed its session already).
    private func stayConnected(_ attempt: Int) async {
        await run(send(.closeFailed(attempt: attempt)))
        await run(send(.openStarted))
    }

    /// The provider file goes, tried once more if it stays. True once it is gone.
    private func removeProviderFile() -> Bool {
        for _ in 0..<2 {
            files.remove(files.provider)
            if !files.exists(files.provider) { return true }
        }
        return false
    }

    /// With no provider file, the sync files are leftovers of a Disconnect or a connect that
    /// failed partway, removed at launch so a relaunch reads one state. An account file marks
    /// tokens that may be left too: a connect writes it before the tokens, and it goes only
    /// once the Keychain has deleted them (`signOutAll`), so a launch retries from it.
    private func removeLeftovers() {
        if files.exists(files.account) { signOutAll() }
        files.remove(files.email)
        files.remove(files.firstConnect)
        files.remove(files.pending)
        files.remove(files.remindersPaused)
        files.removeInbox()
    }

    /// Only one cloud may be connected, so clear every provider’s tokens.
    /// Keep the account file until all deletes succeed so launch cleanup can retry.
    private func signOutAll() {
        if CloudProvider.allCases.map(oauth.signOut).allSatisfy({ $0 }) { files.remove(files.account) }
    }

    private func forgetEmail() {
        files.remove(files.email)
        accountEmail = nil
    }


    func accessToken(provider: String, force: Bool) async -> TokenAnswer {
        guard let cloud = CloudProvider(rawValue: provider) else { return .failed("Unknown cloud.", cause: .signIn) }
        do {
            // A refresh saves its tokens after the provider answers, so a freeze waits for it.
            return .token(try await engine.gate.run(.serving) { try await oauth.accessToken(cloud, force: force) })
        } catch OAuthClient.Failure.signInAgain {
            return .failed("\(cloud.label) needs you to sign in again.", cause: .signIn)
        } catch OAuthClient.Failure.noAnswer(let why) {
            return .failed(why, cause: .noAnswer)
        } catch {
            return .failed(error.localizedDescription, cause: .other)
        }
    }

    func notify(_ news: HealthEngine.CloudNews, session: Int) {
        _ = runNow(send(.news(session: session, news, at: .now)))
        remindersHeard(news, session: session)
    }
}
