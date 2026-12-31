import Foundation
import Observation

/// Pins the record the page opened on until `end()`, so an erase or Disconnect
/// refuses Save rather than writing into another record.
@MainActor @Observable
final class UploadSession {
    @ObservationIgnored let runner: UploadRunner
    var model: UploadModel { runner.model }
    @ObservationIgnored private let engine: HealthEngine
    @ObservationIgnored private let store: RecordStore
    @ObservationIgnored private let analytics: Analytics?
    // Each tap must wait for the one before it.
    @ObservationIgnored private var last: Task<Void, Never>?
    @ObservationIgnored private var drawn: (text: String, page: UploadView?)?
    // Each file's Markdown as Save writes it, for the state it was planned from.
    @ObservationIgnored private var letters: (state: String, byFile: [String: String])?
    @ObservationIgnored private var pinned = true
    /// Whether the current pick's usage was already reported.
    @ObservationIgnored private var told = false
    // Close and swipe-down wait from the tap while prior choices draw.
    // Once queued, wait for a view drawn through that event that no longer says saving.
    private enum Claim { case tapped, queued(Int) }
    private var claim: Claim?
    // The latest choice, retry or stop has no number until queued.
    // An older event must never overwrite a newer number.
    private struct Sent { var generation = 0; var number: Int? = 0 }
    @ObservationIgnored private var sent = Sent()

    /// `fallback` means the loaded engine cannot run the shared upload.
    enum Started: Equatable { case running, refused(String), fallback }

    init(engine: HealthEngine, store: RecordStore, analytics: Analytics? = nil, sender: LabReadSender = LabReadSender(),
         held: LabFileReader.Held = LabFileReader.Held(), frame: Duration = .milliseconds(16), save: (@Sendable (String, Int, Int) async -> String)? = nil) {
        self.engine = engine
        self.store = store
        self.analytics = analytics
        store.pinScreen()
        // Every Save checks against this record, regardless of later pin changes.
        let opened = store.pinned ?? store.screen
        // Use the last readable record for review, or empty text before the first read.
        let lastRead = LastRecord()
        let setup = UploadRunner.Setup(
            deviceId: store.deviceId,
            record: { await MainActor.run { lastRead.current(store.readable?.json) } },
            ask: { [engine] in await engine.uploadRules(files: $0, members: $1) },
            sender: sender,
            unitSystem: store.myData?.unitSystem ?? "si",
            cloudConnected: { await store.cloudErase != nil },
            save: save ?? { state, run, attempt in
                let saved = await store.saveUpload(state: state, originals: held.originals(), read: { held.original($0) }, as: opened)
                return Self.event(saved, run: run, attempt: attempt)
            },
            frame: frame,
            held: held)
        runner = UploadRunner(engine: engine, model: UploadModel(), setup: setup)
        watchRecord()
    }

    private func watchRecord() {
        let seen = store.revision
        withObservationTracking { _ = store.revision } onChange: { [weak self] in
            Task { @MainActor in
                guard let self, self.pinned else { return }
                self.watchRecord()
                if self.store.revision != seen { await self.runner.recordChanged() }
            }
        }
    }

    @MainActor private final class LastRecord {
        private var text = ""
        func current(_ readable: String?) -> String {
            if let readable { text = readable }
            return text
        }
    }

    func end() {
        guard pinned else { return }
        pinned = false
        store.unpinScreen()
    }

    func start(_ files: @Sendable () async throws -> [UploadRunner.Picked], needsConsent: Bool) async -> Started {
        guard await engine.runsSharedUpload() else { return .fallback }
        told = false
        // A pick cancelled during a File Provider read must never be held or sent.
        let picked: [UploadRunner.Picked]
        do { picked = try await files() } catch {
            // Never expose system error text on screen.
            return Task.isCancelled ? .running : .refused((error as? LabFileReader.Failure)?.localizedDescription ?? LabUploadSheet.notRead)
        }
        guard !Task.isCancelled else { return .running }
        if await runner.pick(picked, needsConsent: needsConsent) { return .running }
        return model.state == .unavailable ? .fallback : .running
    }

