import Foundation
import Observation

@MainActor
@Observable
final class RecordStore {
    enum ApplyResult: Equatable, Sendable {
        // An unchanged Health Records batch still returns its counts.
        case saved(healthRecords: HealthRecordCounts? = nil)
        /// existingId names the existing row occupying that day.
        case refused(message: String, existingId: String?)
    }

    private(set) var recordJSON: String { didSet { if recordJSON != oldValue { revision += 1 } } }
    /// Read outside RecordStore only through readable.
    private(set) var drawn: HealthEngine.Drawn?
    // Write nothing while the record cannot be read.
    private(set) var problem: RecordProblem?
    /// Mutate only through land.
    private(set) var source = Source.phone(link: nil)
    var onEdit: (() -> Void)?
    // Views holding health data outside the record must drop it when this count changes.
    private(set) var erasures = 0 { didSet { forgetCharts() } }
    // The screen can lag an erase whose draw failed.
    // Only land or showErased can catch it up. Never use redraw.
    private(set) var screenErasures = 0
    var predatesErase: Bool { screenErasures != erasures }
    // The record's eraseEpoch even when held without a drawing.
    // Use this for erase checks, never the drawing's epoch.
    private(set) var landedEpoch: Int?
    // Per-test units stay on this phone.
    private(set) var unitChoices = UnitChoices.saved() { didSet { if unitChoices != oldValue { revision += 1; forgetCharts() } } }
    // Counts changes from sheets and lab reports. Excludes Apple Health and unit switches.
    var ownSaves = 0
    // Changes with the record or per-test units.
    private(set) var revision = 0
    // Includes redraws of the same revision.
    private(set) var draws = 0
    let file: URL
    let deviceId: String
    let engine: HealthEngine

    // The erase identity is nil on the phone. Its epoch and erase count distinguish erases.
    struct Screen: Equatable {
        let erase: String?
        let epoch: Int?
        let erasures: Int
        let units: String
        // Per-test units the sheet showed. Read typed values in these units.
        let choices: String
        // Lp(a) units sync with the record and can change on another device.
        let lpaUnit: String

        func showing(lpaUnit: String? = nil, units: String? = nil, choices: String? = nil) -> Screen {
            Screen(erase: erase, epoch: epoch, erasures: erasures, units: units ?? self.units, choices: choices ?? self.choices, lpaUnit: lpaUnit ?? self.lpaUnit)
        }
    }
    private(set) var pinned: Screen?
    private var pins = 0
    @ObservationIgnored private var tail: (@MainActor () async -> Void)?
    @ObservationIgnored private var chained = 0
    // Last cloud stamp accepted, even after switching back to the phone.
    @ObservationIgnored private var shownOrder = 0
    // Order of the current cloud record, even when held undrawn. Nil on the phone file.
    @ObservationIgnored private var drawnOrder: Int?
    @ObservationIgnored private var countedErases: Set<String> = []
    @ObservationIgnored private var countedOnPhone: Set<LandedErase.OnPhone> = []

    // Held means accepted without a drawing. Stale means a newer or equal stamp is current.
    enum DrawResult { case drawn, held, stale, failed }

    // Entry must wait for pending switches or a sheet can pin old units under a new label.
    var unitSwitches = 0

    var histories: [String: KeptHistory] = [:]
    @ObservationIgnored var reading: [String: (stamp: Stamp, task: Task<ChartData?, Never>)] = [:]

    func pinScreen() {
        if pins == 0 { pinned = screen }
        pins += 1
    }

    func repinScreen() {
        if pins > 0 { pinned = screen }
    }

    func unpinScreen() {
        pins = max(0, pins - 1)
        if pins == 0 { pinned = nil }
    }

    static func open(folder: URL, engine: HealthEngine, deviceId: String) async throws -> RecordStore {
        let units = UnitChoices.saved().json
        let loaded = try await engine.loadPhone(file(in: folder), deviceId: deviceId, units: units)
        return RecordStore(folder: folder, engine: engine, deviceId: deviceId, loaded: loaded)
    }

