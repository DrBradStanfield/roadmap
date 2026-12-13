import Foundation
import JavaScriptCore

/// Runs health-core, the web's own engine, in JavaScriptCore (ios/architecture.md D2).
/// JSON in, JSON out: the record goes in as text and the plan comes back as text,
/// so the app and the web compute from one source of clinical truth.
/// An actor on its own serial queue: the JSContext is made there and touched only
/// there, so engine work never holds up the main thread (Brad 2026-10-22).
actor HealthEngine {
    enum EngineError: LocalizedError {
        case missingBundle
        case loadFailed(String)
        /// `reason`: the failure's (I-10); invalid-record when the record is not JSON or not a record's shape.
        case callFailed(String, reason: FailedReason = .engineError)
        /// The engine's words for the person (its `Refusal`, ios/engine/my-data.ts), shown as they are.
        /// `existingId`: the row holding the day, for the slot-occupied Replace.
        case refused(String, reason: RefusalReason? = nil, existingId: String? = nil)
        /// The cloud's failure (I-10, US-25 AC52): the app says it in its own words, by reason
        /// (SyncProblem, RecordStore+Documents' `failure`).
        case cloud(CloudReason)

        /// A door's failure (contract.ts FAILURE, US-25 AC49) as the error the app reads.
        init(_ failure: EngineFailure) {
            switch failure {
            case .refused(let reason, let message, let existingId): self = .refused(message, reason: reason, existingId: existingId)
            case .cloud(let reason, _): self = .cloud(reason)
            case .failed(let reason, let message): self = .callFailed(message, reason: reason)
            }
        }

        var errorDescription: String? {
            switch self {
            case .missingBundle: "The engine is missing. Run `node ios/scripts/build-engine.mjs`, then build again."
            // Plain words only: the reason is the engine's exception text, for code (SyncProblem, tests), never the person (US-25 AC6b).
            case .loadFailed: "Something went wrong as the app started. Close it and open it again."
            case .callFailed, .cloud: "Something went wrong inside the app."
            case .refused(let words, _, _): words
            }
        }
    }

    /// The one queue the engine runs on: its executor, its timers and its network answers.
    nonisolated let queue: DispatchSerialQueue
    nonisolated var unownedExecutor: UnownedSerialExecutor { queue.asUnownedSerialExecutor() }

    private let context: JSContext
    /// The global `HealthEngine` the bundle sets (ios/engine/bundle.ts): entry.ts's doors, the
    /// envelope doors answering `{ok, value}` or the failure (US-25 AC49).
    private let exports: JSValue
    /// HTTP, timers and the cloud calls the engine reaches Swift through.
    let natives: EngineNatives
    /// Set when this is a downloaded engine on trial (EngineBoot, US-25 AC18).
    @MainActor var trial: EngineTrial?
    /// Whether the App Store storefront is the US (US-61, `AppStoreCountry`): every screen
    /// draw passes it, so the plan's supplement cards show Dr Brad's products to a known adult.
    private(set) var storefrontIsUS = false

    /// The engine shipped in the app. `session`: the URLSession the engine's fetch
    /// runs on (EngineHTTP's own by default); tests pass a stubbed one.
    init(bundle: Bundle = .main, session: URLSession = EngineHTTP.shared) throws {
        guard let url = bundle.url(forResource: "health-engine", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8)
        else { throw EngineError.missingBundle }
        try self.init(source: source, sourceURL: url, session: session)
    }

    /// An engine from source text: the bundled one, or a verified download (EngineBoot).
    /// `quarantined`: a self-test context whose natives refuse every request and hold
    /// no token (US-25 AC18).
    init(source: String, sourceURL: URL?, session: URLSession = EngineHTTP.shared, quarantined: Bool = false) throws {
        // Made on the engine's queue, the only one that ever touches it.
        let queue = DispatchSerialQueue(label: "engine", qos: .userInitiated)
        self.queue = queue
        (context, exports, natives) = try queue.sync {
            guard let context = JSContext() else { throw EngineError.missingBundle }

            // A bare JSContext has no console. The engine may log a warning; drop it,
            // because a log line must never carry a health value.
            context.evaluateScript("var console = { log() {}, info() {}, warn() {}, error() {}, debug() {} };")
            // Nor has it `crypto`, and health-core gives every new row a fresh
            // `crypto.randomUUID()` (FHIR rule 5). The phone's own UUID stands in.
            let randomUUID: @convention(block) () -> String = { UUID().uuidString.lowercased() }
            context.setObject(["randomUUID": randomUUID], forKeyedSubscript: "crypto" as NSString)
            // fetch, timers and text coding for the cloud adapters (ios/engine/shim.ts).
            let natives = EngineNatives(session: session, queue: queue, quarantined: quarantined)
            natives.install(in: context)
            context.evaluateScript(source, withSourceURL: sourceURL)
            if let exception = context.exception { throw EngineError.loadFailed(exception.toString()) }

            guard let exports = context.objectForKeyedSubscript("HealthEngine"), !exports.isUndefined
            else { throw EngineError.loadFailed("HealthEngine is not defined") }
            return (context, exports, natives)
        }
    }

    /// The storefront's country changed (US-61): the next draw follows it.
    func useStorefront(isUS: Bool) {
        storefrontIsUS = isUS
    }

    /// Where the engine reaches the phone: tokens and news on the main actor, the
    /// record file and the pending marker as plain files here (US-25 AC11).
    func attach(_ port: CloudPort?, phone: PhoneFiles) {
        natives.cloud = port
        natives.phone = phone
    }

    /// Runs `body` on the engine's queue and answers when it is done, never holding the caller.
    func perform<T: Sendable>(_ body: @Sendable (isolated HealthEngine) throws -> T) rethrows -> T {
        try body(self)
    }

    /// Puts `body` on the engine's queue without waiting. The queue runs in order, so it
    /// runs before any engine call asked for after this one (CloudSync's attach at launch).
    nonisolated func enqueue(_ body: @escaping @Sendable (isolated HealthEngine) -> Void) {
        let run = unsafeBitCast(body, to: (@Sendable (HealthEngine) -> Void).self)
        queue.async { run(self) }
    }

    /// What My health shows for a record, from one engine call (`screenJson`):
    /// one read and one plan, so the two always show the same record (US-25 AC2). The plan
    /// half carries how long the engine took to plan (D2's plan budget). A plan the engine
    /// cannot make never blanks My health; tiles it cannot draw come back empty, never blanking
    /// the plan. My health's rows the engine cannot draw throw the whole call.
    /// `units`: the phone's per-test units as JSON (UnitChoices, US-25 AC17e); "{}" for none.
    func screen(recordJSON: String, now: Date, deviceId: String, units: String = "{}") throws -> Drawn {
        let answer = try doorScreenJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId, unitsJson: units, isUS: storefrontIsUS)
        return Drawn(myData: answer.myData, plan: answer.plan.state, topics: answer.plan.topics, movedRecord: answer.movedRecord,
                     screeningViews: answer.plan.screeningViews ?? [])
    }

    /// One record as the screens show it: My health's rows and the plan, from the same engine call.
    struct Drawn: Sendable {
        let myData: MyData
        let plan: PlanState
        /// The plan's cards by topic for My health (US-73 AC3, `plan.topics`); nil when the engine
        /// could not lay them out, and the tab then draws every card under Other.
        let topics: TopicLayout?
        /// The record as text when reading it moved its blood tests into one table (US-66 AC14):
        /// opening the phone's file writes it once. nil when nothing moved, and from an engine before it.
        let movedRecord: String?
        /// Dr Brad's screening views (US-77, `plan.screeningViews`): the same fixed notes for every record; none
        /// from an engine before them.
        var screeningViews: [ScreeningView] = []
    }

    /// The plan for a record, as the engine's JSON.
    /// `units`: the phone's per-test units as JSON (UnitChoices, US-25 AC17e); "{}" for none.
    func plan(recordJSON: String, now: Date, deviceId: String, units: String = "{}") throws -> String {
        try doorPlanJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId, unitsJson: units)
    }

    /// A first-launch record, as JSON. Units follow the phone's region, which health-core reads
    /// from the full BCP 47 tag, a keyword or region override included (US-05 AC7).
    func newRecord(now: Date, deviceId: String, locale: Locale = .current, timeZone: TimeZone = .current) throws -> String {
        try doorNewRecordJson(nowIso: now.formatted(Self.iso), deviceId: deviceId, locale: locale.identifier(.bcp47), timeZone: timeZone.identifier)
    }

    /// The units a new record starts in, "si" or "conventional" (US-54 AC6, US-05 AC8): health-core's
    /// `phoneUnitSystem` for the phone's tag, time zone, measurement system and its region's own one.
    /// The app always runs an engine at least as new as its bundled one (EngineBoot refuses an
    /// over-the-air version not above it), so the door is there. Only a broken engine lacks it or
    /// throws: then `newRecordJson`'s region answer, never a Swift copy of the rule.
    func regionUnits(locale: Locale = .current, timeZone: TimeZone = .current) throws -> String? {
        var components = Locale.Components(locale: locale)
        components.measurementSystem = nil
        let region = Locale(components: components).measurementSystem.identifier
        if let units = try? doorPhoneUnitSystem(locale: locale.identifier(.bcp47), timeZone: timeZone.identifier,
                                                measurement: locale.measurementSystem.identifier, regionMeasurement: region) {
            return units
        }
        return try newRecordUnits(locale: locale, timeZone: timeZone)
    }

    /// A measurement row's stored value, in SI (kilograms for a weight), by the engine's
    /// `measurementValueJson` (lead I-5): the screens' values are rounded for display, so
    /// 72.57 kg would come back as 160 lb. nil for no such row. Only an engine without the
    /// door (a broken one, as for `regionUnits`) has the row read from the record itself.
    func storedValue(rowId: String, recordJSON: String, now: Date = .now, deviceId: String) throws -> Double? {
        struct Stored: Decodable { let value: Double? }
        guard let json = try? doorMeasurementValueJson(recordJson: recordJSON, rowId: rowId, nowIso: now.formatted(Self.iso), deviceId: deviceId) else {
            return EngineSelfTest.rows(recordJSON, "measurements")?.first { $0["id"] as? String == rowId }?["value"] as? Double
        }
        return try JSONDecoder().decode(Stored.self, from: Data(json.utf8)).value
    }

    /// The lab results rules version (US-72, lead M1): health-core's `HEALTH_RECORDS_RULES_VERSION`
    /// through `labResultsRulesJson`, 4 when the door was added. nil from an engine without the door,
    /// which the app never runs (EngineBoot takes only an over-the-air engine above the bundled one).
    func labResultsRulesVersion() throws -> Int? {
        struct Rules: Decodable { let version: Int }
        guard let json = try doorLabResultsRulesJson() else { return nil }
        return try JSONDecoder().decode(Rules.self, from: Data(json.utf8)).version
    }

    /// The units health-core's `detectUnitSystem` gives a region and time zone ("si" or
    /// "conventional"), the web's first-visit rule (US-05 AC5): the units of a first-launch record.
    func newRecordUnits(locale: Locale, timeZone: TimeZone) throws -> String? {
        let record = try newRecord(now: .now, deviceId: "region", locale: locale, timeZone: timeZone)
        let file = try JSONSerialization.jsonObject(with: Data(record.utf8)) as? [String: Any]
        return (file?["profile"] as? [String: Any])?["unitSystem"] as? String
    }

    /// Applies one edit with health-core's own write rules. The record passed in is not changed.
    func apply(_ edit: RecordEdit, to recordJSON: String, now: Date, deviceId: String, units: String = "{}") throws -> EditOutcome {
        let editJSON = String(decoding: try JSONEncoder().encode(edit), as: UTF8.self)
        return try doorApplyEditJson(recordJson: recordJSON, editJson: editJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId, unitsJson: units)
    }

    /// The values a person entered that belong in Apple Health (US-25 AC14, device-export.ts).
    func healthWrites(recordJSON: String, now: Date, deviceId: String) throws -> [HealthWrite] {
        try doorHealthWritesJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    /// Every value recorded for one metric, newest first, corrections included (US-25 AC9).
    /// `series` "lab": `metric` is a lab test's series key, its page's history (US-25 AC25).
    func history(recordJSON: String, metric: String, now: Date, deviceId: String, units: String = "{}", series: String? = nil) throws -> MetricHistory {
        try doorHistoryJson(recordJson: recordJSON, metric: metric, nowIso: now.formatted(Self.iso), deviceId: deviceId, unitsJson: units, series: series)
    }

    /// The core and catalogue blood tests a typed name finds, best first (US-73 AC8,
    /// `labSearchJson`); nil from an engine without that door: no search.
    func labSearch(_ text: String) throws -> [LabSearchMatch]? {
        guard let json = try doorLabSearchJson(text: text) else { return nil }
        return try Self.readLabSearchJson(json)
    }

    /// Whether a typed systolic moves the focus on (US-02 AC12, the optional door
    /// `bpSysAdvance`); nil from an engine without the door, or a word it does not know: no move.
    func bpSysAdvance(systolic: String, diastolic: String) throws -> SystolicAdvance.Word? {
        try doorBpSysAdvance(systolic: systolic, diastolic: diastolic).flatMap(SystolicAdvance.Word.init(rawValue:))
    }

    /// A listed document's original from the open cloud, by the document's id (US-73 AC12,
    /// `documentOriginal`); nil from an engine without that door. Throws when no cloud is open,
    /// the record names no original, or the cloud cannot give it.
    func documentOriginal(id: String) async throws -> Data? {
        try await doorDocumentOriginal(id: id) { EngineNatives.data($0) ?? Data() }
    }

    /// Calls an optional door (bridge-optional.json `optionalDoors`, D3): one the hashed contract
    /// leaves out, so the bridge id stays. A door the engine lacks answers nil, the feature
    /// unavailable, never a crash. The app normally runs an engine at least as new as its bundled
    /// one, so the nil is insurance, not the expected path; but safety rests on it, not on that.
    /// The app's only way to an optional door (EngineBridgeContractTests).
    func optionalCall(_ name: String, _ arguments: [Any]) throws -> String? {
        checkJSThread()
        guard let function = exports.objectForKeyedSubscript(name), !function.isUndefined else { return nil }
        return try call(name, arguments)
    }

    /// `optionalCall` for a door that answers a Promise: `read` makes the settled value Swift's.
    func optionalCall<T: Sendable>(_ name: String, _ arguments: [Any], read: @escaping (JSValue) throws -> T) async throws -> T? {
        checkJSThread()
        guard let function = exports.objectForKeyedSubscript(name), !function.isUndefined else { return nil }
        return try await callAsync(name, arguments, read: read)
    }

    /// A typed value in the other units, by health-core's factors (`convertJson`): onboarding's
    /// unit switches are for entry only (US-54 AC6). `from`, `to`: "si" or "conventional".
    /// The answer: `value` unrounded, for an edit; `text` as the record shows it; `feetInches` for a height.
    func convert(_ value: Double, metric: String, from: String, to: String) throws -> UnitConversion {
        try doorConvertJson(metric: metric, value: value, from: from, to: to)
    }

    /// Calls an engine function that returns text, turning a JavaScript exception into a Swift error.
    func call(_ name: String, _ arguments: [Any]) throws -> String {
        try Self.text(answered(callValue(name, arguments)))
    }

    /// A door's answer read through the envelope: a door marked `envelope` (contract.ts, US-25 AC49,
    /// AC51) answers `{ok: true, value}`, here its value, or its failure, thrown as `EngineError(failure)`;
    /// a Promise door resolves it. Any other answer is itself.
    private func answered(_ result: JSValue) throws -> JSValue {
        guard result.isObject, let ok = try reading({ result.objectForKeyedSubscript("ok") }), ok.isBoolean else { return result }
        guard !ok.toBool() else { return try reading { result.objectForKeyedSubscript("value") } ?? JSValue(undefinedIn: context) }
        let json = try reading { context.objectForKeyedSubscript("JSON").invokeMethod("stringify", withArguments: [result]) }
        throw EngineError(try JSONDecoder().decode(EngineFailure.self, from: Data(try Self.text(json).utf8)))
    }

    /// `body`'s answer, or `callFailed` when reading the answer raised a JavaScript exception (a toJSON
    /// that throws); the exception is cleared, so the next call never reads it. A getter that throws
    /// raises none: JavaScriptCore reads it as no value, so the answer has no text.
    private func reading<T>(_ body: () -> T) throws -> T {
        let value = body()
        if let exception = context.exception {
            context.exception = nil
            throw EngineError.callFailed(exception.toString())
        }
        return value
    }

    /// A door's answer as text: an undefined or non-string answer throws, never reads as "" or as
    /// "[object Object]", for a sync door and a Promise door alike (US-25 AC52).
    static func text(_ value: JSValue?) throws -> String {
        guard let value, value.isString, let text = value.toString() else { throw EngineError.callFailed("the engine returned no text") }
        return text
    }

    /// Calls an async door whose Promise settles in the same call, then reads its answer
    /// (`settledJson`) without awaiting. JavaScriptCore runs pending promise work before a
    /// call returns, so the answer is there; "pending" would mean it was not. The answer is the
    /// envelope (US-25 AC51): its value, or its failure, thrown as `EngineError(failure)`.
    /// A `SettledWhole` answer is read from the whole envelope: its value and the optional fields beside it.
    func settled<T: Decodable>(_ type: T.Type, _ name: String, _ arguments: [Any]) throws -> T {
        _ = try call(name, arguments)
        let json = Data(try doorSettledJson().utf8)
        guard try JSONDecoder().decode(Ok.self, from: json).ok else { throw EngineError(try JSONDecoder().decode(EngineFailure.self, from: json)) }
        if T.self is SettledWhole.Type { return try JSONDecoder().decode(T.self, from: json) }
        guard let value = try JSONDecoder().decode(Settled<T>.self, from: json).value else { throw EngineError.callFailed("no answer") }
        return value
    }

    private struct Ok: Decodable {
        let ok: Bool
    }

    private struct Settled<T: Decodable>: Decodable {
        let value: T?
    }

    /// Calls an engine function that returns a Promise of text, and waits for it.
    func callAsync(_ name: String, _ arguments: [Any]) async throws -> String {
        try await settle(callValue(name, arguments))
    }

    /// Calls an engine function that returns a Promise, and answers what `read` makes
    /// of the settled value on the engine's queue (the cloud doors' `stamped`: the
    /// answer's text and the order it resolved in).
    func callAsync<T: Sendable>(_ name: String, _ arguments: [Any], read: @escaping (JSValue) throws -> T) async throws -> T {
        try await settle(callValue(name, arguments), read: read)
    }

    /// `data` as an ArrayBuffer in this engine's context, for a door that takes bytes.
    func arrayBuffer(_ data: Data) -> JSValue {
        EngineNatives.arrayBuffer(data, in: context)
    }

    /// Runs a script in the engine's context: the self-test reads the bundle's globals
    /// with it, and tests reach the shim directly.
    func evaluate(_ script: String) throws -> JSValue {
        checkJSThread()
        let result = context.evaluateScript(script)
        if let exception = context.exception {
            context.exception = nil
            throw EngineError.callFailed(exception.toString())
        }
        return result ?? JSValue(undefinedIn: context)
    }

    /// Waits for a Promise (or takes a plain value) and answers it as text, as strictly as `call`.
    func settle(_ value: JSValue) async throws -> String {
        try await settle(value, read: Self.text)
    }

    /// Waits for a Promise (or takes a plain value) and answers what `read` makes of it. A Promise
    /// door marked `envelope` resolves `{ok: true, value}`, read here, or its failure, thrown as
    /// `EngineError(failure)`, and never rejects (US-25 AC51); since AC53 every Promise door does. A
    /// rejection is kept as a fault, `callFailed` with its message, so a door that breaks that never hangs Swift.
    func settle<T: Sendable>(_ value: JSValue, read: @escaping (JSValue) throws -> T) async throws -> T {
        checkJSThread()
        return try await withCheckedThrowingContinuation { (done: CheckedContinuation<T, Error>) in
            let fulfilled: @convention(block) (JSValue) -> Void = { answer in done.resume(with: Result { try read(try self.answered(answer)) }) }
            let rejected: @convention(block) (JSValue) -> Void = { error in
                let message = error.isObject ? error.objectForKeyedSubscript("message")?.toString() : nil
                done.resume(throwing: EngineError.callFailed(message ?? error.toString()))
            }
            let promise = context.objectForKeyedSubscript("Promise").invokeMethod("resolve", withArguments: [value])
            promise?.invokeMethod("then", withArguments: [unsafeBitCast(fulfilled, to: AnyObject.self), unsafeBitCast(rejected, to: AnyObject.self)])
        }
    }

    private func callValue(_ name: String, _ arguments: [Any]) throws -> JSValue {
        checkJSThread()
        guard let function = exports.objectForKeyedSubscript(name), !function.isUndefined else {
            throw EngineError.callFailed("HealthEngine.\(name) is not defined")
        }
        let result = function.call(withArguments: arguments)
        if let exception = context.exception {
            context.exception = nil
            throw EngineError.callFailed(exception.toString())
        }
        return result ?? JSValue(undefinedIn: context)
    }

    /// Debug builds: JavaScript runs on the engine's queue and never on the main thread
    /// (US-25 AC21b). A `queue.sync` from main would pass the first check but not the second.
    private func checkJSThread() {
        #if DEBUG
        dispatchPrecondition(condition: .onQueue(queue))
        dispatchPrecondition(condition: .notOnQueue(.main))
        #endif
    }

    /// The instant format JavaScript's `toISOString` writes, milliseconds included.
    static let iso = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
}

