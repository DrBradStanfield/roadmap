import HealthKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC13–AC15 (ios/architecture.md D6): Apple Health readings land in the
/// record through the engine, the anchor moves only after the record is on
/// disk, typed values go back to Health once per version, and a locked phone
/// waits instead of failing. HealthKit itself is faked (`FakeHealthStore`).
@MainActor
final class AppleHealthSyncTests: XCTestCase {
    private var folder: URL!
    private var defaults: UserDefaults!
    private var suite: String!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Apple Health \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        suite = "AppleHealthSyncTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        defaults.removePersistentDomain(forName: suite)
    }

    private func parts() throws -> (RecordStore, HealthEngine) {
        let engine = try HealthEngine()
        return (try RecordStore(folder: folder, engine: engine, deviceId: "test"), engine)
    }

    private func sync(_ store: RecordStore, _ engine: HealthEngine, _ health: FakeHealthStore) -> AppleHealthSync {
        AppleHealthSync(store: store, engine: engine, client: health, memory: HealthSyncMemory(defaults: defaults))
    }

    private static let morning = HealthSample(
        id: UUID(uuidString: "00000000-0000-0000-0000-000000000001")!, metric: "weight", value: 80,
        at: Date(timeIntervalSince1970: 1_792_000_000), timeZone: TimeZone(identifier: "Pacific/Auckland")!)

    private func activeRows(_ store: RecordStore) throws -> [[String: Any]] {
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(store.recordJSON.utf8)) as? [String: Any])
        return (record["measurements"] as? [[String: Any]] ?? []).filter { $0["status"] as? String == "active" }
    }

    func testConnectingImportsReadingsAsAppleHealthRows() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.pending[.weight] = [Self.morning]
        let sync = sync(store, engine, health)

        await sync.connect()

        XCTAssertTrue(health.authorized)
        let rows = try activeRows(store)
        XCTAssertEqual(rows.count, 1)
        XCTAssertEqual(rows.first?["source"] as? String, "apple_health")
        XCTAssertEqual(rows.first?["externalId"] as? String, "00000000-0000-0000-0000-000000000001")
        XCTAssertEqual(store.myData?.vitals.first?.latest?.value, "80.0")
        // On disk, not only on screen.
        XCTAssertEqual(try String(contentsOf: folder.appending(path: "health-roadmap.json"), encoding: .utf8), store.recordJSON)
        guard case .upToDate = sync.status else { return XCTFail("status \(sync.status)") }
    }

    func testTheAnchorMovesOnlyAfterTheRecordIsSaved() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.pending[.weight] = [Self.morning]
        let memory = HealthSyncMemory(defaults: defaults)
        await sync(store, engine, health).connect()
        XCTAssertEqual(memory.anchor(for: .weight), health.anchorData(.weight))

        // A record the app cannot read refuses every write: the anchor must stay
        // put, so the readings come again once the record is readable.
        try "not json".write(to: folder.appending(path: "health-roadmap.json"), atomically: true, encoding: .utf8)
        let (broken, _) = try parts()
        let later = HealthSample(id: UUID(), metric: "waist", value: 90, at: Date(timeIntervalSince1970: 1_792_000_000), timeZone: .gmt)
        health.pending[.waist] = [later]
        let waistAnchor = memory.anchor(for: .waist)
        let brokenSync = sync(broken, engine, health)
        await brokenSync.refresh()
        XCTAssertEqual(memory.anchor(for: .waist), waistAnchor)
        XCTAssertNotEqual(health.anchorData(.waist), waistAnchor, "the fake did hand out a newer anchor")
        guard case .failed = brokenSync.status else { return XCTFail("status \(brokenSync.status)") }
    }

    /// iOS answers a read the person refused with no readings, not an error. Keeping
    /// that answer's anchor would skip every reading already in Health once they allow it.
    func testNoAnchorIsKeptUntilAKindHasGivenReadings() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        let sync = sync(store, engine, health)
        await sync.connect()
        let memory = HealthSyncMemory(defaults: defaults)
        XCTAssertNil(memory.anchor(for: .weight))

        health.pending[.weight] = [Self.morning]
        await sync.refresh()
        XCTAssertNotNil(memory.anchor(for: .weight))
        XCTAssertEqual(try activeRows(store).count, 1)
    }

    /// Health shows only the half of a blood pressure the person allowed. Its anchor
    /// waits for a whole pair, so allowing the other half later brings in the past.
    func testHalfABloodPressureKeepsNoAnchor() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        let sync = sync(store, engine, health)
        await sync.connect()
        let correlation = UUID()
        let at = Date(timeIntervalSince1970: 1_792_000_000)
        health.pending[.bloodPressure] = [HealthSample(id: UUID(), metric: "systolic_bp", value: 130, at: at, pairId: correlation)]
        await sync.refresh()
        XCTAssertNil(HealthSyncMemory(defaults: defaults).anchor(for: .bloodPressure))
        XCTAssertTrue(try activeRows(store).isEmpty)

        health.pending[.bloodPressure] = [
            HealthSample(id: UUID(), metric: "systolic_bp", value: 130, at: at, pairId: correlation),
            HealthSample(id: UUID(), metric: "diastolic_bp", value: 85, at: at, pairId: correlation),
        ]
        await sync.refresh()
        XCTAssertNotNil(HealthSyncMemory(defaults: defaults).anchor(for: .bloodPressure))
        XCTAssertEqual(try activeRows(store).count, 2)
    }

    func testALockedPhoneWaitsAndKeepsItsAnchor() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.pending[.weight] = [Self.morning]
        health.locked = true
        let sync = sync(store, engine, health)
        await sync.connect()
        XCTAssertEqual(sync.status, .waitingForUnlock)
        XCTAssertTrue(try activeRows(store).isEmpty)
        XCTAssertNil(HealthSyncMemory(defaults: defaults).anchor(for: .weight))

        health.locked = false
        await sync.refresh()
        XCTAssertEqual(try activeRows(store).count, 1)
    }

    /// US-54 AC3b (a), orchestrator 2026-10-26: Health's year-old weight, confirmed in
    /// onboarding, is saved as today's Apple Health row, so it is never written back to Health.
    func testAConfirmedStaleHealthWeightIsNeverWrittenBack_US54_AC3b() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.pending[.weight] = [Self.morning]
        let sync = sync(store, engine, health)
        await sync.connect()
        let now = Date(timeIntervalSince1970: 1_792_972_800)
        await XCTAssertSaved(await store.apply(OnboardingSteps.confirmedWeight(kilograms: 80, now: now, timeZone: .gmt)))
        let rows = try activeRows(store)
        XCTAssertEqual(rows.count, 2, "the old reading and today's")
        XCTAssertTrue(rows.allSatisfy { $0["source"] as? String == "apple_health" })
        XCTAssertTrue(rows.contains { ($0["recordedAt"] as? String)?.hasPrefix("2026-10-26") == true }, "dated today")
        await sync.refresh()
        XCTAssertTrue(health.saved.isEmpty, "never written back to Health")
    }

    /// AC3b, re-check: the confirmed weight carries the row's SI value, not the rounded
    /// display: Health's 72.57 kg stays 72.57 on a record shown in pounds.
    func testAConfirmedStaleWeightKeepsItsKilograms_US54_AC3b() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.pending[.weight] = [HealthSample(id: UUID(), metric: "weight", value: 72.57, at: Date(timeIntervalSince1970: 1_700_000_000), timeZone: .gmt)]
        let sync = sync(store, engine, health)
        await sync.connect()
        await XCTAssertSaved(await store.apply(.units("conventional")))
        let row = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" }?.latest)
        XCTAssertNotEqual(row.value, "72.57", "shown in pounds")
        let stored = try await engine.storedValue(rowId: row.id, recordJSON: store.recordJSON, deviceId: "test")
        let kg = try XCTUnwrap(stored)
        XCTAssertEqual(kg, 72.57, accuracy: 1e-9, "the engine's measurementValueJson, lead I-5")
        await XCTAssertSaved(await store.apply(OnboardingSteps.confirmedWeight(kilograms: kg, now: Date(timeIntervalSince1970: 1_792_972_800), timeZone: .gmt)))
        let today = try XCTUnwrap(try activeRows(store).first { ($0["recordedAt"] as? String)?.hasPrefix("2026-10-26") == true })
        XCTAssertEqual(today["value"] as? Double ?? 0, 72.57, accuracy: 1e-9)
    }

    /// US-54 AC12 (lead I-5): the stored value comes from the engine's door; an unknown row is none. An engine
    /// without the door (never run: the bundled floor) gives none, so an untouched stale weight stays on its step.
    @MainActor
    func testTheStoredWeightIsTheEnginesAnswer_US54_AC12() async throws {
        let (store, engine) = try parts()
        await XCTAssertSaved(await store.apply(.units("conventional")))
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 160, day: "2026-10-20")))
        let row = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" }?.latest)
        let door = try await engine.doorMeasurementValueJson(recordJson: store.recordJSON, rowId: row.id, nowIso: Date.now.formatted(HealthEngine.iso), deviceId: "test")
        let stored = try await engine.storedValue(rowId: row.id, recordJSON: store.recordJSON, deviceId: "test")
        let kg = try XCTUnwrap(stored)
        XCTAssertNotNil(door, "the bundled engine has the door")
        XCTAssertEqual(kg, 72.57, accuracy: 0.01, "160 lb stored in kilograms")
        let unknown = try await engine.storedValue(rowId: "no-such-row", recordJSON: store.recordJSON, deviceId: "test")
        XCTAssertNil(unknown)
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let strip = "HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.measurementValueJson; return o; })(HealthEngine);"
        let older = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + strip, sourceURL: nil)
        let none = try await older.storedValue(rowId: row.id, recordJSON: store.recordJSON, deviceId: "test")
        XCTAssertNil(none, "no Swift read of the record behind the door")
        let json = store.recordJSON
        func change(on engine: HealthEngine) async -> OnboardingSteps.Change {
            await OnboardingSteps.change(
                for: .weight, answers: OnboardingView.Answers(), profile: nil, recordWeight: 160, recordUnits: "conventional",
                staleWeight: true, confirmedWeight: {
                    guard let stored = try? await engine.storedValue(rowId: row.id, recordJSON: json, deviceId: "test") else { return nil }
                    return OnboardingSteps.confirmedWeight(kilograms: stored, now: .now)
                }, today: "2026-10-26", convert: { _, _, _, _ in nil })
        }
        guard case .edit = await change(on: engine) else { return XCTFail("the engine's kilograms confirm the stale weight") }
        let stays = await change(on: older)
        XCTAssertEqual(stays, .stay, "a door-less engine: the stale weight stays on its step")
    }

    func testTypedValuesGoToHealthOncePerVersion() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        let sync = sync(store, engine, health)
        await sync.connect()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 82, day: "2026-10-20")))
        await sync.refresh()
        XCTAssertEqual(health.saved.count, 1)
        let first = try XCTUnwrap(health.saved.first)
        XCTAssertEqual(first.values, ["weight": 82])

        await sync.refresh()
        XCTAssertEqual(health.saved.count, 1, "an unchanged value is not written again")

        let rowId = try XCTUnwrap(store.myData?.vitals.first?.latest?.id)
        await XCTAssertSaved(await store.apply(.correct(id: rowId, value: 81)))
        await sync.refresh()
        XCTAssertEqual(health.saved.count, 2)
        XCTAssertEqual(health.saved.last?.syncId, first.syncId, "a correction replaces the sample")
        XCTAssertGreaterThan(health.saved.last?.version ?? 0, first.version)
    }

    /// US-25 AC14b: a record holding rows the save path would refuse (a damaged file, a
    /// hand edit) writes none of them to Health, through the real engine; an in-range
    /// value beside them still goes, unchanged.
    func testImpossibleValuesInTheRecordNeverReachHealth_US25_AC14b() async throws {
        do {
            let (store, _) = try parts()
            for (day, kg) in [("2026-10-17", 71.0), ("2026-10-18", 72.0), ("2026-10-19", 73.0), ("2026-10-20", 80.0)] {
                await XCTAssertSaved(await store.apply(.add(metric: "weight", value: kg, day: day)))
            }
        }
        // Plant the bad values straight into the file. 1e400 reads back as Infinity.
        let file = RecordStore.file(in: folder)
        var text = try String(contentsOf: file, encoding: .utf8)
        for (typed, planted) in [("71", "1e308"), ("72", "-5"), ("73", "1e400")] {
            let before = text
            text = text.replacingOccurrences(of: "\"value\":\(typed),", with: "\"value\":\(planted),")
            XCTAssertNotEqual(text, before, "planted \(planted)")
        }
        try text.write(to: file, atomically: true, encoding: .utf8)

        let (store, engine) = try parts()
        let health = FakeHealthStore()
        let sync = sync(store, engine, health)
        await sync.connect()
        await sync.refresh()
        XCTAssertEqual(health.saved.map(\.values), [["weight": 80]])
        guard case .upToDate = sync.status else { return XCTFail("status \(sync.status)") }
    }

    func testOneRefusedWriteDoesNotBlockTheOthers() async throws {
        let (store, engine) = try parts()
        // Both values typed, and Health set to refuse the first, before Health connects:
        // an edit now waits, so a refresh the first edit started would otherwise run between them.
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 82, day: "2026-10-19")))
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 81, day: "2026-10-20")))
        let shown = store.recordJSON
        let first = try XCTUnwrap(engine.blocking { try $0.healthWrites(recordJSON: shown, now: .now, deviceId: "test") }.first)
        let health = FakeHealthStore()
        health.refusing = [first.syncId]
        let sync = sync(store, engine, health)
        await sync.connect()
        await sync.refresh()
        XCTAssertEqual(health.saved.map(\.values), [["weight": 81]])
        guard case .failed = sync.status else { return XCTFail("status \(sync.status)") }
    }

    /// A refresh asked for while one runs returns only once that one has saved: an
    /// observer query tells iOS the background work is done when it returns.
    func testARefreshDuringARefreshWaitsForIt() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        let sync = sync(store, engine, health)
        await sync.connect()
        health.pending[.weight] = [Self.morning]
        let first = Task { await sync.refresh() }
        await Task.yield()
        await sync.refresh()
        XCTAssertEqual(try activeRows(store).count, 1)
        await first.value
    }

    /// Adversary R1 (US-25 AC13): Apple wants the observer queries registered as the
    /// process starts, before the app's parts exist. A delivery waits for the parts, then
    /// imports, and only then returns (its completion tells iOS the work is done).
    func testLaunchObservesHealthAtOnceAndADeliveryWaitsForTheParts() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        let memory = HealthSyncMemory(defaults: defaults)
        memory.connected = true
        let handOver = PartsHandOver()
        AppleHealthSync.observeAtLaunch(client: health, memory: memory) { await handOver.wait() }
        XCTAssertEqual(health.observed, HealthKind.allCases, "registered before the parts are built")

        health.pending[.weight] = [Self.morning]
        let delivery = Task { await health.onChange?() }
        while !handOver.asked { await Task.yield() }
        XCTAssertTrue(try activeRows(store).isEmpty, "nothing imported before the parts")
        handOver.give(sync(store, engine, health))
        await delivery.value
        XCTAssertEqual(try activeRows(store).count, 1, "the delivery returned after the import")
    }

    /// If the parts never come (the launch failed), a delivery returns at once.
    func testADeliveryReturnsAtOnceWhenThePartsNeverCome() async throws {
        let health = FakeHealthStore()
        let memory = HealthSyncMemory(defaults: defaults)
        memory.connected = true
        AppleHealthSync.observeAtLaunch(client: health, memory: memory) { nil }
        await health.onChange?()
        XCTAssertTrue(health.observed.count == HealthKind.allCases.count)
    }

    /// Not connected: launch registers nothing (the connect does, later).
    func testLaunchObservesNothingWhenNotConnected() {
        let health = FakeHealthStore()
        AppleHealthSync.observeAtLaunch(client: health, memory: HealthSyncMemory(defaults: defaults)) { nil }
        XCTAssertTrue(health.observed.isEmpty)
    }

    func testNothingIsWrittenWhenHealthRefusesSharing() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.writable = []
        let sync = sync(store, engine, health)
        await sync.connect()
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 82, day: "2026-10-20")))
        await sync.refresh()
        XCTAssertTrue(health.saved.isEmpty)
    }

    /// US-25 AC15b (break-it pass 2026-10-30): after "Don't Allow" nothing can be written
    /// and nothing comes in, so the section says Health is not connected, never "Up to date".
    func testAfterDontAllowTheSectionSaysNotConnected_US25_AC15b() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.writable = []
        let sync = sync(store, engine, health)
        await sync.connect()
        XCTAssertEqual(sync.status, .notAllowed)
        XCTAssertEqual(AppleHealthSection.text(sync.status), "Apple Health isn't connected")
    }

    /// A person who allowed reading but not writing still gets their readings: up to date.
    func testReadingsWithoutWriteAccessAreUpToDate_US25_AC15b() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.writable = []
        health.pending[.weight] = [Self.morning]
        let sync = sync(store, engine, health)
        await sync.connect()
        guard case .upToDate = sync.status else { return XCTFail("status \(sync.status)") }
    }

    func testNotConnectedReadsAndWritesNothing() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.pending[.weight] = [Self.morning]
        let sync = sync(store, engine, health)
        await sync.refresh()
        XCTAssertEqual(sync.status, .notConnected)
        XCTAssertTrue(try activeRows(store).isEmpty)
    }

    func testANewBatchWithNothingNewLeavesTheFileAlone() async throws {
        let (store, engine) = try parts()
        let health = FakeHealthStore()
        health.pending[.weight] = [Self.morning]
        let sync = sync(store, engine, health)
        await sync.connect()
        let file = folder.appending(path: "health-roadmap.json")
        let written = try FileManager.default.attributesOfItem(atPath: file.path(percentEncoded: false))[.modificationDate] as? Date
        health.pending[.weight] = [Self.morning] // the same reading, offered again
        await sync.refresh()
        let after = try FileManager.default.attributesOfItem(atPath: file.path(percentEncoded: false))[.modificationDate] as? Date
        XCTAssertEqual(written, after)
    }
}

