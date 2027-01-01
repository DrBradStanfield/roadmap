import Foundation
import Observation
import UIKit

/// Advance each anchor only after the ordered save reaches disk (US-25 AC13–AC15). Lab results and medicines share the queue but keep separate permissions and anchors (US-72, US-78).
/// Erase resets anchors and disconnects (US-72 AC10). Check the generation after every suspension and save against the pre-read mark to reject stale batches.
@MainActor
@Observable
final class AppleHealthSync {
    enum Status: Equatable {
        /// This device has no Health database.
        case unavailable
        case notConnected
        case working
        case upToDate(Date)
        /// Health is encrypted while the phone is locked; the next unlock retries.
        case waitingForUnlock
        case failed(String)
        /// After "Don't Allow" (AC15b): nothing may be written and nothing has come in.
        case notAllowed
    }

    /// The one run state, changed only by `send`.
    private(set) var run: Run
    var status: Status { run.status }
    /// Settings' Apple Health footer says the owed delete is stuck (US-72 AC16, `Owed.showsFooter`).
    /// A cache of `memory.owed`, so every writer of owed that can change it must refresh it: init,
    /// a pay (`OwedPay`) and `disconnect`. A save owed meanwhile (`owe`) keeps the count, so it never changes it.
    /// Set only by `refreshOwedFooter`.
    private(set) var owedFooter = false
    /// Settings' footer says lab results were skipped for a bad date (US-72 AC18): a cache of
    /// `memory.labResultsUndated`, written only by `setUndated`, so it survives a restart until seen.
    private(set) var undatedFooter = false
    @ObservationIgnored var medicationImport: MedicationRun?
    let medicationMemory: MedicationMemory
    @ObservationIgnored var labImport: LabImport?
    @ObservationIgnored var labTurn: Task<Void, Never>?
    @ObservationIgnored var manualClinicalRevision: Int?

    let store: RecordStore
    private let engine: HealthEngine
    let client: HealthStoreClient
    let memory: HealthSyncMemory
    /// What an erase owes Apple Health, paid one at a time (AppleHealthOwed.swift).
    private let owed: OwedPay
    /// US-56's cards, read as soon as the sheet is answered (`connect`).
    private let live: LiveHealth?
    /// The connection generation of the one rule above: moves on every erase disconnect.
    private(set) var generation = 0
    /// Who waits for the running pass to end: a refresh asked for during it, an erase's `drained`.
    private(set) var waiting: [UUID: CheckedContinuation<Void, Never>] = [:]
    private var started = false
    @ObservationIgnored var requests: [Set<ClinicalKind>?: Task<Void, Error>] = [:]
    /// Where the two Health Records events go (US-72 AC13); RootView sets it.
    @ObservationIgnored var analytics: Analytics?
    @ObservationIgnored var afterDelivery: @MainActor () async -> Void = {}

    private var gate: PartsGate { engine.gate }
    private let deliveries: HealthDeliveries

    /// Reads the record again (cloud sync's re-read) after an import was refused: in
    /// the cloud a refusal means the record moved on (an erase or units taken in).
    private let reread: @MainActor () async -> Void

    init(store: RecordStore, engine: HealthEngine, client: HealthStoreClient, memory: HealthSyncMemory = HealthSyncMemory(),
         medicationMemory: MedicationMemory = MedicationMemory(), live: LiveHealth? = nil,
         deliveries: HealthDeliveries = HealthDeliveries(), reread: @escaping @MainActor () async -> Void = {}) {
        self.store = store
        self.engine = engine
        self.client = client
        self.memory = memory
        self.medicationMemory = medicationMemory
        owed = OwedPay(client: client, memory: memory)
        self.live = live
        self.reread = reread
        self.deliveries = deliveries
        run = !client.isAvailable ? .unavailable : memory.connected ? .idle(.notYet) : .disconnected
        refreshOwedFooter()
        undatedFooter = memory.labResultsUndated
        if deliveries.current == nil { deliveries.current = { [weak self] in self } }
        // After an erase disconnected Health, the cards read nothing until Connect (US-72 AC10).
        live?.connection = { [weak self] in self?.connection }
    }

    /// The one writer of `owedFooter` (US-72 AC16): its rule, read from what is owed.
    func refreshOwedFooter() { owedFooter = memory.owed.showsFooter }

