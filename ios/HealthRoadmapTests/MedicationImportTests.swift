import HealthKit
import XCTest
@testable import HealthRoadmap

/// US-78 AC5, AC15–17, AC24. Real engine and phone file, synthetic provider records.
@MainActor
final class MedicationImportTests: XCTestCase {
    private typealias S = MedicationImport
    private var folder: URL!
    private var defaults: UserDefaults!
    private var suite: String!
    private var health: FakeHealthStore!
    private var memory: HealthSyncMemory { HealthSyncMemory(defaults: defaults) }
    private var medicines: MedicationMemory { MedicationMemory(defaults: defaults) }

    override func setUp() async throws {
        suite = "MedicationImportTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
        folder = FileManager.default.temporaryDirectory.appending(path: suite)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingMedicines = [Self.order]
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        defaults.removePersistentDomain(forName: suite)
    }

    static let order = HealthRecord(sourceId: "fiction", resourceType: "MedicationRequest", fhirVersion: "4.0.1", json: """
    {"resourceType":"MedicationRequest","id":"fiction","status":"active","intent":"order","medicationCodeableConcept":{"text":"Lipitor 20 mg"}}
    """)

    private func parts(engine: HealthEngine) throws -> AppleHealthSync {
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        return AppleHealthSync(store: store, engine: engine, client: health, memory: memory, medicationMemory: medicines)
    }

    private func rows(_ store: RecordStore) throws -> Int {
        let record = try JSONSerialization.jsonObject(with: Data(store.recordJSON.utf8)) as? [String: Any]
        return (record?["medicationRecords"] as? [[String: Any]])?.count ?? 0
    }

    func testTransitions_US78_AC17() throws {
        let target = try parts(engine: HealthEngine()).clinicalTarget
        let batches = [(1, 1, 1, 1, 1), (0, 0, 1, 0, 0), (0, 0, 0, 1, 0), (0, 0, 0, 0, 0), (0, 0, 0, 1, 1)].map {
            MedicationImportCounts(medicines: $0.0, added: $0.1, withdrawn: $0.2, alreadyInRecord: $0.3, notRead: $0.4)
        }
        let events: [S.Event] = [.tapped, .answered(target)] + batches.map { S.Event.ended(target, $0) } + [.failed, .erased]
        let results = batches.map { S.Phase.finished(target, $0) } + [.finished(target, nil)]
        XCTAssertEqual(results.map(\.state), [.imported(1), .updated, .upToDate, .nothingFound, .failed, .failed])
        func row(_ phase: S.Phase) -> [S.Phase] { events.map { S.transition(phase, $0) } }
        XCTAssertEqual(row(.asking), [.asking, .importing(target)] + Array(repeating: .asking, count: batches.count) + [.refused, .idle])
        XCTAssertEqual(row(.importing(target)), [.importing(target), .importing(target)] + results + [.idle])
        let other = S.Target(identity: target.identity, mark: target.mark, recordId: "other")
        XCTAssertEqual(S.transition(.importing(target), .ended(other, batches[0])), .importing(target))
        // Only the first three outcomes complete the import. The rest allow another tap.
        for phase in [S.Phase.idle, .refused] + Array(results.suffix(3)) {
            XCTAssertEqual(row(phase), [.asking] + Array(repeating: phase, count: events.count - 2) + [.idle])
        }
        for phase in results.prefix(3) { XCTAssertEqual(row(phase), Array(repeating: phase, count: events.count - 1) + [.idle]) }
    }