/// HealthSample's time: the instant, in the zone it was taken in, with that zone's offset.
final class HealthSampleTests: XCTestCase {
    func testTheTimeIsTheReadingsOwnZoneWithItsOffset() throws {
        // 2026-10-20 19:30 UTC is 08:30 on 21 October in Auckland (NZDT, +13)
        // and 12:30 on 20 October in Los Angeles (PDT, -7).
        let instant = try Date("2026-10-20T19:30:00Z", strategy: .iso8601)
        let auckland = HealthSample(id: UUID(), metric: "weight", value: 80, at: instant, timeZone: TimeZone(identifier: "Pacific/Auckland")!)
        XCTAssertEqual(auckland.measuredAt, "2026-10-21T08:30:00+13:00")
        let la = HealthSample(id: UUID(), metric: "weight", value: 80, at: instant, timeZone: TimeZone(identifier: "America/Los_Angeles")!)
        XCTAssertEqual(la.measuredAt, "2026-10-20T12:30:00-07:00")
        XCTAssertEqual(HealthSample(id: UUID(), metric: "weight", value: 80, at: instant, timeZone: .gmt).measuredAt, "2026-10-20T19:30:00+00:00")
    }

    func testAWriteForTodayIsNeverInTheFuture() throws {
        let zone = TimeZone(identifier: "Pacific/Auckland")!
        let now = try Date("2026-10-20T19:30:00Z", strategy: .iso8601) // 08:30 on the 21st in Auckland
        let write = HealthWrite(syncId: "a", version: 1, day: "2026-10-21", values: ["weight": 80])
        XCTAssertEqual(write.date(timeZone: zone, now: now), now)
    }