    init(folder: URL, engine: HealthEngine, deviceId: String, loaded: PhoneLoad) {
        self.engine = engine
        self.deviceId = deviceId
        file = Self.file(in: folder)
        recordJSON = ""
        show(loaded)
    }

    // Route every record change through here in request order.
    // The ticket is taken now, so a freeze lets a waiting job finish. A job refused one runs and the engine refuses its calls.
    @discardableResult
    func chain<T: Sendable>(_ work: PartsGate.Work = .new, _ job: @escaping @MainActor () async -> T) -> Task<T, Never> {
        let (gate, ticket) = (engine.gate, engine.gate.admit(work))
        let previous = tail
        chained += 1
        let turn = chained
        let task = Task { @MainActor in
            await previous?()
            let result = await gate.carry(ticket) { await job() }
            if self.chained == turn { self.tail = nil }
            return result
        }
        tail = { _ = await task.value }
        return task
    }

    func display(_ drawn: HealthEngine.Drawn?) {
        self.drawn = drawn
        draws += 1
        // Never confirm a trial engine if planning threw.
        if drawn?.plan.planned == true { engine.trial?.confirm() }
    }

    private func show(_ loaded: PhoneLoad) {
        land(.phoneLoaded, record: loaded.record, drawn: loaded.drawn, problem: loaded.problem)
    }

    @discardableResult
    private func land(_ event: Source.Event, record: String? = nil, drawn: HealthEngine.Drawn? = nil, problem: RecordProblem? = nil, told: Int? = nil) -> Source.Effect {
        let (before, left) = (mark, source)
        let (next, effect) = Source.transition(source, event)
        if next != source { source = next }
        switch effect {
        case .show:
            if let record { recordJSON = record }
            display(drawn)
            (screenErasures, drawnOrder) = (erasures, nil)
            self.problem = problem
            landedEpoch = problem == nil ? LandedErase.landed(landedEpoch, drawn: drawn?.myData.eraseEpoch, told: told,
                                                                sameErase: before.erase != nil && before.erase == next.erase) : nil
        case .unreadable:
            recordJSON = ""
            display(nil)
            (screenErasures, drawnOrder) = (erasures, nil)
            self.problem = problem
            landedEpoch = nil
        case .none, .drop: break
        }
        if before.erased(by: mark) {
            (erasures, screenErasures) = (erasures + 1, erasures + 1)
            if let cloudErase { countedErases.insert(cloudErase) }
            if event == .phoneLoaded, case .leaving(let from) = left, let erase = drawn?.erase {
                countedOnPhone.insert(.init(erase: erase, session: from.session))
            }
        }
        return effect
    }

    // Update the link synchronously. Never chain it.
    func link(_ link: Source.Link?) {
        land(.linked(link))
    }

    @discardableResult
    func draw(_ view: HealthEngine.CloudView, in choices: UnitChoices? = nil, holdUndrawn: Bool = false) async -> DrawResult {
        let landedEpoch = mark.epoch
        // Across an erase, hold even an undrawable record so the old rows cannot stay visible.
        let moved = view.session != source.session && view.eraseEpoch != nil && landedEpoch != nil && view.eraseEpoch != landedEpoch
        return await draw(view.record, order: view.order, as: .cloudShown(erase: view.erase, session: view.session), in: choices,
                          holdUndrawn: holdUndrawn || moved || (view.session == source.session && view.erase != source.erase), told: view.eraseEpoch)
    }

    @discardableResult
    func draw(_ record: String, order: Int?, as event: Source.Event, in choices: UnitChoices? = nil, holdUndrawn: Bool = false, told: Int? = nil) async -> DrawResult {
        // Only advance stamps when a record lands. A rejected draw must never make an erase stale.
        if let order, order <= shownOrder { return drawnOrder.map { order <= $0 } == true ? .stale : .failed }
        let choices = choices ?? unitChoices
        let shown = try? await engine.screen(recordJSON: record, now: .now, deviceId: deviceId, units: choices.json)
        guard shown != nil || holdUndrawn, land(event, record: record, drawn: shown, told: told) == .show else { return .failed }
        if let order { (shownOrder, drawnOrder) = (order, order) }
        publish(choices)
        return shown == nil ? .held : .drawn
    }