    func testOneTapSharesPermissionAndReadTurn_US78_AC17() async throws {
        let sync = try parts(engine: HealthEngine())
        let pause = ClinicalHold()
        health.pendingRecords = DemoHealthRecords.labResults
        health.requestHold = { await pause.pause() }
        let runs = try XCTUnwrap(sync.tapRecords(labs: .idle, medicine: sync.availableMedicinePage?.state))
        let lab = try XCTUnwrap(runs.labs)
        let first = try XCTUnwrap(runs.medicines)
        await pause.waitForPause()
        XCTAssertEqual(lab.summary.state, .asking)
        XCTAssertEqual(first.summary.state, .asking)
        XCTAssertNil(sync.tapRecords(labs: lab.summary.state, medicine: first.summary.state))
        XCTAssertTrue(sync.importMedicines().summary === first.summary)
        XCTAssertTrue(sync.availableMedicinePage === first.summary)
        pause.release()
        let labs = await lab.task.value
        let result = await first.task.value
        XCTAssertEqual(health.clinicalRequests, [[.labs, .medicines]])
        XCTAssertEqual(health.requests, 0)
        XCTAssertEqual(labs.outcome?.headline, "Imported 3 lab results.")
        XCTAssertEqual(result, .imported(1))
        XCTAssertEqual(health.peakLabReads, 1)
        XCTAssertEqual(health.medicationAnchors, [nil])
        XCTAssertEqual(health.recordReads, 1)
        XCTAssertEqual(health.medicationRequests, 1)
        XCTAssertEqual(try rows(sync.store), 1)
        XCTAssertEqual(sync.medicineImportPage.state, .idle)
        let again = await sync.importMedicines().task.value
        XCTAssertEqual(again, .upToDate)
        XCTAssertEqual(health.medicationAnchors, [nil, nil])
        XCTAssertNil(medicines.anchor)
        XCTAssertNil(memory.labResultsAnchor)
        XCTAssertFalse(memory.connected)
        XCTAssertTrue(health.observed.isEmpty)
        XCTAssertTrue(health.saved.isEmpty)
        XCTAssertTrue(health.sampleAnchors.isEmpty)
    }

    func testEraseDuringReadDropsItAndHidesOutcome_US78_AC5() async throws {
        let sync = try parts(engine: HealthEngine())
        let pause = ClinicalHold()
        health.pendingRecords = DemoHealthRecords.labResults
        health.labHold = { await pause.pause() }
        health.medicationHold = health.labHold
        let runs = try XCTUnwrap(sync.tapRecords(labs: .idle, medicine: .idle))
        let run = try XCTUnwrap(runs.medicines)
        let lab = try XCTUnwrap(runs.labs)
        await pause.waitForPause()
        XCTAssertNil(sync.tapRecords(labs: lab.summary.state, medicine: run.summary.state))
        _ = await sync.store.erasePhone(historyJSON: nil) { _ in true }
        XCTAssertEqual(run.summary.state, .idle)
        let erased = sync.store.recordJSON
        pause.release()
        let result = await run.task.value
        XCTAssertEqual(result, .idle)
        let labResult = await lab.task.value
        XCTAssertEqual(labResult, .idle)
        XCTAssertEqual(lab.summary.state, .idle)
        XCTAssertEqual(sync.store.recordJSON, erased)
        XCTAssertEqual(try rows(sync.store), 0)
        health.medicationHold = nil
        health.labHold = nil
        await sync.foreground()
        XCTAssertEqual(health.medicationAnchors.count + health.recordReads, 1)
        let fresh = await sync.importMedicines().task.value
        XCTAssertEqual(fresh, .imported(1))
        XCTAssertFalse(memory.connected)
    }

    func testGenerationAloneCancelsAQueuedSave_US78_AC5() async throws {
        let sync = try parts(engine: HealthEngine())
        let pause = ClinicalHold()
        let line = sync.store.chain { await pause.pause() }
        await pause.waitForPause()
        let run = sync.importMedicines()
        for _ in 0..<100 where health.medicationAnchors.isEmpty { await Task.yield() }
        XCTAssertEqual(health.medicationAnchors, [nil])
        _ = await sync.erased(wasConnected: false)
        pause.release()
        await line.value
        let result = await run.task.value
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(try rows(sync.store), 0)
    }

    /// A connection older than both clinical types asks for them in one sheet, never two in a row.
    func testForegroundAsksForBothClinicalTypesInOneRequest_US78_AC15() async throws {
        memory.connected = true
        memory.labResultsAsked = nil
        health.recordsStayDue = true
        let sync = try parts(engine: HealthEngine())
        await sync.foreground()
        XCTAssertEqual(health.clinicalRequests, [[.labs, .medicines]])
        XCTAssertNotNil(memory.labResultsAsked)
        XCTAssertNotNil(medicines.asked)
        await sync.foreground()
        XCTAssertEqual(health.clinicalRequests.count, 1)
    }