    /// Settings showed "Some results could not be read." and the person left it (US-72 AC18).
    func undatedSeen() { setUndated(false) }

    /// The one writer of the undated notice (US-72 AC18): stored, then its cache.
    private func setUndated(_ undated: Bool) {
        guard undatedFooter != undated else { return }
        memory.labResultsUndated = undated
        undatedFooter = undated
    }

    /// The generation a read may start under; nil while an erase has Apple Health disconnected.
    var connection: Int? { memory.connected || memory.eraseSeen == nil ? generation : nil }

    /// True once the person connected Apple Health on this phone, a failed refresh included:
    /// the erase names Apple Health and deletes its samples (US-25 AC16).
    var everConnected: Bool { memory.connected }

    /// Connected and not failed. Otherwise the Apple Health row in Settings offers Connect, the one
    /// way in, so Vitals offers no Turn On (US-25 AC15, US-56 AC5).
    var connected: Bool {
        switch status {
        case .notConnected, .failed, .unavailable: false
        case .working, .upToDate, .waitingForUnlock, .notAllowed: true
        }
    }

    /// Sex and birth month and year from Health, for onboarding (US-54 AC3).
    func characteristics() -> HealthCharacteristics {
        memory.connected && client.isAvailable ? client.characteristics() : .none
    }

    /// The app's one Apple Health connect (US-56 AC4): Apple's permission sheet for
    /// everything, then the first import. The cards read as soon as the sheet is answered,
    /// beside the import, never after it (always read: the answer is new, N2).
    func connect() async {
        try? await gate.run { await askAndImport() }
    }

    private func askAndImport() async {
        guard client.isAvailable else { return }
        // Not connected: the record's erase is taken as seen. Still connected (Connect is offered
        // after a failed refresh) with a newer erase pending: it disconnects, then connects again.
        _ = followErase()
        let started = labIdentity
        do {
            try await askForRecords(nil)
            guard started == labIdentity else { return }
        } catch {
            guard started == labIdentity else { return }
            send(.connectFailed(error.localizedDescription))
            return
        }
        // What an erase left owed goes first. A delete that fails (locked) still connects: those
        // ids stay owed, apart from what this connection writes (edge 1).
        await deleteOwed()
        guard started == labIdentity else { return }
        memory.connected = true
        start()
        async let imported: Void = refresh()
        await live?.refresh(force: true)
        await imported
    }

    /// Coming on screen (the app's `follow`), never from a background wake, where no sheet
    /// can show, ask once for each clinical type still due on an older connection. HealthKit
    /// keeps saying so for a person with no Health Records account, or who closed the sheet,
    /// so a sheet once shown is remembered and coming on screen never shows one again.
    /// Then the refresh, which imports what they allowed.
    func foreground() async {
        try? await gate.run { await askWhatIsDue() }
    }

    private func askWhatIsDue() async {
        await deleteOwed()
        if memory.connected, followErase() {
            // One sheet for both types still due, never two in a row.
            var due = Set<ClinicalKind>()
            if memory.labResultsAsked == nil { due.insert(.labs) }
            if medicationMemory.asked == nil { due.insert(.medicines) }
            if !due.isEmpty { try? await askForRecords(due) }
        }
        await refresh()
    }

    /// Health Records works on this phone, connected or not: every place that names it reads this (US-72 AC20).
    var offersHealthRecords: Bool { client.isAvailable && client.supportsHealthRecords }

    /// Register HealthKit observers and background delivery before launch returns or iOS may miss a wake.
    /// Call completion after the refresh, or immediately if launch failed.
    static func observeAtLaunch(client: HealthStoreClient, memory: HealthSyncMemory = HealthSyncMemory(),
                                sync: @escaping @MainActor () async -> AppleHealthSync?) {
        guard memory.connected, client.isAvailable else { return }
        client.observe(HealthKind.allCases) { await sync()?.delivered() }
    }