    // Report fixed Clarity event names only, never counts, file names or values.
    // Save must send the page's own `reviewed` list after prior taps draw.
    func send(_ action: UploadAction) {
        switch action {
        case .save:
            guard !saveClaimed else { return }
            claim = .tapped
            let shown = choicePending ? nil : currentPage
            then { [weak self] runner in
                guard let self else { return }
                var page = shown
                if page == nil, let text = await self.model.drawn(through: self.sent.number ?? 0) { page = self.page(text) }
                guard let page, page.save.enabled else {
                    self.claim = nil
                    return
                }
                self.tellUsage { [analytics = self.analytics] in analytics?.event(page.files.rows.count >= 2 ? .labSaveAll : .labSaveOne) }
                let number = await runner.queue(UploadAction.saveEvent(promised: page.reviewed, fits: page.fits, letters: page.letters))
                self.claim = .queued(number)
                await runner.drain()
            }
        case .tick, .replace, .testDay, .title, .kind, .documentDate, .fitTick, .fitResult, .retryAll, .stop:
            guard !saveClaimed else { return }
            sent = Sent(generation: sent.generation + 1, number: nil)
            let generation = sent.generation
            then { [weak self] runner in
                let number = await runner.queue(action.event(now: Date.now.formatted(HealthEngine.iso)))
                if self?.sent.generation == generation { self?.sent.number = number }
                await runner.drain()
            }
        case .close:
            tellUsage {}
            then { await $0.close() }
        case .discard:
            tellUsage {}
            then { await $0.discard() }
        }
    }

    private func then(_ work: @escaping @MainActor (UploadRunner) async -> Void) {
        let (runner, before) = (runner, last)
        last = Task {
            await before?.value
            await work(runner)
        }
    }

    private var currentPage: UploadView? {
        if case .drawn(let text) = model.state { page(text) } else { nil }
    }

    private func tellUsage(_ first: () -> Void) {
        guard !told else { return }
        told = true
        first()
        let (runner, engine, analytics) = (runner, engine, analytics)
        Task {
            guard let state = await runner.stateText, let usage = try? await engine.perform({ try $0.uploadUsage(state: state) }) else { return }
            if (usage.known ?? 0) > 0 { analytics?.event(.labUploadKnownSkipped) }
            if let seconds = usage.firstReadSeconds, seconds < 30 { analytics?.event(.labUploadFirstReadUnder30s) }
        }
    }

    // An unsent Save releases the claim.
    var saveClaimed: Bool {
        guard let claim, case .drawn(let text) = model.state else { return false }
        guard case .queued(let save) = claim else { return true }
        return model.drawnThrough < save || page(text)?.phase == "saving"
    }

    var choicePending: Bool { sent.number.map { model.drawnThrough < $0 } ?? true }

    var engineError: String? { drawn?.page?.engineError ?? drawn.flatMap { UploadView.words($0.text) } }

    func page(_ text: String) -> UploadView? {
        if let drawn, drawn.text == text { return drawn.page }
        let page = UploadView.decoded(text)
        drawn = (text, page)
        return page
    }

    func letter(_ fileId: String) async -> String? {
        guard let state = await runner.stateText else { return nil }
        if let letters, letters.state == state { return letters.byFile[fileId] }
        let (record, deviceId, cloud) = (store.readable?.json ?? "", store.deviceId, store.cloudErase != nil)
        guard let planned = try? await engine.perform({ try $0.uploadLetters(state: state, record: record, cloudConnected: cloud, deviceId: deviceId) }) else { return nil }
        letters = (state, planned)
        return planned[fileId]
    }

    nonisolated static func event(_ saved: Result<UploadSaveOutcome, LabRefusal>, run: Int, attempt: Int) -> String {
        switch saved {
        case .success(let o):
            var outcome: [String: Any] = ["values": o.values, "documents": o.documents, "archived": o.archived]
            if let unstored = o.unstored { outcome["unstored"] = unstored }
            if let unconfirmed = o.unconfirmed { outcome["unconfirmed"] = unconfirmed }
            if let skipped = o.skippedValues { outcome["skippedValues"] = skipped }
            if let skipped = o.skippedLabValues { outcome["skippedLabValues"] = skipped }
            if let screenings = o.labScreenings { outcome["labScreenings"] = screenings }
            if let refused = o.refused { outcome["refused"] = refused }
            return EngineNatives.json(["type": "saved", "run": run, "attempt": attempt, "outcome": outcome])
        case .failure(let refusal):
            return EngineNatives.json(["type": "saveFailed", "run": run, "attempt": attempt, "message": refusal.message])
        }
    }
}
extension HealthEngine {
    func uploadLetters(state: String, record: String, cloudConnected: Bool, deviceId: String) throws -> [String: String]? {
        guard case .answered(let plan)? = try UploadDoors.answer({
            try doorUploadSavePlanJson(stateJson: state, recordJson: record, nowIso: Date.now.formatted(Self.iso), cloudConnected: cloudConnected, deviceId: deviceId, fits: true, letters: true)
        }) else { return nil }
        let documents = try Self.readUploadSavePlanJson(plan).documents
        return Dictionary(documents.map { ($0.fileId, $0.fields.contentMd) }, uniquingKeysWith: { first, _ in first })
    }
}