    func testOurOwnSamplesAreNeverReadBack() {
        XCTAssertTrue(HealthKitClient.isOwn(bundleIdentifier: "com.drstanfield.healthroadmap", syncIdentifier: nil, ownBundle: "com.drstanfield.healthroadmap"))
        XCTAssertTrue(HealthKitClient.isOwn(bundleIdentifier: "com.apple.Health", syncIdentifier: "healthroadmap:abc", ownBundle: "com.drstanfield.healthroadmap"))
        XCTAssertFalse(HealthKitClient.isOwn(bundleIdentifier: "com.withings.wiScaleNG", syncIdentifier: nil, ownBundle: "com.drstanfield.healthroadmap"))
    }

    /// US-25 AC13: Apple refuses `HKCorrelationType` for background delivery, so blood
    /// pressure is observed as its two halves; lab results come last, only where offered.
    func testObservedTypesHaveNoCorrelation_US25_AC13() {
        XCTAssertEqual(HealthKitClient.observedTypes([.bloodPressure], labResults: false),
                       [HKQuantityType(.bloodPressureSystolic), HKQuantityType(.bloodPressureDiastolic)])
        let all = HealthKitClient.observedTypes(HealthKind.allCases, labResults: true)
        XCTAssertFalse(all.contains { $0 is HKCorrelationType })
        XCTAssertEqual(all.last, HealthKitClient.labResults)
        XCTAssertEqual(all.count, HealthKind.allCases.count + 2, "every kind, blood pressure twice, lab results once")
    }

