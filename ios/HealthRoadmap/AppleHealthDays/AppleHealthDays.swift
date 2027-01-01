import Foundation
import Observation

/// Saves Apple Health's days to the person's own cloud, once they say yes (US-81). Off, it asks the cloud nothing.
@MainActor
@Observable
final class AppleHealthDays {
    enum Offer: Equatable { case save, takeOver }
    enum Problem: Equatable { case notRead, notTurnedOn, notTurnedOff, otherPhone }

    /// The switch and its card.
    enum Phase: Equatable {
        case idle(Problem?)
        case checking
        case asking(Offer)
        case agreeing(Offer)
        case turningOff

        var busy: Bool { if case .idle = self { false } else { true } }
        var offer: Offer? {
            switch self {
            case .asking(let offer), .agreeing(let offer): offer
            case .idle, .checking, .turningOff: nil
            }
        }
    }

    enum Event: Equatable { case switchedOn, switchedOff, answered(AppleHealthDaysAnswer), failed, agreed, declined, otherPhoneTook }

    static func transition(_ phase: Phase, _ event: Event) -> Phase {
        switch (phase, event) {
        case (.idle, .switchedOn): .checking
        case (.idle, .switchedOff): .turningOff
        case (.idle, .otherPhoneTook): .idle(.otherPhone)
        case (.checking, .answered(.off)), (.checking, .answered(.mine)): .asking(.save)
        case (.checking, .answered(.other)): .asking(.takeOver)
        case (.checking, .answered), (.checking, .failed): .idle(.notRead)
        case (.asking(let offer), .agreed): .agreeing(offer)
        case (.asking, .declined): .idle(nil)
        case (.agreeing, .answered(.mine)): .idle(nil)
        case (.agreeing, .answered(.off)): .asking(.save)
        case (.agreeing, .answered(.other)): .asking(.takeOver)
        case (.agreeing, .answered), (.agreeing, .failed): .idle(.notTurnedOn)
        case (.turningOff, .answered(.off)): .idle(nil)
        case (.turningOff, .answered(.other)): .idle(.otherPhone)
        case (.turningOff, .answered), (.turningOff, .failed): .idle(.notTurnedOff)
        default: phase
        }
    }

    private(set) var phase = Phase.idle(nil)
    private var consent: HealthDaysMemory.Consent?
    @ObservationIgnored private var saving = false

    private let store: RecordStore
    private let sync: CloudSync
    private let live: LiveHealth
    private let door: any HealthDaysDoor
    private let memory: HealthDaysMemory
    private var gate: PartsGate { store.engine.gate }

    init(store: RecordStore, sync: CloudSync, live: LiveHealth, door: any HealthDaysDoor, memory: HealthDaysMemory = HealthDaysMemory()) {
        self.store = store
        self.sync = sync
        self.live = live
        self.door = door
        self.memory = memory
        consent = memory.consent
    }

    /// The cloud whose record is open; nil offers no switch.
    var provider: CloudProvider? { here == nil ? nil : sync.provider }
    var isOn: Bool { here != nil && consent == here }

    private var here: HealthDaysMemory.Consent? {
        guard live.available, sync.recordOpen, let account = store.recordSource, let erase = store.cloudErase else { return nil }
        return .init(account: account, erase: erase)
    }

    func turn(_ on: Bool) async {
        try? await gate.run { await askToTurn(on) }
    }

    private func askToTurn(_ on: Bool) async {
        guard !phase.busy, on != isOn, let here else { return }
        send(on ? .switchedOn : .switchedOff)
        guard let answer = await ask(on ? .status(erase: here.erase) : .turnOff(erase: here.erase)) else { return }
        guard !on, answer == .off || answer == .other else { return }
        await forgetConsent()
    }

    func agree() async {
        try? await gate.run { await keepYes() }
    }

    private func keepYes() async {
        guard case .asking(let offer) = phase, let here else { return send(.declined) }
        send(.agreed)
        let today = HealthDays.key(live.now(), zone: live.calendar.timeZone)
        let answer = await ask(offer == .takeOver ? .takeOver(erase: here.erase, today: today) : .turnOn(erase: here.erase))
        guard answer == .mine else { return }
        await forgetConsent()
        remember(here)
        memory.zones = memory.zones ?? HealthZones(live.calendar.timeZone, at: live.now())
        await save()
    }

    func decline() { send(.declined) }

    /// What changed since the last save, at most once an hour (AC4). Nothing is queued: a save that fails is
    /// tried again when the app next comes forward.
    func save() async {
        try? await gate.run { await saveChanges() }
    }

    private func saveChanges() async {
        noteZone()
        guard !saving, let consent, consent == here, !phase.busy, memory.due(live.now()), let zones = memory.zones, let ticket = live.ticket() else { return }
        saving = true
        defer { saving = false }
        let (history, now) = (live.history, live.now())
        let wipe = await history.wipes
        var saved = await history.savedDays() ?? SavedDays()
        guard let reads = try? await HealthDays.read(live.reader(ticket), history, since: saved, now: now, zones: zones, phone: live.calendar.timeZone) else { return }
        let change = await Self.change(reads, since: saved)
        let holds = { self.live.holds(ticket) && self.consent == consent && self.here == consent }
        guard holds() else { return }
        if !change.isEmpty {
            switch try? await door.healthDays(.save(erase: consent.erase, now: now, change)) {
            case .mine: break
            case .other:
                await forgetConsent()
                return send(.otherPhoneTook)
            case .off: return await forgetConsent()
            case nil, .recordChanged, .erased, .unknown: return
            }
            guard holds() else { return }
            memory.lastSave = now
        }
        saved.take(reads)
        await history.keepSaved(saved, after: wipe)
    }

    private func noteZone() {
        guard var zones = memory.zones else { return }
        zones.note(live.calendar.timeZone, at: live.now())
        if zones != memory.zones { memory.zones = zones }
    }

    @concurrent
    private nonisolated static func change(_ reads: [HealthDaysRead], since saved: SavedDays) async -> HealthDaysChange {
        HealthDaysChange(reads, since: saved)
    }

    private func ask(_ request: HealthDaysRequest) async -> AppleHealthDaysAnswer? {
        let answer = try? await door.healthDays(request)
        send(answer.map(Event.answered) ?? .failed)
        return answer
    }

    private func remember(_ yes: HealthDaysMemory.Consent?) {
        consent = yes
        memory.consent = yes
        memory.lastSave = nil
    }

    private func forgetConsent() async {
        remember(nil)
        await live.history.forgetSaved()
    }

    private func send(_ event: Event) { phase = Self.transition(phase, event) }
}

/// Where a Health delivery goes: the sync now in use, not the one that registered with iOS.
@MainActor
final class HealthDeliveries {
    /// Waits for parts still being built.
    var current: (@MainActor () async -> AppleHealthSync?)?
}

extension AppleHealthSync {
    /// Health woke the app: its own refresh, then US-81's days, before iOS is told the work is done.
    func delivered() async {
        await refresh()
        await afterDelivery()
    }
}
