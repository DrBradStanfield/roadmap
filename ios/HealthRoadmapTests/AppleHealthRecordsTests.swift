import HealthKit
import UIKit
import XCTest
@testable import HealthRoadmap

@MainActor
final class AppleHealthRecordsTests: XCTestCase {
    private var folder: URL!
    private var defaults: UserDefaults!
    private var suite: String!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Health Records \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        suite = "AppleHealthRecordsTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        defaults.removePersistentDomain(forName: suite)
    }

    private final class FakeSDK: AnalyticsSDK {
        var events: [String] = []
        func mask(_ view: UIView) {}
        func start(projectId: String) -> Bool { true }
        func screen(_ name: String) {}
        func event(_ name: String) { events.append(name) }
    }

    private var memory: HealthSyncMemory { HealthSyncMemory(defaults: defaults) }

    private func parts(_ health: FakeHealthStore) throws -> (RecordStore, AppleHealthSync, FakeSDK) {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)
        let sdk = FakeSDK()
        let analytics = Analytics(sdk: sdk, projectId: "abc", testing: false)
        analytics.start(in: UIWindow())
        sync.analytics = analytics
        return (store, sync, sdk)
    }

    // R4 HbA1c (LOINC 4548-4, NGSP %).
    private static func hba1c(id: String = "obs-1", version: String = "1", status: String = "final", value: Double = 5.6,
                              drawn: String = "2026-10-01T09:00:00Z") -> HealthRecord {
        let json = """
        {"resourceType":"Observation","id":"\(id)","meta":{"versionId":"\(version)"},"status":"\(status)",\
        "code":{"coding":[{"system":"http://loinc.org","code":"4548-4","display":"Hemoglobin A1c"}]},\
        "effectiveDateTime":"\(drawn)",\
        "valueQuantity":{"value":\(value),"unit":"%","system":"http://unitsofmeasure.org","code":"%"}}
        """
        return HealthRecord(sourceId: "com.apple.health.clinical.test|Test Hospital", resourceType: "Observation", fhirVersion: "4.0.1", json: json)
    }

    // A DSTU2 DiagnosticReport references contained results with no meta of their own.
    private static func panel() -> HealthRecord {
        let json = """
        {"resourceType":"DiagnosticReport","id":"panel-1","status":"final","meta":{"lastUpdated":"2026-10-02T09:00:00Z"},\
        "effectiveDateTime":"2026-10-01T09:00:00Z","issued":"2026-10-02T09:00:00Z",\
        "contained":[\
        {"resourceType":"Observation","id":"r1","status":"final","code":{"coding":[{"system":"http://loinc.org","code":"4548-4"}]},\
        "effectiveDateTime":"2026-10-01T09:00:00Z","valueQuantity":{"value":5.6,"unit":"%"}},\
        {"resourceType":"Observation","id":"r2","status":"final","code":{"coding":[{"system":"http://loinc.org","code":"13457-7"}]},\
        "effectiveDateTime":"2026-10-01T09:00:00Z","valueQuantity":{"value":100,"unit":"mg/dL"}}],\
        "result":[{"reference":"#r1"},{"reference":"#r2"}]}
        """
        return HealthRecord(sourceId: "com.apple.health.clinical.test|Test Hospital", resourceType: "DiagnosticReport", fhirVersion: "1.0.2", json: json)
    }

    // HealthKit gives each panel result its own Observation with id `DiagnosticReport/<report>#<result>`.
    private static func fromPanel(_ id: String, loinc: String, value: Double, unit: String) -> HealthRecord {
        let json = """
        {"resourceType":"Observation","id":"DiagnosticReport/panel-1#\(id)","status":"final",\
        "meta":{"profile":["http://fhir.org/guides/argonaut/StructureDefinition/argo-observationresults"]},\
        "code":{"coding":[{"system":"http://loinc.org","code":"\(loinc)"}]},\
        "effectiveDateTime":"2026-10-01T09:00:00Z","valueQuantity":{"value":\(value),"unit":"\(unit)"}}
        """
        return HealthRecord(sourceId: "com.apple.health.clinical.test|Test Hospital", resourceType: "Observation", fhirVersion: "1.0.2", json: json)
    }

    private func rows(_ store: RecordStore, source: String = "health_records") throws -> [[String: Any]] {
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(store.recordJSON.utf8)) as? [String: Any])
        let measurements = record["measurements"] as? [[String: Any]] ?? []
        XCTAssertFalse(measurements.contains { $0["source"] as? String == "health_records" })
        return (measurements + (record["labValues"] as? [[String: Any]] ?? [])).filter { $0["source"] as? String == source }
    }


    func testWhereRecordsWorkTheOneRequestAsksAndSaysSo_US72_AC1_AC13() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        let (_, sync, sdk) = try parts(health)
        await sync.connect()
        XCTAssertEqual(health.requests, 1, "one request, lab results inside it (D6, D12)")
        XCTAssertEqual(sdk.events, ["Health Records asked"])

        await sync.connect()
        XCTAssertEqual(sdk.events, ["Health Records asked"])
    }

    func testWhereRecordsDoNotWorkNothingAsksOrReadsThem_US72_AC1() async throws {
        let health = FakeHealthStore()
        health.pendingRecords = [Self.hba1c()]
        let (store, sync, sdk) = try parts(health)
        await sync.connect()
        XCTAssertTrue(sdk.events.isEmpty)
        XCTAssertEqual(health.recordReads, 0, "never read where Apple does not offer Health Records")
        XCTAssertNil(memory.labResultsAnchor)
        XCTAssertTrue(try rows(store).isEmpty)
    }

    func testLabResultsAreReadOnlyAndOnlyAddedWhereSupported_US72_AC1() {
        XCTAssertEqual(HealthKitClient.labResults, HKClinicalType(.labResultRecord))
        XCTAssertFalse(HealthKitClient.requested.share.contains(HealthKitClient.labResults))
        XCTAssertFalse(HealthKitClient.requested.read.contains(HealthKitClient.labResults), "added only when supportsHealthRecords")
    }


    func testAnAlreadyConnectedPersonIsAskedOnceOnForeground_US72_AC1_AC13() async throws {
        memory.connected = true
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (store, sync, sdk) = try parts(health)
        await sync.foreground()
        XCTAssertEqual(health.labRequests, 1)
        XCTAssertEqual(health.requests, 0, "only lab results, not the whole sheet again")
        XCTAssertEqual(sdk.events, ["Health Records asked", "Health Records imported"])
        XCTAssertEqual(try rows(store).count, 1)

        await sync.foreground()
        XCTAssertEqual(health.labRequests, 1, "asked once")
    }

    // With no Health Records account or after the sheet closes,
    // HealthKit keeps saying a request is needed.
    func testAPersonHealthKitKeepsAskingAboutIsAskedOnlyOnce_US72_AC1() async throws {
        memory.connected = true
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.recordsStayDue = true
        let (_, sync, sdk) = try parts(health)
        await sync.foreground()
        await sync.foreground()
        XCTAssertEqual(health.labRequests, 1)
        XCTAssertEqual(sdk.events, ["Health Records asked"])
        XCTAssertNotNil(memory.labResultsAsked)

        let (_, relaunched, _) = try parts(health)
        await relaunched.foreground()
        XCTAssertEqual(health.labRequests, 1, "remembered across launches")
    }

    func testConnectingCountsAsTheOneAsk_US72_AC1() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.recordsStayDue = true
        let (_, sync, sdk) = try parts(health)
        await sync.connect()
        await sync.foreground()
        XCTAssertEqual(health.requests, 1)
        XCTAssertEqual(health.labRequests, 0)
        XCTAssertEqual(sdk.events.filter { $0 == "Health Records asked" }.count, 1)
    }

    func testForegroundAsksNothingWhereRecordsDoNotWorkOrHealthIsNotConnected_US72_AC1() async throws {
        let unsupported = FakeHealthStore()
        memory.connected = true
        let (_, connectedSync, connectedSdk) = try parts(unsupported)
        await connectedSync.foreground()
        XCTAssertEqual(unsupported.labRequests, 0)
        XCTAssertTrue(connectedSdk.events.isEmpty)

        memory.connected = false
        let notConnected = FakeHealthStore()
        notConnected.supportsHealthRecords = true
        let (_, sync, sdk) = try parts(notConnected)
        await sync.foreground()
        XCTAssertEqual(notConnected.labRequests, 0)
        XCTAssertTrue(sdk.events.isEmpty)
    }

    func testForegroundAsksNothingWhenHealthKitSaysNoRequestIsNeeded_US72_AC1_AC13() async throws {
        memory.connected = true
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.recordsNotYetAsked = false
        let (_, sync, sdk) = try parts(health)
        await sync.foreground()
        XCTAssertEqual(health.labRequests, 0)
        XCTAssertFalse(sdk.events.contains("Health Records asked"))
        XCTAssertNil(memory.labResultsAsked, "no sheet showed, so nothing is remembered")

        health.recordsNotYetAsked = true
        await sync.foreground()
        XCTAssertEqual(health.labRequests, 1, "a later need still gets its one ask")
    }

    func testAFailedRequestIsNotTheOneAsk_US72_AC1() async throws {
        memory.connected = true
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.labRequestError = HealthStoreError.locked
        let (_, sync, sdk) = try parts(health)
        await sync.foreground()
        XCTAssertNil(memory.labResultsAsked)
        XCTAssertFalse(sdk.events.contains("Health Records asked"))

        health.labRequestError = nil
        await sync.foreground()
        XCTAssertEqual(health.labRequests, 1)
        XCTAssertNotNil(memory.labResultsAsked)
    }


    func testImportAsksAgainAndImports_US72_AC14() async throws {
        memory.connected = true
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        let (store, sync, sdk) = try parts(health)
        await sync.foreground()
        XCTAssertEqual(health.labRequests, 1)
        await sync.refresh()

        health.recordsNotYetAsked = true
        await sync.foreground()
        XCTAssertEqual(health.labRequests, 1, "coming forward has had its one ask")
        XCTAssertTrue(try rows(store).isEmpty)
        health.pendingRecords = [Self.hba1c()]
        _ = await sync.importHealthRecords().task.value
        XCTAssertEqual(health.labRequests, 2)
        XCTAssertEqual(sdk.events, ["Health Records asked", "Health Records asked", "Health Records imported"])
        XCTAssertEqual(try rows(store).count, 1)
    }

    func testThePageReadsWhenNoRequestIsNeeded_US72_AC14() async throws {
        memory.connected = true
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.recordsNotYetAsked = false
        let (_, sync, sdk) = try parts(health)
        await sync.refresh()
        let reads = health.recordReads
        _ = await sync.importHealthRecords().task.value
        XCTAssertEqual(health.labRequests, 0)
        XCTAssertEqual(health.recordReads, reads + 1)
        XCTAssertFalse(sdk.events.contains("Health Records asked"))
        XCTAssertNil(memory.labResultsAsked)
    }

    // No sheet can show on a background wake.
    func testABackgroundDeliveryNeverAsks_US72_AC1() async throws {
        memory.connected = true
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (store, sync, _) = try parts(health)
        sync.start()
        await health.onChange?()
        XCTAssertEqual(health.labRequests, 0)
        XCTAssertEqual(try rows(store).count, 1, "it still imports")
    }


    func testANewRulesVersionReadsEveryResultAgain_US72() async throws {
        memory.connected = true
        memory.labResultsAnchor = Data("older build".utf8)
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (store, sync, _) = try parts(health)
        await sync.refresh()
        XCTAssertEqual(health.recordAnchors, [nil], "read from the start")
        XCTAssertEqual(memory.labResultsRules, 4, "the engine's version, kept")
        XCTAssertEqual(try rows(store).count, 1)

        await sync.refresh()
        XCTAssertEqual(health.recordAnchors.count, 2)
        XCTAssertNotNil(health.recordAnchors[1], "once: the next read starts from the anchor")
    }

    func testAPanelOfContainedResultsLandsEachResult_US72() async throws {
        memory.connected = true
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.panel()]
        let (store, sync, _) = try parts(health)
        await sync.refresh()
        XCTAssertEqual(Set(try rows(store).compactMap { $0["metricName"] as? String }), ["hba1c", "ldl"])
        XCTAssertNotNil(memory.labResultsAnchor)
    }

    func testAResultTakenOutOfAPanelLands_US72_AC17() async throws {
        memory.connected = true
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.fromPanel("r1", loinc: "4548-4", value: 5.6, unit: "%"), Self.fromPanel("r2", loinc: "13457-7", value: 100, unit: "mg/dL")]
        let (store, sync, _) = try parts(health)
        await sync.refresh()
        XCTAssertEqual(Set(try rows(store).compactMap { $0["metricName"] as? String }), ["hba1c", "ldl"])
        XCTAssertNotNil(memory.labResultsAnchor)
    }

    func testAnAnchorKeptUnderRulesVersion3IsReadAgain_US72() async throws {
        let answered = try await HealthEngine().labResultsRulesVersion()
        XCTAssertEqual(answered, 4, "the engine's version equals build 18's constant, so no phone reads its results again on release (M1)")
        memory.connected = true
        memory.labResultsAnchor = Data("version 3 build".utf8)
        memory.labResultsRules = 3
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (_, sync, _) = try parts(health)
        await sync.refresh()
        XCTAssertEqual(health.recordAnchors, [nil], "read from the start")
        XCTAssertEqual(memory.labResultsRules, 4)
    }

    func testAnEngineWithoutTheRulesDoorKeepsTheAnchor_US72_AC19() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let strip = "HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.labResultsRulesJson; return o; })(HealthEngine);"
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + strip, sourceURL: nil)
        let answered = try await engine.labResultsRulesVersion()
        XCTAssertNil(answered)
        memory.connected = true
        memory.labResultsAnchor = Data("kept".utf8)
        memory.labResultsRules = 3
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory)
        await sync.refresh()
        XCTAssertEqual(health.recordAnchors, [Data("kept".utf8)], "read on from the kept anchor")
        XCTAssertEqual(memory.labResultsRules, 3)
    }


    func testTheBatchGoesToTheEngineAsItCame_US72_AC2_AC5() throws {
        let record = HealthRecord(sourceId: "src|Clinic", resourceType: "Observation", fhirVersion: "1.0.2", json: #"{"id":"a"}"#)
        let sent = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(RecordEdit.healthRecords([record]))) as? [String: Any])
        XCTAssertEqual(sent["kind"] as? String, "healthRecords")
        let records = try XCTUnwrap(sent["records"] as? [[String: String]])
        XCTAssertEqual(records, [["sourceId": "src|Clinic", "resourceType": "Observation", "fhirVersion": "1.0.2", "json": #"{"id":"a"}"#]])
    }

    func testTheEnginesCountsDecode_US72_AC13() throws {
        let json = #"{"ok":true,"record":"{}","healthRecords":{"added":1,"corrected":0,"withdrawn":2,"alreadyInRecord":3,"notRead":4}}"#
        let outcome = try JSONDecoder().decode(EditOutcome.self, from: Data(json.utf8))
        XCTAssertEqual(outcome.healthRecords, HealthRecordCounts(added: 1, corrected: 0, withdrawn: 2, alreadyInRecord: 3, notRead: 4, undated: nil, held: nil, lines: nil))
        XCTAssertTrue(outcome.healthRecords?.landed == true)
        XCTAssertFalse(HealthRecordCounts(added: 0, corrected: 0, withdrawn: 1, alreadyInRecord: 5, notRead: 2, undated: nil, held: nil, lines: nil).landed, "a withdrawal lands no row")
        let undated = #"{"ok":true,"healthRecords":{"added":0,"corrected":0,"withdrawn":0,"alreadyInRecord":0,"notRead":2,"undated":1}}"#
        XCTAssertEqual(try JSONDecoder().decode(EditOutcome.self, from: Data(undated.utf8)).healthRecords?.undated, 1, "AC18")
        XCTAssertNil(try JSONDecoder().decode(EditOutcome.self, from: Data(#"{"ok":true,"record":"{}"}"#.utf8)).healthRecords)
    }


    func testAResultLandsAsAHealthRecordsRowAndSaysImported_US72_AC2_AC13() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (store, sync, sdk) = try parts(health)
        await sync.connect()

        let landed = try rows(store)
        XCTAssertEqual(landed.count, 1)
        XCTAssertEqual(landed.first?["metricName"] as? String, "hba1c", "a core row in labValues (one blood-test table)")
        XCTAssertEqual(landed.first?["core"] as? Bool, true)
        XCTAssertEqual((landed.first?["recordedAt"] as? String)?.prefix(10), "2026-10-01", "the draw, not the download (AC3)")
        XCTAssertEqual(memory.labResultsAnchor, health.recordsAnchorData(), "the anchor moved once the record was saved")
        XCTAssertEqual(sdk.events, ["Health Records asked", "Health Records imported"])
        XCTAssertEqual(try String(contentsOf: RecordStore.file(in: folder), encoding: .utf8), store.recordJSON)
        guard case .upToDate = sync.status else { return XCTFail("status \(sync.status)") }
    }

    func testTheSameResultAgainLandsNothingAndSendsNoEvent_US72_AC5_AC13() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (store, sync, sdk) = try parts(health)
        await sync.connect()
        health.pendingRecords = [Self.hba1c()]
        await sync.refresh()
        XCTAssertEqual(try rows(store).count, 1)
        XCTAssertEqual(sdk.events.filter { $0 == "Health Records imported" }.count, 1)
    }

    func testAnAmendedResultCorrectsTheRow_US72_AC6() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (store, sync, sdk) = try parts(health)
        await sync.connect()
        health.pendingRecords = [Self.hba1c(version: "2", status: "amended", value: 5.9)]
        await sync.refresh()
        let all = try rows(store)
        XCTAssertEqual(all.filter { $0["status"] as? String == "active" }.count, 1)
        XCTAssertEqual(all.filter { $0["status"] as? String == "entered-in-error" }.count, 1)
        XCTAssertNotNil(all.first { $0["status"] as? String == "active" }?["correctsId"])
        XCTAssertEqual(sdk.events.filter { $0 == "Health Records imported" }.count, 2)
    }


    /// iOS answers a refused read with nothing. Keeping that anchor would skip every result
    /// already in Health once the person allows lab results in Settings.
    func testNoAnchorIsKeptUntilABatchBringsResults_US72() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        let (store, sync, sdk) = try parts(health)
        await sync.connect()
        XCTAssertEqual(health.recordReads, 1)
        XCTAssertNil(memory.labResultsAnchor)
        XCTAssertFalse(sdk.events.contains("Health Records imported"))

        health.pendingRecords = [Self.hba1c()]
        await sync.refresh()
        XCTAssertNotNil(memory.labResultsAnchor)
        XCTAssertEqual(try rows(store).count, 1)
    }

    func testARefusedSaveKeepsTheAnchor_US72() async throws {
        try "not json".write(to: RecordStore.file(in: folder), atomically: true, encoding: .utf8)
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (_, sync, sdk) = try parts(health)
        await sync.connect()
        XCTAssertNil(memory.labResultsAnchor)
        XCTAssertFalse(sdk.events.contains("Health Records imported"))
        guard case .failed = sync.status else { return XCTFail("status \(sync.status)") }
    }

    func testALockedPhoneWaitsAndKeepsTheAnchor_US72() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        health.locked = true
        let (store, sync, _) = try parts(health)
        await sync.connect()
        XCTAssertEqual(sync.status, .waitingForUnlock)
        XCTAssertNil(memory.labResultsAnchor)

        health.locked = false
        health.pendingRecords = [Self.hba1c()]
        await sync.refresh()
        XCTAssertEqual(try rows(store).count, 1)
        XCTAssertNotNil(memory.labResultsAnchor)
    }

    func testAnImportAndATypedSaveNeverOverlap_US72() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        let (store, sync, _) = try parts(health)
        await sync.connect()
        health.pendingRecords = [Self.hba1c()]
        async let imported: Void = sync.refresh()
        async let typed = store.apply(.add(metric: "weight", value: 80, day: "2026-10-20"))
        let (_, result) = await (imported, typed)
        XCTAssertEqual(result, .saved())
        XCTAssertEqual(try rows(store).count, 1)
        XCTAssertEqual(try rows(store, source: "manual").count, 1, "the typed weight")
    }


    func testABatchOfOnlyABadDateChangesNothingYetIsSaid_US72_AC18() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c(drawn: "2026-02-30")]
        let (store, sync, _) = try parts(health)
        await sync.connect()
        XCTAssertTrue(try rows(store).isEmpty, "never dated by a fall-back")
        XCTAssertTrue(sync.undatedFooter)
        XCTAssertTrue(memory.labResultsUndated, "stored, not only on screen")
        guard case .upToDate = sync.status else { return XCTFail("status \(sync.status)") }
    }

    func testABatchThatChangesTheRecordAndSkipsOneIsSaid_US72_AC18() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c(), Self.hba1c(id: "obs-2", drawn: "2026-02-30")]
        let (store, sync, _) = try parts(health)
        await sync.connect()
        XCTAssertEqual(try rows(store).count, 1)
        XCTAssertTrue(sync.undatedFooter)
    }

    func testTheNoticeSurvivesARestartAndACleanPassUntilSeen_US72_AC18() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c(drawn: "2026-02-30")]
        let (store, sync, _) = try parts(health)
        await sync.connect()

        let restarted = AppleHealthSync(store: store, engine: try HealthEngine(), client: health, memory: memory)
        XCTAssertTrue(restarted.undatedFooter, "a restart keeps it")

        health.pendingRecords = [Self.hba1c(id: "obs-2")]
        await restarted.refresh()
        XCTAssertEqual(try rows(store).count, 1)
        XCTAssertTrue(restarted.undatedFooter, "a clean pass does not clear it")

        restarted.undatedSeen()
        XCTAssertFalse(restarted.undatedFooter)
        XCTAssertFalse(memory.labResultsUndated)
        XCTAssertFalse(AppleHealthSync(store: store, engine: try HealthEngine(), client: health, memory: memory).undatedFooter)
        XCTAssertEqual(AppleHealthSection.undated, "Some results could not be read.")
    }

    func testAnEraseClearsTheNotice_US72_AC18() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c(drawn: "2026-02-30")]
        let (_, sync, _) = try parts(health)
        await sync.connect()
        XCTAssertTrue(sync.undatedFooter)
        _ = await sync.erased(wasConnected: true)
        XCTAssertFalse(sync.undatedFooter)
        XCTAssertFalse(memory.labResultsUndated)
    }

    func testHistoricalUndatedResultsNeverRaiseTheNoticeOnATap_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        let (_, sync, _) = try parts(health)
        await sync.connect()
        health.pendingRecords = [Self.hba1c(drawn: "2026-02-30")]
        let result = await sync.importHealthRecords().task.value
        XCTAssertEqual(result, .noneAdded)
        XCTAssertFalse(sync.undatedFooter)
        XCTAssertFalse(memory.labResultsUndated)
    }

    func testUnrecognisedResultsArePresentButNoneAdded_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.fromPanel("unknown", loinc: "unknown", value: 1, unit: "%")]
        let (_, sync, _) = try parts(health)
        let result = await sync.importHealthRecords().task.value
        XCTAssertEqual(result, .noneAdded)
    }

    func testOneBatchListsOnlyTheSurvivingVersion_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c(), Self.hba1c(version: "2", status: "amended", value: 5.9)]
        let (_, sync, _) = try parts(health)
        let run = sync.importHealthRecords()
        _ = await run.task.value
        XCTAssertEqual(run.summary.state.outcome?.headline, "Imported 1 lab result.")
        XCTAssertEqual(run.summary.state.lines, ["HbA1c · 1 Oct 2026"], "the engine's line (AC22)")
    }

    func testOneBatchWithAWithdrawalLeavesNothingToList_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        let batch = [Self.hba1c(), Self.hba1c(version: "2", status: "entered-in-error")]
        let (store, sync, _) = try parts(health)
        for _ in 0..<2 {
            health.pendingRecords = batch
            let result = await sync.importHealthRecords().task.value
            XCTAssertEqual(result, .noneAdded)
            let saved = try rows(store)
            let disk = try String(contentsOf: RecordStore.file(in: folder), encoding: .utf8)
            XCTAssertTrue(disk == store.recordJSON)
            XCTAssertTrue(saved.contains { $0["status"] as? String == "entered-in-error" && $0["metricName"] as? String == "hba1c" })
            XCTAssertFalse(saved.contains { ($0["status"] as? String ?? "active") == "active" })
        }
    }

    func testALaterWithdrawalAddsNothing_US72_AC22() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (_, sync, _) = try parts(health)
        let first = await sync.importHealthRecords().task.value
        XCTAssertEqual(first, .imported(1, names: ["HbA1c · 1 Oct 2026"]))
        health.pendingRecords = [Self.hba1c(version: "2", status: "entered-in-error")]
        let second = await sync.importHealthRecords().task.value
        XCTAssertEqual(second, .noneAdded)
    }

    func testSavedWithoutADrawingStillListsTheEnginesRows_US72_AC22() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (store, sync, _) = try parts(health)
        store.onEdit = { [weak store] in store?.display(nil) }
        let result = await sync.importHealthRecords().task.value
        XCTAssertEqual(result, .imported(1, names: ["HbA1c · 1 Oct 2026"]))
        XCTAssertEqual(try rows(store).count, 1)
    }

    func testRefusedManualSaveSaysFailed_US72_AC20() async throws {
        try "not json".write(to: RecordStore.file(in: folder), atomically: true, encoding: .utf8)
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c()]
        let (_, sync, _) = try parts(health)
        let result = await sync.importHealthRecords().task.value
        XCTAssertEqual(result, .failed(HealthRecordsText.failed))
    }

    func testImportListsCorrectionsButSkipsVersionMarkers_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.hba1c(), Self.hba1c(id: "other", drawn: "2026-10-02")]
        let (_, sync, _) = try parts(health)
        _ = await sync.importHealthRecords().task.value
        health.pendingRecords = [Self.hba1c(version: "2"),
                                 Self.hba1c(id: "other", version: "2", status: "amended", value: 5.9, drawn: "2026-10-02")]
        let result = await sync.importHealthRecords().task.value
        XCTAssertEqual(result, .imported(1, names: ["HbA1c · 2 Oct 2026"]))
    }

    func testImportListsSixDrawsOfOneTestAndCountsTheRest_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        let days = (1...8).map { "2026-10-0\($0)" }
        health.pendingRecords = days.map { Self.hba1c(id: $0, drawn: $0) }
        let (_, sync, _) = try parts(health)
        let state = await sync.importHealthRecords().task.value
        let names = (1...8).map { "HbA1c · \($0) Oct 2026" }
        XCTAssertEqual(state, .imported(8, names: names))
        XCTAssertEqual(state.lines, Array(names.prefix(6)) + ["and 2 more"])
    }

    func testResultsWithoutVitalsAreUpToDate_US72() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.writable = []
        health.pendingRecords = [Self.hba1c()]
        let (_, sync, _) = try parts(health)
        await sync.connect()
        guard case .upToDate = sync.status else { return XCTFail("status \(sync.status)") }
    }
}