    func testForegroundAndTapShareOneMedicineRequestAndRememberClosedSheet_US78_AC15() async throws {
        memory.connected = true
        memory.labResultsAsked = .now
        health.recordsStayDue = true
        let pause = ClinicalHold()
        health.medicationRequestHold = { await pause.pause() }
        let sync = try parts(engine: HealthEngine())
        let foreground = Task { await sync.foreground() }
        await pause.waitForPause()
        health.medicationRequestHold = nil
        let run = sync.importMedicines()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(run.summary.state, .asking)
        XCTAssertTrue(health.medicationAnchors.isEmpty)
        pause.release()
        _ = await run.task.value
        await foreground.value
        await sync.foreground()
        XCTAssertEqual(health.medicationRequests, 1)
        XCTAssertEqual(health.requestCalls, 0)
        XCTAssertNotNil(medicines.asked)
        XCTAssertEqual(try rows(sync.store), 1)
    }

    func testPermissionErrorAndHiddenRefusal_US78_AC15_AC17() async throws {
        let sync = try parts(engine: HealthEngine())
        health.medicationRequestError = CocoaError(.featureUnsupported)
        let failure = await sync.importMedicines().task.value
        XCTAssertEqual(failure, .failed)
        XCTAssertNil(medicines.asked)
        XCTAssertTrue(health.medicationAnchors.isEmpty)
        health.medicationRequestError = nil
        health.pendingMedicines = []
        let hidden = await sync.importMedicines().task.value
        XCTAssertEqual(hidden, .nothingFound)
        XCTAssertEqual(health.medicationAnchors, [nil])
        XCTAssertEqual(health.requestCalls, 0)
        XCTAssertEqual(health.recordReads, 0)
        XCTAssertNotNil(medicines.asked)
        health.supportsHealthRecords = false
        let unsupported = await sync.importMedicines().task.value
        XCTAssertEqual(unsupported, .failed)
        XCTAssertEqual(health.medicationRequests, 2)
    }

    func testBackgroundSilentMedicinesAloneCountAsAccess_US78_AC16() async throws {
        XCTAssertEqual(HealthKitClient.medicationRecords, HKClinicalType(.medicationRecord))
        XCTAssertFalse(HealthKitClient.requested.share.contains(HealthKitClient.medicationRecords))
        XCTAssertFalse(HealthKitClient.requested.read.contains(HealthKitClient.medicationRecords))
        memory.connected = true
        health.writable = []
        let sync = try parts(engine: HealthEngine())
        let page = sync.medicineImportPage
        let records = health.pendingMedicines
        health.pendingMedicines = []
        await sync.refresh()
        XCTAssertNil(medicines.anchor)
        XCTAssertEqual(sync.status, .notAllowed)
        health.pendingMedicines = records
        await sync.refresh()
        XCTAssertEqual(try rows(sync.store), 1)
        guard case .upToDate = sync.status else { return XCTFail("Medicines alone grant access") }
        let anchor = try XCTUnwrap(medicines.anchor)
        await sync.refresh()
        XCTAssertEqual(health.medicationAnchors, [nil, nil, anchor])
        XCTAssertEqual(medicines.rules, 1)
        XCTAssertEqual(health.medicationRequests, 0)
        XCTAssertNil(memory.labResultsAnchor)
        XCTAssertNil(sync.medicationImport)
        XCTAssertEqual(page.state, .idle)
    }

    func testFailedWriteDoesNotLoseTheCursor_US78_AC16() async throws {
        memory.connected = true
        let sync = try parts(engine: HealthEngine())
        let old = Data("older".utf8)
        medicines.advance(old, rules: 0)
        let file = sync.store.file
        try FileManager.default.removeItem(at: file)
        try FileManager.default.createDirectory(at: file, withIntermediateDirectories: false)
        await sync.refresh()
        guard case .failed = sync.status else { return XCTFail("Expected a phone write failure") }
        XCTAssertEqual(health.medicationAnchors, [nil])
        XCTAssertEqual(medicines.anchor, old)
        XCTAssertEqual(medicines.rules, 0)
        XCTAssertEqual(try rows(sync.store), 0)
        try FileManager.default.removeItem(at: file)
        await sync.refresh()
        XCTAssertEqual(health.medicationAnchors, [nil, nil])
        XCTAssertEqual(medicines.rules, 1)
        XCTAssertNotEqual(medicines.anchor, old)
        XCTAssertEqual(try rows(sync.store), 1)
    }

