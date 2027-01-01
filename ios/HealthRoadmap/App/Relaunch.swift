import Foundation
import Observation

/// What only the screens know, asked before a change of engine: every screen is built again (US-25 AC92).
@MainActor
@Observable
final class OpenWork {
    /// My health's list is on screen, with no page over it.
    @ObservationIgnored var onList = false
    /// My health's tab, with no cover, sheet, alert, tour or keyboard.
    @ObservationIgnored var quiet: () -> Bool = { false }
    /// Chat holds nothing typed, waiting for an answer, failed, not saved, or still to save or undo.
    @ObservationIgnored var chatDone: () -> Bool = { true }
    /// A pull on My health, which `Launch` answers.
    @ObservationIgnored var refresh: () async -> Void = {}

    /// The screens are gone. Their closures hold the parts, which must be freed.
    func forget() { (quiet, chatDone, refresh) = ({ false }, { true }, {}) }
}

/// Everything that must hold in the turn an engine is frozen to be replaced (US-25 AC92).
struct RelaunchFacts {
    /// No admitted work runs in the engine's parts (PartsGate).
    var idle: Bool
    /// The running engine is not on trial.
    var proven: Bool
    var recordReads: Bool
    var onMyHealth: Bool
    var chatDone: Bool
    var unitSwitches: Int
    var connection: CloudConnection
    /// An erase and an upload hold no ticket. An upload lives in a sheet.
    var erase: DataEraser.Phase
    var inboxDone: Bool
    var days: AppleHealthDays.Phase

    var ready: Bool {
        idle && proven && recordReads && onMyHealth && chatDone && unitSwitches == 0 && settled && erase == .idle && inboxDone && !days.busy
    }

    private var settled: Bool {
        switch connection {
        case .phone, .closed, .open: true
        case .opening, .closing: false
        }
    }
}

extension AppParts {
    var facts: RelaunchFacts {
        RelaunchFacts(idle: engine.gate.idle, proven: engine.trial?.confirmed ?? true, recordReads: store.hold == .readable,
                      onMyHealth: open.onList && open.quiet(), chatDone: open.chatDone(), unitSwitches: store.unitSwitches,
                      connection: sync.connection, erase: eraser.phase, inboxDone: inbox.review == nil && !inbox.busy, days: days.phase)
    }

    /// A download still running may be one.
    var mayHaveNewer: Bool { updater.map { $0.running || $0.newer(than: version) != nil } ?? false }

    /// These parts built again on a newer engine. Nil when that was given up: these are open again, and the caller asks
    /// for what the freeze refused. The caller froze the engine in the turn it read `facts`.
    /// `limit` bounds each wait for work in progress.
    func relaunched(limit: Duration = .seconds(10), inFront: @MainActor () -> Bool) async -> AppParts? {
        guard let updater, let next = await updater.alone({ await replacement(limit, inFront) }) ?? nil else {
            engine.gate.lift()
            sync.putBack()
            return nil
        }
        return AppParts(engine: next.choice.engine, version: next.choice.version, store: next.store, files: files, outside: outside, updater: updater)
    }

    /// The new engine with the record it drew, once this one has stopped for good.
    private func replacement(_ limit: Duration, _ inFront: @MainActor () -> Bool) async -> (choice: EngineBoot.Choice, store: RecordStore)? {
        let gate = engine.gate
        guard let shown = store.readable?.json, let ticket = gate.admit(.serving) else { return nil }
        let closing = Task { await gate.carry(ticket) { await sync.closeForRelaunch() } }
        guard await gate.drained(by: .now + limit), await closing.value,
              let kept = await phoneBytes(holding: shown),
              // iOS may end an app that left the screen, which would count against an engine on trial.
              inFront(), let choice = try? await files.boot.start()
        else { return nil }
        if let chosen = choice.version, chosen > version, let next = await opened(choice.engine), await gate.drained(by: .now + limit),
           // Nothing wrote the phone's file since the new engine read it.
           let now = try? Data(contentsOf: store.file), now == kept || now == next.readable.map({ Data($0.json.utf8) }), await engine.retire() {
            return (choice, next)
        }
        choice.engine.trial?.stop(bad: false)
        choice.engine.gate.freeze()
        _ = await choice.engine.retire()
        return nil
    }

    /// The phone's file, once this engine finds everything `shown` in it: closing the engine then loses nothing.
    private func phoneBytes(holding shown: String) async -> Data? {
        let (file, deviceId) = (store.file, files.deviceId)
        return try? await engine.gate.run(.serving) {
            try await engine.perform {
                let bytes = try Data(contentsOf: file)
                return try $0.phoneHolds(String(decoding: bytes, as: UTF8.self), shown: shown, now: .now, deviceId: deviceId) ? bytes : nil
            }
        }
    }

    /// The record as `next` reads and draws it. The phone's storage failing is not the engine's fault, so the same engine
    /// reads once more. An engine that cannot plan a record this one can is marked bad.
    private func opened(_ next: HealthEngine) async -> RecordStore? {
        await next.useStorefront(AppStoreCountry.saved())
        for _ in 0..<2 {
            guard let store = try? await RecordStore.open(folder: files.record, engine: next, deviceId: files.deviceId), store.readable != nil
            else { continue }
            if store.hold == .readable, store.plan?.planned == true || self.store.plan?.planned != true { return store }
            next.trial?.stop(bad: true)
            return nil
        }
        return nil
    }
}
