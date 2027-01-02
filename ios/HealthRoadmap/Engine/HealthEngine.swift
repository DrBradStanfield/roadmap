import Foundation
import JavaScriptCore

actor HealthEngine {
    enum EngineError: LocalizedError {
        case missingBundle
        case loadFailed(String)
        case callFailed(String, reason: FailedReason = .engineError)
        /// User-facing refusal message from the engine.
        /// `existingId`: the row holding the day for slot-occupied Replace.
        case refused(String, reason: RefusalReason? = nil, existingId: String? = nil)
        case cloud(CloudReason)
        /// The one cloud failure whose message is for the person.
        /// `onSwitch` is the message after a switch.
        case differentRecord(String, onSwitch: String? = nil)

        init(_ failure: EngineFailure) {
            switch failure {
            case .refused(let reason, let message, let existingId): self = .refused(message, reason: reason, existingId: existingId)
            case .cloud(.differentRecord, let message, let onSwitch): self = .differentRecord(message, onSwitch: onSwitch)
            case .cloud(let reason, _, _): self = .cloud(reason)
            case .failed(let reason, let message): self = .callFailed(message, reason: reason)
            }
        }

        var errorDescription: String? {
            switch self {
            case .missingBundle: "The engine is missing. Run `node ios/scripts/build-engine.mjs`, then build again."
            // Never show engine exception text to the user.
            case .loadFailed: "Something went wrong as the app started. Close it and open it again."
            case .callFailed, .cloud: "Something went wrong inside the app."
            case .refused(let words, _, _), .differentRecord(let words, _): words
            }
        }
    }

    // Only this queue may touch the JSContext, including timers and network callbacks.
    nonisolated let queue: DispatchSerialQueue
    nonisolated var unownedExecutor: UnownedSerialExecutor { queue.asUnownedSerialExecutor() }

    private let context: JSContext
    private let exports: JSValue
    nonisolated let hasMedicineDoors: Bool
    let natives: EngineNatives
    /// Every way in asks it, and so does each part built on this engine.
    nonisolated let gate: PartsGate
    /// Ends each caller still waiting on a door's promise.
    private var waiting: [UUID: (any Error) -> Void] = [:]
    // Set while a downloaded engine is on trial.
    @MainActor var trial: EngineTrial?
    // App Store storefront country code. Nil until StoreKit provides one.
    private(set) var storefront: String?
    var figures: [LibraryFigureKey: SceneArt] = [:]

    init(bundle: Bundle = .main, session: URLSession = EngineHTTP.shared) throws {
        guard let url = bundle.url(forResource: "health-engine", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8)
        else { throw EngineError.missingBundle }
        try self.init(source: source, sourceURL: url, session: session)
    }

    /// `quarantined`: self-test context whose natives refuse every request and hold no token.
    init(source: String, sourceURL: URL?, session: URLSession = EngineHTTP.shared, quarantined: Bool = false) throws {
        let queue = DispatchSerialQueue(label: "engine", qos: .userInitiated)
        self.queue = queue
        let gate = PartsGate()
        self.gate = gate
        (context, exports, natives, hasMedicineDoors) = try queue.sync {
            guard let context = JSContext() else { throw EngineError.missingBundle }

            // A bare JSContext has no console. Drop console messages so logs never carry health values.
            context.evaluateScript("var console = { log() {}, info() {}, warn() {}, error() {}, debug() {} };")
            // Bare JSContext lacks crypto.randomUUID(), which health-core needs for row IDs.
            let randomUUID: @convention(block) () -> String = { UUID().uuidString.lowercased() }
            context.setObject(["randomUUID": randomUUID], forKeyedSubscript: "crypto" as NSString)
            let natives = EngineNatives(session: session, queue: queue, gate: gate, quarantined: quarantined)
            natives.install(in: context)
            context.evaluateScript(source, withSourceURL: sourceURL)
            if let exception = context.exception { throw EngineError.loadFailed(exception.toString()) }

            guard let exports = context.objectForKeyedSubscript("HealthEngine"), !exports.isUndefined
            else { throw EngineError.loadFailed("HealthEngine is not defined") }
            let available = Self.medicineDoorsAvailable { exports.objectForKeyedSubscript($0)?.isUndefined == false }
            return (context, exports, natives, available)
        }
    }

    func useStorefront(_ code: String?) {
        storefront = code
    }

    func attach(_ port: CloudPort?, phone: PhoneFiles) {
        natives.cloud = port
        natives.phone = phone
    }

    func perform<T: Sendable>(_ body: @Sendable (isolated HealthEngine) throws -> T) throws -> T {
        try gate.check()
        return try body(self)
    }

    /// Stops this engine for good: no timer, request or token answer reaches its JavaScript again, and whoever still
    /// waits on a door gets an error. False, and nothing changes, unless the gate is frozen and its admitted work done.
    func retire() -> Bool {
        guard gate.retire() else { return false }
        natives.retire()
        let ends = Array(waiting.values)
        waiting = [:]
        for end in ends { end(PartsGate.Closed()) }
        return true
    }

    // CloudSync relies on FIFO order to attach before later engine calls. A retired engine runs none of it.
    nonisolated func enqueue(_ body: @escaping @Sendable (isolated HealthEngine) -> Void) {
        let run = unsafeBitCast(body, to: (@Sendable (HealthEngine) -> Void).self)
        queue.async { [gate] in if !gate.retired { run(self) } }
    }

    // screen, plan and history take per-test units as JSON. Use "{}" for none.
    func screen(recordJSON: String, now: Date, deviceId: String, units: String = "{}") throws -> Drawn {
        // Only an engine that also sends the labels lays out a page for this app.
        let laysOut: Bool? = exports.objectForKeyedSubscript("phoneWordsJson")?.isUndefined == false ? true : nil
        let answer = try doorScreenJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId, unitsJson: units,
                                     isUS: storefront == AppStoreCountry.us, market: storefront, includeLayout: laysOut, hasSettings: laysOut)
        return Drawn(myData: answer.myData, plan: answer.plan.state, topics: answer.plan.topics, movedRecord: answer.movedRecord,
                     screeningViews: answer.plan.screeningViews ?? [], questions: answer.plan.questions, layout: answer.layout?.value, erase: answer.erase)
    }

    struct Drawn: Sendable {
        let myData: MyData
        let plan: PlanState
        // If missing or unreadable, draw every card under Other.
        let topics: TopicLayout?
        // Persist the migrated record once if reading moved blood tests into one table.
        let movedRecord: String?
        // Dr Brad’s fixed screening notes, the same for every record.
        var screeningViews: [ScreeningView] = []
        // Nil if missing or unreadable. Show no question row.
        var questions: QuestionCards?
        // The engine's order for My health. Nil if missing or unreadable, and the app draws its own.
        var layout: HealthLayout?
        // The record's erase identity. Older engines leave it out.
        var erase: String?
    }

    func plan(recordJSON: String, now: Date, deviceId: String, units: String = "{}") throws -> String {
        try doorPlanJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId, unitsJson: units)
    }

    // Pass the full BCP 47 tag, including region overrides, for starting units.
    func newRecord(now: Date, deviceId: String, locale: Locale = .current, timeZone: TimeZone = .current) throws -> String {
        try doorNewRecordJson(nowIso: now.formatted(Self.iso), deviceId: deviceId, locale: locale.identifier(.bcp47), timeZone: timeZone.identifier)
    }

    // "si" or "conventional". If unavailable, keep the record’s starting units.
    func regionUnits(locale: Locale = .current, timeZone: TimeZone = .current) throws -> String? {
        var components = Locale.Components(locale: locale)
        components.measurementSystem = nil
        let region = Locale(components: components).measurementSystem.identifier
        return try doorPhoneUnitSystem(locale: locale.identifier(.bcp47), timeZone: timeZone.identifier,
                                       measurement: locale.measurementSystem.identifier, regionMeasurement: region)
    }

    func labResultsRulesVersion() throws -> Int? {
        struct Rules: Decodable { let version: Int }
        guard let json = try doorLabResultsRulesJson() else { return nil }
        return try JSONDecoder().decode(Rules.self, from: Data(json.utf8)).version
    }

    func apply(_ edit: RecordEdit, to recordJSON: String, now: Date, deviceId: String) throws -> EditOutcome {
        let editJSON = String(decoding: try JSONEncoder().encode(edit), as: UTF8.self)
        return try doorApplyEditJson(recordJson: recordJSON, editJson: editJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId, unitsJson: "{}")
    }

    func healthWrites(recordJSON: String, now: Date, deviceId: String) throws -> [HealthWrite] {
        try doorHealthWritesJson(recordJson: recordJSON, nowIso: now.formatted(Self.iso), deviceId: deviceId)
    }

    // History includes corrections, newest first. Use series "lab" for a lab series key.
    func history(recordJSON: String, metric: String, now: Date, deviceId: String, units: String = "{}", series: String? = nil) throws -> MetricHistory {
        try doorHistoryJson(recordJson: recordJSON, metric: metric, nowIso: now.formatted(Self.iso), deviceId: deviceId, unitsJson: units, series: series)
    }

    func labSearch(_ text: String) throws -> [LabSearchMatch]? {
        guard let json = try doorLabSearchJson(text: text) else { return nil }
        return try Self.readLabSearchJson(json)
    }

    func bpSysAdvance(systolic: String, diastolic: String) throws -> BpAdvance? {
        try doorBpSysAdvance(systolic: systolic, diastolic: diastolic).map(Self.readBpSysAdvance)
    }

    func phoneHolds(_ phoneJSON: String, shown: String, now: Date, deviceId: String) throws -> Bool {
        try doorPhoneHoldsJson(phoneJson: phoneJSON, shownJson: shown, nowIso: now.formatted(Self.iso), deviceId: deviceId).map(Self.readPhoneHoldsJson) ?? false
    }

    func documentOriginal(id: String) async throws -> Data? {
        try await doorDocumentOriginal(id: id) { EngineNatives.data($0) ?? Data() }
    }

    // Check availability without calling a door that can change the open record.
    func optionalCall(_ name: String) -> Bool {
        checkJSThread()
        guard let function = exports.objectForKeyedSubscript(name) else { return false }
        return !function.isUndefined
    }

    /// Minutes between update checks. Nil when the engine gives none; EngineRelease.checkInterval bounds it.
    func updateCheckMinutes() -> Double? {
        guard (try? gate.check()) != nil, let minutes = exports.objectForKeyedSubscript("updateCheckMinutes"), minutes.isNumber else { return nil }
        return minutes.toDouble()
    }

    // Optional doors are outside the bridge hash. Treat a missing door as unavailable.
    func optionalCall(_ name: String, _ arguments: [Any]) throws -> String? {
        try gate.check()
        guard optionalCall(name) else { return nil }
        return try call(name, arguments)
    }

    func optionalCall<T: Sendable>(_ name: String, _ arguments: [Any], read: @escaping (JSValue) throws -> T) async throws -> T? {
        try gate.check()
        guard optionalCall(name) else { return nil }
        return try await callAsync(name, arguments, read: read)
    }

    // `from` and `to` take "si" or "conventional".
    // Use the unrounded value for edits and text for display.
    func convert(_ value: Double, metric: String, from: String, to: String) throws -> UnitConversion {
        try doorConvertJson(metric: metric, value: value, from: from, to: to)
    }

    // Read refusal fields only for the door that declares them.
    func call(_ name: String, _ arguments: [Any], refusal: (any DeclaredRefusal.Type)? = nil) throws -> String {
        try Self.text(answered(callValue(name, arguments), refusal: refusal))
    }

    private func answered(_ result: JSValue, refusal: (any DeclaredRefusal.Type)? = nil) throws -> JSValue {
        guard result.isObject, let ok = try reading({ result.objectForKeyedSubscript("ok") }), ok.isBoolean else { return result }
        guard !ok.toBool() else { return try reading { result.objectForKeyedSubscript("value") } ?? JSValue(undefinedIn: context) }
        let json = try reading { context.objectForKeyedSubscript("JSON").invokeMethod("stringify", withArguments: [result]) }
        let data = Data(try Self.text(json).utf8)
        let error = EngineError(try JSONDecoder().decode(EngineFailure.self, from: data))
        if let refusal, let declared = try? JSONDecoder().decode(refusal, from: data), let thrown = declared.thrown(for: error) {
            throw thrown
        }
        throw error
    }

    /// Clears `context.exception` after a JS throw so the next call never reads a stale exception.
    /// JavaScriptCore turns a throwing getter into no value rather than setting `context.exception`.
    private func reading<T>(_ body: () -> T) throws -> T {
        let value = body()
        if let exception = context.exception {
            context.exception = nil
            throw EngineError.callFailed(exception.toString())
        }
        return value
    }

    // JSValue.toString() can turn undefined and objects into text.
    static func text(_ value: JSValue?) throws -> String {
        guard let value, value.isString, let text = value.toString() else { throw EngineError.callFailed("the engine returned no text") }
        return text
    }

    // Only for promises that settle in this call.
    // JavaScriptCore runs pending promise jobs before returning.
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

    func callAsync(_ name: String, _ arguments: [Any]) async throws -> String {
        try await settle(callValue(name, arguments))
    }

    func callAsync<T: Sendable>(_ name: String, _ arguments: [Any], read: @escaping (JSValue) throws -> T) async throws -> T {
        try await settle(callValue(name, arguments), read: read)
    }

    var undefinedArgument: JSValue { JSValue(undefinedIn: context) }

    func arrayBuffer(_ data: Data) -> JSValue {
        EngineNatives.arrayBuffer(data, in: context)
    }

    func evaluate(_ script: String) throws -> JSValue {
        checkJSThread()
        try gate.check()
        let result = context.evaluateScript(script)
        if let exception = context.exception {
            context.exception = nil
            throw EngineError.callFailed(exception.toString())
        }
        return result ?? JSValue(undefinedIn: context)
    }

    func settle(_ value: JSValue) async throws -> String {
        try await settle(value, read: Self.text)
    }

    func settle<T: Sendable>(_ value: JSValue, read: @escaping (JSValue) throws -> T) async throws -> T {
        checkJSThread()
        return try await withCheckedThrowingContinuation { (done: CheckedContinuation<T, Error>) in
            let id = UUID()
            waiting[id] = { done.resume(throwing: $0) }
            let fulfilled: @convention(block) (JSValue) -> Void = { answer in
                guard self.waiting.removeValue(forKey: id) != nil else { return }
                done.resume(with: Result { try read(try self.answered(answer)) })
            }
            // A rejection must resume the continuation or Swift waits forever.
            let rejected: @convention(block) (JSValue) -> Void = { error in
                guard self.waiting.removeValue(forKey: id) != nil else { return }
                let message = error.isObject ? error.objectForKeyedSubscript("message")?.toString() : nil
                done.resume(throwing: EngineError.callFailed(message ?? error.toString()))
            }
            let promise = context.objectForKeyedSubscript("Promise").invokeMethod("resolve", withArguments: [value])
            promise?.invokeMethod("then", withArguments: [unsafeBitCast(fulfilled, to: AnyObject.self), unsafeBitCast(rejected, to: AnyObject.self)])
        }
    }

    private func callValue(_ name: String, _ arguments: [Any]) throws -> JSValue {
        checkJSThread()
        try gate.check()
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

    /// `queue.sync` from main passes `.onQueue(queue)`, so both preconditions are required.
    private func checkJSThread() {
        #if DEBUG
        dispatchPrecondition(condition: .onQueue(queue))
        dispatchPrecondition(condition: .notOnQueue(.main))
        #endif
    }

    // Match JavaScript’s toISOString(), including milliseconds.
    static let iso = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
}

extension ScreenPlan: Decodable {
    enum CodingKeys: CodingKey { case sections, tiles, error, planError, topics, screeningViews, questions }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // Unreadable sections must not blank My health. Unreadable tiles must not blank the plan.
        tiles = (try? c.decode([StatTile].self, forKey: .tiles)) ?? []
        planError = (try? c.decodeIfPresent(Bool.self, forKey: .planError)) == true
        topics = (try? c.decodeIfPresent(TopicLayout.self, forKey: .topics)) ?? nil
        screeningViews = (try? c.decodeIfPresent([ScreeningView].self, forKey: .screeningViews)) ?? []
        questions = (try? c.decodeIfPresent(QuestionCards.self, forKey: .questions)) ?? nil
        do {
            (sections, error) = (try c.decodeIfPresent([PlanSection].self, forKey: .sections), try c.decodeIfPresent(String.self, forKey: .error))
        } catch {
            (sections, self.error) = (nil, "the cards could not be read: \(error)")
        }
    }

    var state: PlanState {
        if let sections { return .planned(tiles: tiles ?? [], sections: sections) }
        if planError == true { return .needsDetails }
        return .failed(HealthEngine.EngineError.callFailed(error ?? "no cards").localizedDescription)
    }
}