    func testUnreadOrderDoesNotPinLaterTakingOffers_US78_AC16() async throws {
        memory.connected = true
        let sync = try parts(engine: HealthEngine())
        let bad = HealthRecord(sourceId: "fiction", resourceType: "MedicationRequest", fhirVersion: "4.0.1", json: "{")
        health.pendingMedicines = [bad]
        await sync.refresh()
        let first = try XCTUnwrap(medicines.anchor)
        XCTAssertTrue(medicines.incomplete)
        health.pendingMedicines = [Self.order]
        await sync.refresh()
        let second = try XCTUnwrap(medicines.anchor)
        XCTAssertNotEqual(first, second)
        XCTAssertTrue(medicines.incomplete)
        let json = try await sync.medicationView(.review, on: sync.clinicalTarget)
        let draft = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        let offers = try XCTUnwrap(draft["offers"] as? [[String: Any]])
        XCTAssertEqual(offers.first?["kind"] as? String, "taking")
        XCTAssertEqual(offers.first?["drugs"] as? [String], ["atorvastatin"])
        XCTAssertEqual(health.medicationAnchors, [nil, first])
        let clean = await sync.importMedicines().task.value
        XCTAssertEqual(clean, .upToDate)
        XCTAssertFalse(medicines.incomplete)
        health.pendingMedicines = [bad]
        await sync.refresh()
        XCTAssertTrue(medicines.incomplete)
        let third = try XCTUnwrap(medicines.anchor)
        XCTAssertNotEqual(third, second)
        health.pendingMedicines = []
        await sync.refresh()
        XCTAssertTrue(medicines.incomplete)
        XCTAssertEqual(health.medicationAnchors, [nil, first, nil, second, third])
    }

    func testMissingFHIRStillWritesTypedValues_US78_AC16() async throws {
        memory.connected = true
        let sync = try parts(engine: HealthEngine())
        await XCTAssertSaved(await sync.store.apply(.add(metric: "weight", value: 82, day: "2026-10-20")))
        health.pendingMedicines = [nil, Self.order]
        await sync.refresh()
        guard case .upToDate = sync.status else { return XCTFail("Expected a completed pass") }
        XCTAssertEqual(health.saved.map(\.values), [["weight": 82]])
        XCTAssertEqual(try rows(sync.store), 1)
        XCTAssertTrue(medicines.incomplete)
        let first = try XCTUnwrap(medicines.anchor)
        health.pendingMedicines = [nil]
        await sync.refresh()
        XCTAssertNotEqual(try XCTUnwrap(medicines.anchor), first)
        let manual = await sync.importMedicines().task.value
        XCTAssertEqual(manual, .failed)
        XCTAssertTrue(medicines.incomplete)
    }

    func testEmptyBatchAdvancesOnlyAnExistingAnchor_US78_AC16() async throws {
        memory.connected = true
        let sync = try parts(engine: HealthEngine())
        health.pendingMedicines = []
        let old = Data("old".utf8)
        medicines.advance(old, rules: 1)
        medicines.incomplete = true
        await sync.refresh()
        XCTAssertEqual(health.medicationAnchors, [old])
        XCTAssertNotEqual(try XCTUnwrap(medicines.anchor), old)
        XCTAssertTrue(medicines.incomplete)
        medicines.reset()
        medicines.incomplete = true
        await sync.refresh()
        XCTAssertNil(medicines.anchor)
        XCTAssertFalse(medicines.incomplete)
    }

    func testAdoptedEraseClearsIncompleteBeforeConnectReads_US78_AC5() async throws {
        let sync = try parts(engine: HealthEngine())
        memory.eraseSeen = EraseSeen(epoch: 0, source: "phone")
        medicines.incomplete = true
        _ = await sync.store.erasePhone(historyJSON: nil) { _ in true }
        health.authorizationError = CocoaError(.featureUnsupported)
        await sync.connect()
        XCTAssertGreaterThan(memory.eraseSeen?.epoch ?? 0, 0)
        XCTAssertFalse(medicines.incomplete)
        XCTAssertTrue(health.medicationAnchors.isEmpty)
    }