    func testAWriteLandsAtNoonOnItsDay() throws {
        let write = HealthWrite(syncId: "a", version: 1, day: "2026-10-20", values: ["weight": 80])
        let zone = TimeZone(identifier: "America/New_York")!
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parts = calendar.dateComponents([.year, .month, .day, .hour], from: try XCTUnwrap(write.date(timeZone: zone)))
        XCTAssertEqual([parts.year, parts.month, parts.day, parts.hour], [2026, 10, 20, 12])
        XCTAssertEqual(write.kind, .weight)
        XCTAssertEqual(HealthWrite(syncId: "b", version: 1, day: "2026-10-20", values: ["systolic_bp": 120, "diastolic_bp": 80]).kind, .bloodPressure)
    }
}

/// HealthKit, faked: readings waiting per kind, an anchor per kind, a lock switch, and what was saved.
@MainActor
final class FakeHealthStore: HealthStoreClient {
    var pending: [HealthKind: [HealthSample]] = [:]
    var locked = false
    var authorized = false
    var writable: Set<HealthKind> = Set(HealthKind.allCases)
    /// Saves of these sync ids fail, as HealthKit can refuse one sample.
    var refusing: Set<String> = []
    var saved: [HealthWrite] = []
    private var served: [HealthKind: Int] = [:]