    /// Erase stops Health observers, so reconnect must restore them. Each goes through `deliveries`, never to this instance.
    /// Keep the launch observers and install unlock and record watchers only once.
    func start() {
        guard memory.connected, client.isAvailable else { return }
        client.observe(HealthKind.allCases) { [deliveries] in await deliveries.current?()?.delivered() }
        guard !started else { return }
        started = true
        nonisolated(unsafe) let unlock = NotificationCenter.default.addObserver(forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                await self?.deleteOwed()
                await self?.refresh()
            }
        }
        gate.atRetirement { NotificationCenter.default.removeObserver(unlock) }
        watchRecord()
    }

    /// Reads what is new, then writes what is typed. A call made while a refresh runs
    /// asks it to go round once more and returns when it has finished, so an observer
    /// query tells iOS its background work is done only after the import saved.
    func refresh() async {
        try? await gate.run { await runPasses() }
    }

    private func runPasses() async {
        var effect = send(.trigger(connected: memory.connected))
        if effect == .wait { await withCheckedContinuation { waiting[UUID()] = $0 } }
        guard effect == .pass else { return }
        // Whoever runs the passes lets every waiter go once they end, however they ended.
        defer {
            waiting.values.forEach { $0.resume() }
            waiting = [:]
        }
        while effect == .pass { effect = send(await onePass()) }
    }

    /// Moves the run state on (`Run.transition`) and returns the effect it asks for.
    @discardableResult
    private func send(_ event: RunEvent) -> RunEffect? {
        let effect: RunEffect?
        (run, effect) = Run.transition(run, event)
        return effect
    }

    /// One pass: the erase gate, then what is new in, then what is typed out. Its end is the event.
    private func onePass() async -> RunEvent {
        guard followErase(), memory.connected else { return .gateClosed }
        // Taken before anything is read: an erase from here on refuses this pass's saves.
        let pass = clinicalTarget
        do {
            try await importNew(on: pass)
            try still(pass)
            try await writeTyped(on: pass)
            try still(pass)
            return .passEnded(.done(noAccess ? .notAllowed : .upToDate(.now)))
        } catch is RecordMoved {
            // An erase landed meanwhile: the next pass meets it at the gate.
            return .passEnded(.moved)
        } catch HealthStoreError.locked {
            return .passEnded(.locked)
        } catch {
            return .passEnded(.failed(error.localizedDescription))
        }
    }

    /// The gate (US-72 AC10) on the record shown now: a newer erase on the record seen before
    /// disconnects; a first look or a new record source is taken as seen. False: disconnected.
    /// A connected cloud whose record is not open yet decides nothing.
    private func followErase() -> Bool {
        guard let source = store.recordSource, let data = store.myData else { return true }
        let now = EraseSeen(epoch: data.eraseEpoch ?? 0, source: source)
        switch EraseGate.decide(connected: memory.connected, seen: memory.eraseSeen, recordErase: now.epoch, recordSource: source) {
        case .keep: return true
        case .adopt:
            if let seen = memory.eraseSeen, seen.source == source, now.epoch > seen.epoch {
                medicationMemory.incomplete = false
            }
            memory.eraseSeen = now
            return true
        case .disconnect:
            memory.eraseSeen = now
            disconnect()
            // As a local erase does (DataEraser): nothing read before it stays on screen or on disk (edge 3).
            let deadline = ContinuousClock.now + Self.drainBound
            let ticket = gate.admit()
            Task {
                await gate.carry(ticket) {
                    await live?.forget()
                    await deleteOwed(erasing: deadline)
                }
            }
            return false
        }
    }

    /// Disconnected by an erase: nothing is observed or read, and every anchor resets, so
    /// the next Connect reads everything from the start. Every value written is owed a delete.
    /// What Health showed is kept (`labResultsAsked`), so that Connect asks nothing again.
    private func disconnect() {
        generation += 1
        labImport = nil
        medicationImport = nil
        medicationMemory.reset()
        memory.oweWritten()
        refreshOwedFooter()
        send(.disconnect(wasConnected: memory.connected))
        setUndated(false)
        guard memory.connected else { return }
        memory.connected = false
        for kind in HealthKind.allCases { memory.setAnchor(nil, for: kind) }
        memory.labResultsAnchor = nil
        client.stopObserving()
    }

    /// Use the connection at erase start because another pass may already have disconnected Health. Retry owed deletes even when disconnected (US-25 AC16, US-72 AC10).
    /// Epochs only rise. Use the higher of the erase response and landed record epochs, or zero if both are unknown.
    func erased(wasConnected: Bool, epoch: Int? = nil) async -> Bool {
        (try? await gate.run { await disconnectAndDelete(wasConnected: wasConnected, epoch: epoch) }) ?? false
    }

    private func disconnectAndDelete(wasConnected: Bool, epoch: Int?) async -> Bool {
        if let source = store.recordSource {
            memory.eraseSeen = EraseSeen(epoch: [epoch, store.readable?.eraseEpoch].compactMap { $0 }.max() ?? 0, source: source)
        }
        disconnect()
        guard client.isAvailable, wasConnected || !memory.owed.ids.isEmpty || memory.owedUnreadable else { return true }
        return await owed.deleteAll(deadline: .now + Self.drainBound, drain: drained, settled: refreshOwedFooter)
    }

    /// The one owed pay at a time (`OwedPay.pay`), drained by this run.
    @discardableResult
    private func deleteOwed(erasing deadline: ContinuousClock.Instant? = nil) async -> Bool {
        (try? await gate.run { await owed.pay(erasing: deadline, drain: drained, settled: refreshOwedFooter) }) ?? false
    }

    /// How long an erase's Health delete waits for a running pass. The record's erase has
    /// already landed: only the Health delete waits, and never on a hung HealthKit call.
    static let drainBound: Duration = .seconds(2)

    /// Waits for a running pass to end (`waiting`), or `deadline`, whichever comes first.
    /// The erase moved the generation, so the pass stops at its next check, once its HealthKit
    /// call returns. A call that hangs past the bound is left running: a sample it saves later
    /// is owed (`writeTyped`), and the next foreground or unlock deletes it (`deleteOwed`).
    /// The deadline is its own task, so a cancelled caller still waits for it, never spins.
    private func drained(by deadline: ContinuousClock.Instant) async {
        guard run.passing, deadline > .now else { return }
        let id = UUID()
        let timer = Task { [weak self] in
            try? await Task.sleep(until: deadline, clock: .continuous)
            self?.waiting.removeValue(forKey: id)?.resume()
        }
        await withCheckedContinuation { waiting[id] = $0 }
        timer.cancel()
    }

    /// What a pass began under: the record's mark and the connection generation.
    private typealias Pass = ClinicalTarget

    /// The one rule, for a pass: its mark no longer holds (an erase landed since it began), or
    /// its connection generation moved (an erase disconnected Apple Health).
    private func still(_ pass: Pass) throws {
        guard pass.mark.holds(at: store.mark), pass.identity.generation == generation else { throw RecordMoved() }
    }

    /// No kind may be written and none has given a reading (US-25 AC15b). iOS hides a refused
    /// read, so an empty Health whose writes were refused looks the same, and says the same.
    private var noAccess: Bool {
        !HealthKind.allCases.contains { client.canWrite($0) || memory.anchor(for: $0) != nil } && memory.labResultsAnchor == nil && medicationMemory.anchor == nil
    }

    private func importNew(on pass: Pass) async throws {
        for kind in HealthKind.allCases {
            let anchor = memory.anchor(for: kind)
            let batch = try await client.samples(of: kind, after: anchor)
            try still(pass)
            // A refused read looks like an empty one (iOS hides which), and a blood pressure
            // with one half refused shows only the other. Until a kind has given a whole
            // reading, keep no anchor, so allowing it later still brings in its past.
            if anchor == nil, !Self.hasWholeReading(batch.samples, kind) { continue }
            if !batch.samples.isEmpty { try await save(.appleHealth(batch.samples), on: pass) }
            try still(pass)
            memory.setAnchor(batch.anchor, for: kind)
        }
        try await importLabResults(on: pass)
        try still(pass)
        do {
            try await importNewMedicines(on: pass)
        } catch MedicationFailure.moved {
            // A refusal can precede the new cloud view. Leave this batch for the next pass.
            if pass == clinicalTarget { await reread() }
            guard pass == clinicalTarget else { throw RecordMoved() }
        }
    }

    /// Lab results (US-72), as a kind: no anchor until a batch brought some (a refused read
    /// looks like an empty one), and the anchor moves only once the record holding them is saved.
    private func importLabResults(on pass: Pass) async throws {
        guard client.supportsHealthRecords else { return }
        // An engine that reads results the last one refused reads them all again; AC5's dedup keeps that
        // safe. The version is the engine's; an engine without the door moves nothing.
        let rules = try? await engine.labResultsRulesVersion()
        try still(pass)
        if let rules, memory.labResultsRules != rules {
            memory.labResultsAnchor = nil
            memory.labResultsRules = rules
        }
        let anchor = memory.labResultsAnchor
        let batch = try await readRecords(.labs, after: anchor) { try self.still(pass) }
        try still(pass)
        if anchor == nil, batch.records.isEmpty { return }
        var undated = false
        if !batch.records.isEmpty, let counts = try await save(.healthRecords(batch.records), on: pass) {
            if counts.landed { analytics?.event(.healthRecordsImported) }
            undated = counts.skippedUndated
        }
        try still(pass)
        // AC18: a result skipped for a bad date is said until seen, set only while the pass holds (an
        // erase's disconnect clears it); a clean batch clears nothing.
        if undated { setUndated(true) }
        memory.labResultsAnchor = batch.anchor
    }

    /// Imports share the typed save queue but ignore sheet pins. Retry a refusal once and retain the anchor on failure.
    /// Use the pre-read mark so an intervening erase ends the pass without importing stale data.
    @discardableResult
    private func save(_ edit: RecordEdit, on pass: Pass) async throws -> HealthRecordCounts? {
        guard let first = await store.applyNow(edit, on: pass.mark) else { throw RecordMoved() }
        if case .saved(let counts) = first { return counts }
        try still(pass)
        await reread()
        try still(pass)
        guard let second = await store.applyNow(edit, on: pass.mark) else { throw RecordMoved() }
        switch second {
        case .saved(let counts): return counts
        case .refused(let message, _):
            try still(pass)
            throw ImportRefused(message: message)
        }
    }

    /// Write each version once. Retry refusals next pass and report the first only after trying the rest.
    /// Track writes that land after disconnect as owed deletions. Never rewrite an owed id until deletion succeeds.
    private func writeTyped(on pass: Pass) async throws {
        guard let json = store.readable?.json else { return }
        let writes = try await engine.healthWrites(recordJSON: json, now: .now, deviceId: store.deviceId)
        memory.learnKinds(writes)
        var refused: Error?
        for write in writes where write.version > memory.writtenVersion(write.syncId) && memory.owed.ids[write.syncId] == nil {
            guard let kind = write.kind, client.canWrite(kind) else { continue }
            try still(pass)
            do {
                try await client.save(write)
                if pass.identity.generation == generation {
                    memory.setWritten(write.version, for: write.syncId)
                } else {
                    memory.owe(write.version, for: write.syncId)
                }
            } catch HealthStoreError.locked {
                throw HealthStoreError.locked
            } catch {
                refused = refused ?? error
            }
        }
        if let refused { throw refused }
    }

    /// Any reading for most kinds; for blood pressure, both halves of one.
    private static func hasWholeReading(_ samples: [HealthSample], _ kind: HealthKind) -> Bool {
        guard kind == .bloodPressure else { return !samples.isEmpty }
        let systolic = Set(samples.filter { $0.metricType == "systolic_bp" }.compactMap(\.pairId))
        return samples.contains { $0.metricType == "diastolic_bp" && $0.pairId.map(systolic.contains) == true }
    }

    /// A typed save moves the record's `revision`; the next refresh writes it to Health. An erase
    /// whose draw failed opening or closing `predatesErase` starts one too. A redraw of the same
    /// record (coming forward, midnight) moves neither, so it starts no HealthKit pass (F3);
    /// a per-test units choice moves `revision`, so it starts one.
    private func watchRecord() {
        let seen = (store.revision, store.predatesErase)
        withObservationTracking { _ = (store.revision, store.predatesErase) } onChange: { [weak self] in
            Task { @MainActor in
                guard let self, !self.gate.retired else { return }
                self.watchRecord()
                let now = (self.store.revision, self.store.predatesErase)
                // A manual clinical save alone needs no second read. Keep every other trigger.
                if now.0 == seen.0 + 1, now.1 == seen.1, self.manualClinicalRevision == now.0 { return }
                if now != seen { await self.refresh() }
            }
        }
    }

    private struct RecordMoved: Error {}

    private struct ImportRefused: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }
}