    @discardableResult
    func showPhone() -> Task<Void, Never> {
        chain(.serving) {
            self.land(.phoneRequested)
            let (file, deviceId, units) = (self.file, self.deviceId, self.unitChoices.json)
            do {
                self.show(try await self.engine.loadPhone(file, deviceId: deviceId, units: units))
            } catch {
                self.land(.phoneUnreadable, problem: RecordProblem(error))
            }
        }
    }

    // Minor status turns at midday UTC. Do not gate redraws on local day changes.
    @discardableResult
    func redraw(now: Date = .now) -> Task<Void, Never> {
        chain {
            guard self.drawn != nil || self.hold == .heldUndrawn,
                  let shown = try? await self.engine.screen(recordJSON: self.recordJSON, now: now, deviceId: self.deviceId, units: self.unitChoices.json)
            else { return }
            self.display(shown)
            self.landedEpoch = LandedErase.landed(self.landedEpoch, drawn: shown.myData.eraseEpoch, told: nil, sameErase: true)
        }
    }

    enum PhoneErase: Error, Equatable, Sendable {
        case unreadable
        // Nothing erased. Remove this file only after the person confirms.
        case uninterpretable(LocalRemoval)
        // The chat may already be erased even if the record write failed.
        case notWritten(String, chatErased: Bool)
        case erased(chatErased: Bool)
    }

    // Run keepChat on the engine queue with ChatHistoryStore's reads and writes.
    func erasePhone(historyJSON: String?, removing confirmed: LocalRemoval? = nil, keepChat: @escaping @Sendable (_ chatHistory: String?) -> Bool) async -> PhoneErase {
        await chain {
            guard case .phone(let link) = self.source else { return .unreadable }
            let (file, deviceId, readable, phoneOnly) = (self.file, self.deviceId, self.problem == nil, link == nil)
            let result: PhoneEraseAnswer
            do {
                result = try await self.engine.perform { try $0.readForErase(file, historyJSON: historyJSON, deviceId: deviceId, readable: readable, phoneOnly: phoneOnly, confirmed: confirmed) }
            } catch { return error as? PhoneErase ?? .unreadable }
            let chatErased = (try? await self.engine.perform { _ in keepChat(result.chatHistory) }) ?? false
            do {
                try InboxFile(folder: file.deletingLastPathComponent()).remove()
                // Mark the erase pending so a connection in flight merges it over the old copy.
                let shown = try await self.engine.drawAndWrite(result.record, units: UnitChoices().json, to: self.file, marking: self.source.link?.pending, deviceId: self.deviceId)
                let counted = self.erasures
                let drawnErase = self.land(.phoneWritten, record: result.record, drawn: shown) == .show
                // Clear unit choices only once the erase is on disk.
                self.publish(UnitChoices())
                Inbox.owesOff = false
                if self.erasures == counted { self.erasures += 1 }
                if drawnErase { self.screenErasures = self.erasures }
                self.onEdit?()
                return .erased(chatErased: chatErased)
            } catch {
                return .notWritten(error.localizedDescription, chatErased: chatErased)
            }
        }.value
    }

    @discardableResult
    func showErased(_ view: HealthEngine.CloudView?, stillShown: @escaping @MainActor () -> Bool = { true }) -> Task<Void, Never> {
        chain {
            // Build each stamped record when the engine call resolves.
            // A later stamp must include earlier erases.
            let counted = self.erasures
            // Count each erase once, even without a view.
            let shown = await self.drawErased(view, stillShown: stillShown())
            let onPhone = view.map { self.countedOnPhone.remove(.init(erase: $0.erase, session: $0.session)) != nil } ?? false
            // The phone landing vouches only for the phone's record, never a cloud record shown since.
            let landed = onPhone && self.cloudErase == nil || view.map { self.countedErases.contains($0.erase) } ?? false
            if self.erasures == counted, !landed { self.erasures += 1 }
            if shown != .failed { self.screenErasures = self.erasures }
        }
    }

    func forgetCharts() {
        // After an erase or unit change, no page may reuse an earlier chart or pending read.
        histories = [:]
        reading = [:]
    }