    var isAvailable = true
    /// Runs before an import's read returns: a test holds the import here (US-56 AC4).
    var hold: (@MainActor () async -> Void)?

    /// Health Records (US-72): off unless a test turns it on, as outside the US, UK and Canada.
    var supportsHealthRecords = false
    /// Whether HealthKit still has lab results to ask about: the request then shows their sheet.
    var recordsNotYetAsked = true
    /// HealthKit keeps saying a request is needed after the sheet (no Health Records account,
    /// or the sheet closed without a choice): the bug US-72 AC1's ask-once fixes.
    var recordsStayDue = false
    /// The lab results request fails before any sheet shows.
    var labRequestError: Error?
    var pendingRecords: [HealthRecord] = []
    private(set) var recordReads = 0
    /// The anchor each lab results read started from.
    private(set) var recordAnchors: [Data?] = []
    private(set) var requests = 0
    /// Lab results asked for on their own, on coming forward (US-72 AC1).
    private(set) var labRequests = 0

    /// The permission request fails before any sheet shows (lead H27 review R1).
    var authorizationError: Error?

    func requestAuthorization() async throws -> Bool {
        if let authorizationError { throw authorizationError }
        authorized = true
        requests += 1
        let asked = supportsHealthRecords && recordsNotYetAsked
        if supportsHealthRecords { recordsNotYetAsked = recordsStayDue }
        return asked
    }