    func testRefusedMedicineTargetEndsQuietlyAndClearsTap_US78_AC5() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8)
        memory.connected = true
        for (reason, day) in [("erased", "2026-10-20"), ("not-open", "2026-10-21")] {
            let refusal = """
            HealthEngine = Object.assign({}, HealthEngine);
            HealthEngine.medicationImportJson = () => Promise.resolve({ok:false, kind:'refused', reason:'\(reason)', message:'gone'});
            """
            let sync = try parts(engine: HealthEngine(source: source + "\n" + refusal, sourceURL: nil))
            await XCTAssertSaved(await sync.store.apply(.add(metric: "weight", value: 82, day: day)))
            let written = health.saved.count
            await sync.refresh()
            XCTAssertFalse(sync.run.passing)
            guard case .upToDate = sync.status else { return XCTFail(reason) }
            XCTAssertEqual(health.saved.dropFirst(written).map(\.values), [["weight": 82]])
            XCTAssertNil(medicines.anchor)
            let run = sync.importMedicines()
            let outcome = await run.task.value
            XCTAssertEqual(outcome, .idle)
            XCTAssertEqual(run.summary.state, .idle)
            XCTAssertEqual(try rows(sync.store), 0)
        }
    }

    func testPersistentMedicineRefusalSkipsOnlyMedicinesUntilLaterPass_US78_AC5() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8)
        let refusal = """
        HealthEngine = Object.assign({}, HealthEngine);
        const importMedicines = HealthEngine.medicationImportJson;
        let refusals = 2;
        HealthEngine.medicationImportJson = (...args) => refusals-- > 0
            ? Promise.resolve({ok:false, kind:'refused', reason:'not-open', message:'gone'})
            : importMedicines(...args);
        """
        memory.connected = true
        let engine = try HealthEngine(source: source + "\n" + refusal, sourceURL: nil)
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        var rereads = 0
        let sync = AppleHealthSync(store: store, engine: engine, client: health, memory: memory,
                                   medicationMemory: medicines, reread: { rereads += 1 })
        let old = Data("old".utf8)
        medicines.advance(old, rules: 1)
        medicines.incomplete = true
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 82, day: "2026-10-20")))
        for pass in 1...2 {
            await sync.refresh()
            XCTAssertFalse(sync.run.passing)
            guard case .upToDate = sync.status else { return XCTFail("Expected a completed pass") }
            XCTAssertEqual(health.saved.map(\.values), [["weight": 82]])
            XCTAssertEqual(rereads, pass)
            XCTAssertEqual(health.medicationAnchors.count, pass)
            XCTAssertEqual(medicines.anchor, old)
            XCTAssertEqual(medicines.rules, 1)
            XCTAssertTrue(medicines.incomplete)
            XCTAssertNil(sync.medicationImport)
            XCTAssertEqual(try rows(store), 0)
        }
        await sync.refresh()
        XCTAssertEqual(health.medicationAnchors, [old, old, old])
        XCTAssertNotEqual(try XCTUnwrap(medicines.anchor), old)
        XCTAssertEqual(try rows(store), 1)
    }

    func testInvalidBatchKeepsMemoryAndAllowsTypedWrites_US78_AC16() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let refusal = """
        HealthEngine = Object.assign({}, HealthEngine);
        HealthEngine.medicationImportJson = () => Promise.resolve({
            ok:false, kind:'refused', reason:'invalid-edit', message:'invalid'
        });
        """
        memory.connected = true
        let old = Data("old".utf8)
        medicines.advance(old, rules: 1)
        medicines.incomplete = true
        let source = try String(contentsOf: url, encoding: .utf8)
        let sync = try parts(engine: HealthEngine(source: source + "\n" + refusal, sourceURL: nil))
        await XCTAssertSaved(await sync.store.apply(.add(metric: "weight", value: 82, day: "2026-10-20")))
        for _ in 1...2 {
            await sync.refresh()
            guard case .upToDate = sync.status else { return XCTFail("Expected a completed pass") }
            XCTAssertEqual(health.saved.map(\.values), [["weight": 82]])
            XCTAssertEqual(medicines.anchor, old)
            XCTAssertEqual(medicines.rules, 1)
            XCTAssertTrue(medicines.incomplete)
            XCTAssertEqual(try rows(sync.store), 0)
        }
        XCTAssertEqual(health.medicationAnchors, [old, old])
    }

    func testLockedMedicineReadWaitsForUnlockAndRetries_US78_AC16() async throws {
        memory.connected = true
        health.medicationLocked = true
        let sync = try parts(engine: HealthEngine())
        await sync.refresh()
        XCTAssertEqual(sync.status, .waitingForUnlock)
        XCTAssertEqual(health.medicationAnchors, [nil])
        XCTAssertNil(medicines.anchor)
        XCTAssertEqual(try rows(sync.store), 0)
        health.medicationLocked = false
        await sync.refresh()
        XCTAssertEqual(health.medicationAnchors, [nil, nil])
        XCTAssertNotNil(medicines.anchor)
        XCTAssertEqual(try rows(sync.store), 1)
    }

    func testViewsAndReviewSaveUseTheSameTarget_US78_AC24() async throws {
        let sync = try parts(engine: HealthEngine())
        let imported = await sync.importMedicines().task.value
        XCTAssertEqual(imported, .imported(1))
        let target = sync.clinicalTarget
        let list = try await sync.medicationView(.list, on: target)
        let groups = try JSONSerialization.jsonObject(with: Data(list.utf8)) as? [String: Any]
        XCTAssertEqual((groups?["current"] as? [Any])?.count, 1)
        let review = try await sync.medicationView(.review, on: target)
        var draft = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(review.utf8)) as? [String: Any])
        draft["choices"] = [["kind": "taking", "drug": "atorvastatin", "dose": 20] as [String: Any]]
        let edit = MedicationEdit.review(String(decoding: try JSONSerialization.data(withJSONObject: draft), as: UTF8.self))
        let saved = await sync.saveMedicines(edit, on: target)
        XCTAssertEqual(try saved.get(), .reviewed(MedicationReviewCounts(confirmed: 1)))
        let replay = await sync.saveMedicines(edit, on: target)
        guard case .failure(.stale) = replay else { return XCTFail("A stale draft must fail") }
        _ = await sync.store.erasePhone(historyJSON: nil) { _ in true }
        let moved = await sync.saveMedicines(edit, on: target)
        guard case .failure(.moved) = moved else { return XCTFail("An erase must invalidate the target") }
    }

    func testOlderEngineWithoutImportDoorKeepsFileAnchorAndRules_US78_AC24() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let strip = "HealthEngine = Object.assign({}, HealthEngine); delete HealthEngine.medicationImportJson;"
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + strip, sourceURL: nil)
        memory.connected = true
        let old = Data("older".utf8)
        medicines.advance(old, rules: 0)
        let sync = try parts(engine: engine)
        XCTAssertNil(sync.availableMedicinePage)
        let before = sync.store.recordJSON
        await sync.refresh()
        let manual = await sync.importMedicines().task.value
        XCTAssertEqual(manual, .failed)
        XCTAssertEqual(health.medicationAnchors, [nil, nil])
        XCTAssertEqual(sync.store.recordJSON, before)
        XCTAssertEqual(medicines.anchor, old)
        XCTAssertEqual(medicines.rules, 0)
    }

    func testMissingViewReviewSaveAndRulesDoorsAreUnavailable_US78_AC24() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let strip = """
        HealthEngine = Object.assign({}, HealthEngine);
        delete HealthEngine.medicationListJson;
        delete HealthEngine.medicationReviewJson;
        delete HealthEngine.medicationReviewSaveJson;
        delete HealthEngine.medicationRecordsRulesJson;
        """
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + strip, sourceURL: nil)
        memory.connected = true
        let sync = try parts(engine: engine)
        let target = sync.clinicalTarget
        let before = sync.store.recordJSON
        await sync.refresh()
        XCTAssertTrue(health.medicationAnchors.isEmpty)
        XCTAssertFalse(health.recordAnchors.isEmpty, "The pass still ran")
        for view in [AppleHealthSync.MedicationView.list, .review] {
            do {
                _ = try await sync.medicationView(view, on: target)
                XCTFail("A missing door must not draw an empty view")
            } catch MedicationFailure.unavailable {}
        }
        let result = await sync.saveMedicines(.review("{}"), on: target)
        guard case .failure(.unavailable) = result else { return XCTFail("Missing Save must be unavailable") }
        XCTAssertEqual(sync.store.recordJSON, before)
    }
}