    func apply(_ edit: RecordEdit, as captured: Screen? = nil) async -> ApplyResult {
        // Capture the sheet's screen before waiting. Sync can replace the record meanwhile.
        let seen = captured ?? pinned ?? screen
        let switching = Self.clearsChoices(edit)
        if switching { unitSwitches += 1 }
        let (result, changed) = await chain {
            defer { if switching { self.unitSwitches -= 1 } }
            let before = self.recordJSON
            return (await self.applyInTurn(edit, as: seen), self.recordJSON != before)
        }.value
        if changed, !switching { ownSaves += 1 }
        if changed, switching { forgetCharts() }
        return result
    }

    /// `edit` is worked out at this save's turn, after every earlier save has landed. Nil saves nothing.
    func apply(inTurn edit: @escaping @MainActor () async -> FormEdit?) async -> ApplyResult? {
        let seen = pinned ?? screen
        let (result, changed) = await chain { () -> (ApplyResult?, Bool) in
            guard let edit = await edit() else { return (nil, false) }
            let before = self.recordJSON
            return (await self.applyInTurn(.form(edit), as: seen), self.recordJSON != before)
        }.value
        if changed { ownSaves += 1 }
        return result
    }

    // Use the current screen when the import's turn comes. Ignore any open sheet's pin.
    func applyNow(_ edit: RecordEdit) async -> ApplyResult {
        await chain { await self.applyInTurn(edit, as: self.screen) }.value
    }

    static let recordChanged = "Your record changed while this was open, so this was not saved. Close this and enter the value again."

    // An erase held without a drawing takes no edits. Neither does a screen predating an erase.
    func applyInTurn(_ edit: RecordEdit, as seen: Screen) async -> ApplyResult {
        // Keep refusing a stale sheet until it closes.
        // A retry could save the number in a different record or unit.
        switch admission(.edit, pinHolds: shows(seen)) {
        case .recordChanged: return .refused(message: Self.recordChanged, existingId: nil)
        case .unreadable(let problem): return .refused(message: problem.words, existingId: nil)
        case .allowed: break
        }
        if let erase = seen.erase { return await applyInCloud(edit, erase: erase, seen: seen) }
        do {
            let choices = Self.clearsChoices(edit) ? UnitChoices() : unitChoices
            // Read the pending marker in this turn and set it with the phone write.
            let answer = try await engine.applyOnPhone(edit, to: recordJSON, seen: seen, shownIn: choices.json, file: file, marking: source.link?.pending, deviceId: deviceId)
            switch answer {
            case .unchanged(let counts):
                return .saved(healthRecords: counts)
            case .saved(let next, let shown, let counts):
                land(.phoneWritten, record: next, drawn: shown)
                // A failed master switch must leave all per-test choices intact.
                publish(choices)
                onEdit?()
                return .saved(healthRecords: counts)
            }
        } catch {
            return ApplyResult(refusal: error)
        }
    }

    private func applyInCloud(_ edit: RecordEdit, erase: String, seen: Screen) async -> ApplyResult {
        do {
            let (outcome, order) = try await engine.cloudEdit(edit, erase: erase, units: seen.units, now: .now, choices: seen.choices, lpaUnit: seen.lpaUnit)
            return await shown(outcome, order: order, of: edit)
        } catch {
            return ApplyResult(refusal: error)
        }
    }

    // Never overwrite an edit made during the save.
    // The caller is already inside chain. Chaining here deadlocks.
    func commitPhoneDocument(_ next: String, over before: String) async throws -> Bool {
        guard cloudErase == nil, recordJSON == before else { return false }
        if next != recordJSON {
            let shown = try await engine.drawAndWrite(next, units: unitChoices.json, to: file, marking: source.link?.pending, deviceId: deviceId)
            land(.phoneWritten, record: next, drawn: shown)
            onEdit?()
        }
        return true
    }

    static func clearsChoices(_ edit: RecordEdit) -> Bool {
        if case .units = edit { true } else { false }
    }

    func publish(_ choices: UnitChoices) {
        guard choices != unitChoices else { return }
        unitChoices = choices
        unitChoices.save()
    }
}