    func requestLabResults() async throws -> Bool {
        if let labRequestError { throw labRequestError }
        guard recordsNotYetAsked else { return false }
        labRequests += 1
        recordsNotYetAsked = recordsStayDue
        return true
    }

    func recordsAnchorData() -> Data { Data("labResults-\(recordReads)".utf8) }

    func labResults(after anchor: Data?) async throws -> HealthRecordBatch {
        if locked { throw HealthStoreError.locked }
        await Task.yield()
        recordReads += 1
        recordAnchors.append(anchor)
        defer { pendingRecords = [] }
        return HealthRecordBatch(records: pendingRecords, anchor: recordsAnchorData())
    }

    func anchorData(_ kind: HealthKind) -> Data { Data("\(kind.rawValue)-\(served[kind] ?? 0)".utf8) }

    /// The anchor each read of a kind started from (US-72 AC10: a Connect after an erase reads from nil).
    private(set) var sampleAnchors: [HealthKind: [Data?]] = [:]
    /// Every read of any kind, vitals and lab results.
    var reads: Int { sampleAnchors.values.reduce(0) { $0 + $1.count } + recordReads }

    func samples(of kind: HealthKind, after anchor: Data?) async throws -> HealthBatch {
        if locked { throw HealthStoreError.locked }
        // HealthKit answers later: another refresh can be asked for meanwhile.
        await Task.yield()
        if let hold { await hold() }
        let batch = pending[kind] ?? []
        pending[kind] = nil
        served[kind, default: 0] += 1
        sampleAnchors[kind, default: []].append(anchor)
        return HealthBatch(samples: batch, anchor: anchorData(kind))
    }