extension ScreenPlan: Decodable {
    enum CodingKeys: CodingKey { case sections, tiles, error, planError, usProducts, topics, screeningViews }
    /// Sections decode strictly: sections Swift cannot read fail the plan, never My health.
    /// A tile Swift cannot read leaves no tiles, never a blank plan.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tiles = (try? c.decode([StatTile].self, forKey: .tiles)) ?? []
        planError = (try? c.decodeIfPresent(Bool.self, forKey: .planError)) == true
        usProducts = (try? c.decodeIfPresent([PlanSection].self, forKey: .usProducts)) ?? nil
        topics = (try? c.decodeIfPresent(TopicLayout.self, forKey: .topics)) ?? nil
        screeningViews = (try? c.decodeIfPresent([ScreeningView].self, forKey: .screeningViews)) ?? []
        do {
            (sections, error) = (try c.decodeIfPresent([PlanSection].self, forKey: .sections), try c.decodeIfPresent(String.self, forKey: .error))
        } catch {
            (sections, self.error) = (nil, "the cards could not be read: \(error)")
        }
    }

    var state: PlanState {
        if let sections { return .planned(tiles: tiles ?? [], sections: usProducts ?? sections) }
        if planError == true { return .needsDetails }
        return .failed(HealthEngine.EngineError.callFailed(error ?? "no cards").localizedDescription)
    }
}