    func canWrite(_ kind: HealthKind) -> Bool { writable.contains(kind) }

    var characteristicsGiven = HealthCharacteristics.none
    func characteristics() -> HealthCharacteristics { characteristicsGiven }

    /// Runs before a save lands: a test holds it there, or fails it (US-72 AC10 R2).
    var saveHold: (@MainActor () async throws -> Void)?

    func save(_ write: HealthWrite) async throws {
        if locked { throw HealthStoreError.locked }
        if let saveHold { try await saveHold() }
        if refusing.contains(write.syncId) { throw CocoaError(.validationNumberTooLarge) }
        saved.append(write)
    }

    private(set) var observed: [HealthKind] = []
    private(set) var onChange: (@MainActor () async -> Void)?
    private(set) var observeCalls = 0
    func observe(_ kinds: [HealthKind], onChange: @escaping @MainActor () async -> Void) {
        observeCalls += 1
        observed = kinds
        self.onChange = onChange
    }

    /// US-72 AC10: the erase stops every observer query and background delivery.
    private(set) var stops = 0
    func stopObserving() {
        stops += 1
        observed = []
        onChange = nil
    }

    /// How many times the app asked Health to delete its own samples (US-25 AC16).
    private(set) var ownDeletes = 0
    var deleteFails = false

    func deleteOwnSamples() async throws -> Set<HealthKind> {
        if deleteFails { throw HealthStoreError.locked }
        ownDeletes += 1
        // As HealthKitClient: a kind whose write access is off is not asked (US-72 AC10 edge 2).
        saved.removeAll { $0.kind.map(writable.contains) ?? true }
        return HealthDeletion.kinds.intersection(writable)
    }

    /// k2: the sync ids a remote erase asked Health to delete, one list per call,
    /// taken from the written-versions memory (never a query by source).
    private(set) var deletedSyncIds: [[String]] = []
    /// Every call, refused or not (US-72 AC10 R3: a refused delete is not retried in a loop).
    private(set) var deleteAttempts = 0
    /// The delete fails with this, as HealthKit refuses one once write access is off.
    var deleteRefusal: Error?
    /// Runs after the samples went, before the delete returns (Codex C-R1).
    var deleteHold: (@MainActor () async -> Void)?
    /// Runs before the samples go: a slow HealthKit query (lead H32).
    var deleteBegin: (@MainActor () async -> Void)?
    /// As HealthKitClient: a kind whose write access is off when its turn comes is not asked and
    /// keeps its samples (edge 2). Write access is read after `deleteBegin`, as the client reads
    /// each kind's in turn.
    func deleteSamples(syncIds: [String]) async throws -> HealthDeletion {
        guard !syncIds.isEmpty else { return HealthDeletion(deleted: [], asked: []) }
        deleteAttempts += 1
        if deleteFails { throw HealthStoreError.locked }
        if let deleteRefusal { throw deleteRefusal }
        if let deleteBegin { await deleteBegin() }
        deletedSyncIds.append(syncIds.sorted())
        let asked = HealthDeletion.kinds.intersection(writable)
        let gone = Set(saved.filter { syncIds.contains($0.syncId) && $0.kind.map(asked.contains) == true }.map(\.syncId))
        saved.removeAll { gone.contains($0.syncId) && $0.kind.map(asked.contains) == true }
        if let deleteHold { await deleteHold() }
        return HealthDeletion(deleted: gone, asked: asked)
    }
}

/// The app's parts, handed to a Health delivery when the test says so.
@MainActor
final class PartsHandOver {
    private(set) var asked = false
    private var waiting: CheckedContinuation<AppleHealthSync?, Never>?

    func wait() async -> AppleHealthSync? {
        await withCheckedContinuation { asked = true; waiting = $0 }
    }

    func give(_ sync: AppleHealthSync) {
        waiting?.resume(returning: sync)
    }
}
