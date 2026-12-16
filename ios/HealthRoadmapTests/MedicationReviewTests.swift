import SwiftUI
import UIKit
import XCTest
@testable import HealthRoadmap

@MainActor
final class MedicationReviewTests: XCTestCase {
    private typealias S = MedicationReview
    private var folder: URL!
    private var defaults: UserDefaults!
    private var suite: String!

    override func setUp() async throws {
        suite = "MedicationReviewTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
        folder = FileManager.default.temporaryDirectory.appending(path: suite)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        defaults.removePersistentDomain(forName: suite)
    }

    private func parts(_ client: HealthStoreClient, engine: HealthEngine) throws -> AppleHealthSync {
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        return AppleHealthSync(store: store, engine: engine, client: client,
                               memory: HealthSyncMemory(defaults: defaults), medicationMemory: MedicationMemory(defaults: defaults))
    }

    private func opened(engine: HealthEngine? = nil) async throws -> (AppleHealthSync, MedicationPage) {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingMedicines = [MedicationImportTests.order]
        let sync = try parts(health, engine: engine ?? HealthEngine())
        let imported = await sync.importMedicines().task.value
        XCTAssertEqual(imported, .imported(1))
        let page = MedicationPage()
        await page.refresh(sync)
        XCTAssertEqual(page.review.rowTitle, "1 medicine to review")
        page.send(.open)
        XCTAssertEqual(page.review.draft?.choices, [.untouched])
        return (sync, page)
    }

    func testStaleOnlyWhileReloadIsNeededOrRunning_US78_AC10() {
        let target = AppleHealthSync.ClinicalTarget(identity: .init(generation: 0, erasures: 0),
                                                    mark: .init(erase: nil, epoch: nil, erasures: 0), recordId: "test")
        let snapshot = S.Snapshot(target: target, json: "{}", offers: [])
        let draft = S.Draft(snapshot: snapshot, choices: [])
        let cases: [(S, Bool)] = [
            (.empty, false), (.pending(snapshot), false), (.reviewing(draft), false),
            (.reviewing(draft, .invalid(.init(code: .empty, index: nil))), false),
            (.saving(draft, "claim"), false), (.failed(draft, .save), false),
            (.failed(draft, .stale), true), (.reloading(draft, "claim"), true), (.saved(snapshot), false)
        ]
        for (review, expected) in cases { XCTAssertEqual(review.stale, expected, "\(review)") }
    }

    func testListKeepsTheEnginesSectionsGroupsAndOrder_US78_AC6() throws {
        let json = """
        {"current":[[
          {"row":{"externalId":"first","resourceType":"MedicationRequest"},"kind":"Prescription","displayName":"Z",
           "directions":"One daily","providerStatus":"Active","date":"Prescribed 2 Dec 2026"},
          {"row":{"externalId":"second","resourceType":"MedicationStatement"},"kind":"Reported","displayName":"A",
           "directions":"Not supplied","providerStatus":"Active","date":"Not supplied"}]],
         "past":[[{"row":{"externalId":"old","resourceType":"MedicationDispense"},"kind":"Supplied","displayName":"A",
           "directions":"Not supplied","providerStatus":"Active","date":"Not supplied","note":"Order unclear"}]]}
        """
        guard case .listed(let current, let past) = try ProviderMedicines.read(json) else { return XCTFail() }
        XCTAssertEqual(current.map { $0.lines.map(\.displayName) }, [["Z", "A"]])
        XCTAssertEqual(current[0].lines.first?.date, "Prescribed 2 Dec 2026")
        XCTAssertEqual(current[0].lines.map(\.kind), ["Prescription", "Reported"])
        XCTAssertEqual(past[0].lines.first?.kind, "Supplied")
        XCTAssertEqual(current[0].lines.last?.directions, "Not supplied")
        XCTAssertEqual(past.first?.lines.first?.note, "Order unclear")
        XCTAssertEqual(try ProviderMedicines.read(#"{"current":[],"past":[]}"#), .empty)
    }

    func testLongProviderNameWrapsAtLargestSize_US78_AC6() {
        func height(_ name: String) -> CGFloat {
            let line = ProviderMedicine(row: .init(externalId: "demo"),
                                        displayName: name, directions: "Not supplied", kind: "Prescription", providerStatus: "Active",
                                        date: "Not supplied", note: nil)
            let host = UIHostingController(rootView: ProviderMedicineLine(line: line).dynamicTypeSize(.accessibility5))
            host.safeAreaRegions = []
            return host.sizeThatFits(in: CGSize(width: 288, height: CGFloat.greatestFiniteMagnitude)).height
        }
        XCTAssertGreaterThan(height(String(repeating: "A long provider name ", count: 5)), height("A"))
    }

    func testUnavailableTapRequestsNoPermission_US72_AC21() async throws {
        let health = FakeHealthStore()
        let sync = try parts(health, engine: HealthEngine())
        let runs = sync.tapRecords(labs: .idle, medicine: .idle)
        _ = await runs?.labs?.task.value
        _ = await runs?.medicines?.task.value
        await Task.yield()
        XCTAssertNil(runs)
        XCTAssertTrue(health.clinicalRequests.isEmpty)
        XCTAssertEqual(health.requests, 0)
    }

    func testRetryAfterLabsCompleteImportsOnlyMedicines_US78_AC17() async throws {
        let health = FakeHealthStore()
        let sync = try parts(health, engine: HealthEngine())
        let unavailable = sync.availableMedicinePage
        XCTAssertNil(unavailable)
        health.supportsHealthRecords = true
        health.pendingMedicines = [MedicationImportTests.order]
        let available = sync.availableMedicinePage
        let page = try XCTUnwrap(available)
        XCTAssertEqual(page.state, .idle)
        XCTAssertEqual(health.medicationRequests, 0)
        XCTAssertTrue(health.medicationAnchors.isEmpty)
        let run = try XCTUnwrap(sync.tapRecords(labs: .upToDate, medicine: page.state)?.medicines)
        XCTAssertEqual(run.summary.state, .asking)
        XCTAssertNil(sync.tapRecords(labs: .upToDate, medicine: run.summary.state))
        let result = await run.task.value
        XCTAssertEqual(result, .imported(1))
        XCTAssertEqual(health.medicationRequests, 1)
        XCTAssertEqual(health.medicationAnchors, [nil])
        XCTAssertEqual(health.clinicalRequests, [[.medicines]])
        XCTAssertEqual(health.recordReads, 0)
        XCTAssertEqual(health.requests, 0)
    }

    func testMedicineCountsAcrossRenewalsAndWithdrawals_US78_AC17() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        let sync = try parts(health, engine: HealthEngine())
        func order(_ id: String, _ version: Int, status: String = "active") -> HealthRecord {
            HealthRecord(sourceId: "fiction", resourceType: "MedicationRequest", fhirVersion: "4.0.1", json: """
            {"resourceType":"MedicationRequest","id":"\(id)","meta":{"versionId":"\(version)"},"status":"\(status)",
             "intent":"order","medicationCodeableConcept":{"text":"Medicine \(id)"}}
            """)
        }
        health.pendingMedicines = ["A", "B", "C"].flatMap { id in (1...5).map { order(id, $0) } }
        let first = await sync.importMedicines().task.value
        XCTAssertEqual(first.outcome, "Imported 3 medicines.")
        health.pendingMedicines = [order("A", 6, status: "entered-in-error")]
        let withdrawal = await sync.importMedicines().task.value
        XCTAssertEqual(withdrawal.outcome, "Updated your medicines from Health Records.")
        XCTAssertTrue(withdrawal.complete)
        health.pendingMedicines = [order("B", 6, status: "entered-in-error"), order("D", 1)]
        let mixed = await sync.importMedicines().task.value
        XCTAssertEqual(mixed.outcome, "Imported 1 medicine.")
    }

    func testMissingDoorHidesTheCard_US78_AC6() async throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let strip = "HealthEngine = Object.assign({}, HealthEngine); delete HealthEngine.medicationListJson;"
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + strip, sourceURL: nil)
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = DemoHealthRecords.labResults
        health.pendingMedicines = DemoHealthRecords.orders
        let sync = try parts(health, engine: engine)
        XCTAssertNil(sync.availableMedicinePage)
        let runs = try XCTUnwrap(sync.tapRecords(labs: .idle, medicine: sync.availableMedicinePage?.state))
        XCTAssertNil(runs.medicines)
        let labs = await runs.labs?.task.value
        XCTAssertEqual(labs?.outcome?.headline, "Imported 3 lab results.")
        XCTAssertEqual(health.clinicalRequests, [[.labs]])
        XCTAssertTrue(health.medicationAnchors.isEmpty)
        _ = await sync.importMedicines().task.value
        let page = MedicationPage()
        await page.refresh(sync)
        XCTAssertEqual(page.list, .unavailable)
        XCTAssertNil(page.review.rowTitle)
    }

    func testTransitionTable_US78_AC10() async throws {
        struct Table: Decodable {
            let states: [String]
            let events: [String: String]
        }
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "medication-review-cases", withExtension: "json"))
        let table = try JSONDecoder().decode(Table.self, from: Data(contentsOf: url))
        let (_, page) = try await opened()
        let snapshot = try XCTUnwrap(page.review.draft?.snapshot)
        let draft = S.Draft(snapshot: snapshot, choices: [.dismiss])
        let problem = MedicationProblem(code: .empty, index: nil)
        let edit = S.Choice.taking("atorvastatin", .unknown)
        let states: [String: S] = [
            "empty": .empty, "pending": .pending(snapshot), "reviewing": .reviewing(draft),
            "saving": .saving(draft, "claim"), "failed": .failed(draft, .save), "stale": .failed(draft, .stale),
            "reloading": .reloading(draft, "claim"),
            "saved": .saved(snapshot), "untouched": page.review, "correction": .reviewing(draft, .invalid(problem))
        ]
        let events: [String: S.Event] = [
            "reload": .reload("claim"), "reloaded": .reloaded("claim", snapshot), "reloadFailed": .reloadFailed("claim"),
            "lateReload": .reloaded("late", snapshot), "lateReloadFailure": .reloadFailed("late"),
            "refresh": .refresh(snapshot), "open": .open, "edit": .edit(0, edit), "back": .back,
            "save": .save("claim"), "failure": .failure("claim", .save), "stale": .failure("claim", .stale),
            "success": .success("claim", snapshot), "invalid": .invalid("claim", problem),
            "lateSuccess": .success("late", snapshot), "lateFailure": .failure("late", .save),
            "lateInvalid": .invalid("late", problem), "finish": .finish, "erase": .erase
        ]
        XCTAssertEqual(Set(table.states), Set(states.keys))
        XCTAssertEqual(Set(table.events.keys), Set(events.keys))
        for (name, row) in table.events {
            let event = try XCTUnwrap(events[name])
            let cells = row.split(separator: " ")
            XCTAssertEqual(cells.count, table.states.count)
            for (key, cell) in zip(table.states, cells) {
                let state = try XCTUnwrap(states[key])
                let expected: S
                switch cell {
                case "-": expected = state
                case "edited": expected = .reviewing(.init(snapshot: snapshot, choices: [edit]))
                case "saving": expected = .saving(try XCTUnwrap(state.draft), "claim")
                default: expected = try XCTUnwrap(states[String(cell)])
                }
                XCTAssertEqual(S.transition(state, event), expected, "\(key) × \(name)")
            }
        }
    }

    func testDismissLeavesPlanEmptyAndNormalBackAllowsOffer_US78_AC12() async throws {
        let (sync, page) = try await opened()
        let target = sync.clinicalTarget
        let other = AppleHealthSync.ClinicalTarget(identity: target.identity, mark: target.mark, recordId: "another")
        XCTAssertFalse(page.asksOffer(on: other))
        page.send(.back)
        XCTAssertTrue(page.asksOffer(on: sync.clinicalTarget))
        page.send(.open)
        await page.save(sync)?.value
        XCTAssertEqual(page.review.message, "Choose at least one medicine.")
        page.send(.edit(0, .dismiss))
        await page.save(sync)?.value
        XCTAssertEqual(page.review, .empty)
        let record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(sync.store.recordJSON.utf8)) as? [String: Any])
        let decisions = try XCTUnwrap(record["medicationDecisions"] as? [[String: Any]])
        XCTAssertEqual(decisions.compactMap { $0["action"] as? String }, ["dismissed"])
        XCTAssertEqual((record["medications"] as? [Any])?.count, 0)
        XCTAssertTrue(page.asksOffer(on: sync.clinicalTarget))
    }

    func testSaveMatchesTheTypedSheet_US78_AC11_AC12() async throws {
        let (sync, page) = try await opened()
        let offer = try XCTUnwrap(page.review.draft?.snapshot.offers.first)
        XCTAssertEqual(offer.label, "Strength from your record: confirm your dose")
        XCTAssertEqual(offer.dose, 20)
        page.send(.edit(0, .taking("atorvastatin", .unconfirmed)))
        await page.save(sync)?.value
        XCTAssertEqual(page.review.message, "Choose your dose for Atorvastatin or say you are not sure.")
        XCTAssertNil(sync.store.myData?.medicineRows("cholesterol").first?.summary)
        page.send(.edit(0, .taking("atorvastatin", .listed(20))))
        await page.save(sync)?.value
        XCTAssertEqual(page.review, .empty)
        let reviewed = try XCTUnwrap(sync.store.myData?.medicineRows("cholesterol").first { $0.key == "statin" })
        XCTAssertEqual(reviewed.summary, "Atorvastatin 20 mg")
        let other = folder.appending(path: "typed")
        try FileManager.default.createDirectory(at: other, withIntermediateDirectories: true)
        let typed = try RecordStore(folder: other, engine: sync.store.engine, deviceId: "typed")
        let answer = try XCTUnwrap(MedicineSheet.answer(row: offer.row, status: .taking, choice: offer.drugs.first,
                                                        dose: .listed(20), typed: ""))
        await XCTAssertSaved(await typed.apply(.form(answer)))
        XCTAssertEqual(typed.myData?.medicineRows("cholesterol").first { $0.key == "statin" }, reviewed)
    }

    func testFormsAndCompetingChoices_US78_AC11_AC12() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingMedicines = ["Semaglutide", "Tirzepatide"].enumerated().map { index, name in
            HealthRecord(sourceId: "demo", resourceType: "MedicationRequest", fhirVersion: "4.0.1", json: """
            {"resourceType":"MedicationRequest","id":"demo-\(index)","status":"active","intent":"order",
            "medicationCodeableConcept":{"text":"\(name)"}}
            """)
        }
        let sync = try parts(health, engine: HealthEngine())
        _ = await sync.importMedicines().task.value
        let page = MedicationPage()
        await page.refresh(sync)
        page.send(.open)
        let draft = try XCTUnwrap(page.review.draft)
        XCTAssertEqual(draft.choices, [.untouched, .untouched])
        let first = try XCTUnwrap(draft.snapshot.offers.first)
        XCTAssertEqual(Set(first.drugs.map(\.value)), ["semaglutide_injection", "semaglutide_oral"])
        let before = sync.store.recordJSON
        page.send(.edit(0, .chooseForm))
        await page.save(sync)?.value
        XCTAssertEqual(page.review.message, "Choose the injection or the tablet.")
        page.send(.edit(0, .taking("semaglutide_oral", .unknown)))
        page.send(.edit(1, .taking("tirzepatide", .unknown)))
        await page.save(sync)?.value
        XCTAssertEqual(page.review.message, "Choose only one medicine for GLP-1.")
        XCTAssertEqual(sync.store.recordJSON, before)
        page.send(.edit(1, .untouched))
        await page.save(sync)?.value
        XCTAssertEqual(page.review.rowTitle, "1 medicine to review")
    }

    func testFailedPhoneWriteKeepsTheDraftAcrossRefreshAndRetry_US78_AC12() async throws {
        let (sync, page) = try await opened()
        page.send(.edit(0, .taking("atorvastatin", .unknown)))
        let draft = try XCTUnwrap(page.review.draft)
        let before = sync.store.recordJSON
        let file = RecordStore.file(in: folder)
        let kept = folder.appending(path: "held")
        let manager = FileManager.default
        try manager.moveItem(at: file, to: kept)
        try manager.createDirectory(at: file, withIntermediateDirectories: false)
        await page.save(sync)?.value
        XCTAssertEqual(page.review, .failed(draft, .save))
        XCTAssertEqual(page.review.message, "Your choices could not be saved. Try again.")
        XCTAssertEqual(sync.store.recordJSON, before)
        try manager.removeItem(at: file)
        try manager.moveItem(at: kept, to: file)
        await page.refresh(sync)
        XCTAssertEqual(page.review, .failed(draft, .save))
        await page.save(sync)?.value
        XCTAssertEqual(page.review, .empty)
        XCTAssertEqual(sync.store.myData?.medicineRows("cholesterol").first?.summary, "Atorvastatin")
    }

    private func failingSecondRead() throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let fake = """
        HealthEngine = Object.assign({}, HealthEngine);
        const originalList = HealthEngine.medicationListJson, originalOffers = HealthEngine.medicationReviewJson;
        let listReads = 0;
        HealthEngine.medicationListJson = (...args) => { listReads++; return originalList(...args); };
        HealthEngine.medicationReviewJson = (...args) => {
            if (listReads === 2) throw Error("unavailable");
            return originalOffers(...args);
        };
        """
        return try HealthEngine(source: String(contentsOf: url, encoding: .utf8) + "\n" + fake, sourceURL: nil)
    }

    func testReloadReadsOnceAndFailureAllowsRetry_US78_AC12() async throws {
        let engine = try failingSecondRead()
        let (sync, page) = try await opened(engine: engine)
        let sheet = MedicationReviewSheet(page: page, health: sync)
        page.send(.save("first"))
        page.send(.failure("first", .stale))
        for expected in [2, 3] {
            let task = try XCTUnwrap(sheet.submit())
            guard case .reloading = page.review else { return XCTFail() }
            XCTAssertNil(sheet.submit())
            await task.value
            let reads = try await engine.settleScript("listReads")
            XCTAssertEqual(reads, String(expected))
            if expected == 2 {
                guard case .failed(_, .stale) = page.review else { return XCTFail() }
            } else {
                XCTAssertEqual(page.review.draft?.choices, [.untouched])
            }
        }
    }

    func testFailedRefreshAfterBackClearsSheetAndClaim_US78_AC12() async throws {
        let (sync, page) = try await opened(engine: failingSecondRead())
        page.send(.save("second"))
        page.send(.failure("second", .save))
        XCTAssertEqual(page.messageClaim, "second")
        page.send(.back)
        XCTAssertNil(page.messageClaim)
        XCTAssertTrue(page.asksOffer(on: sync.clinicalTarget))
        let list = page.list
        await page.refresh(sync)
        XCTAssertEqual(page.list, list)
        XCTAssertEqual(page.review, .empty)
        XCTAssertFalse(page.asksOffer(on: sync.clinicalTarget))
        XCTAssertNil(page.messageClaim)
    }

    func testEraseDropsRefusalClaim_US78_AC12() async throws {
        let (sync, page) = try await opened()
        page.send(.save("claim"))
        page.send(.failure("claim", .stale))
        XCTAssertEqual(page.messageClaim, "claim")
        page.send(.erase)
        XCTAssertNil(page.messageClaim)
        XCTAssertFalse(page.asksOffer(on: sync.clinicalTarget))
    }

    func testStaleOfferRequiresReload_US78_AC12() async throws {
        let (sync, page) = try await opened()
        page.send(.edit(0, .dismiss))
        await XCTAssertSaved(await sync.store.apply(.form(.medicine(key: "statin", status: "taking", drug: "atorvastatin", dose: 20))))
        let before = sync.store.recordJSON
        await page.save(sync)?.value
        guard case .failed(_, .stale) = page.review else { return XCTFail() }
        await page.save(sync)?.value
        XCTAssertEqual(sync.store.recordJSON, before)
        XCTAssertEqual(page.review.message, "Your record changed. Check your choices again.")
        await page.reload(sync)?.value
        XCTAssertEqual(page.review, .empty)
        XCTAssertTrue(page.asksOffer(on: sync.clinicalTarget))
    }

    func testReloadReopensFreshOffers_US78_AC12() async throws {
        let (sync, page) = try await opened()
        page.send(.edit(0, .dismiss))
        await XCTAssertSaved(await sync.store.apply(.form(.medicine(key: "statin", status: "taking", drug: "atorvastatin", dose: 40))))
        await page.save(sync)?.value
        await page.refresh(sync)
        guard case .failed(_, .stale) = page.review else { return XCTFail() }
        await page.reload(sync)?.value
        let fresh = try XCTUnwrap(page.review.draft)
        XCTAssertEqual(fresh.choices, [.untouched])
        XCTAssertEqual(fresh.snapshot.offers.first?.row.summary, "Atorvastatin 40 mg")
        page.send(.erase)
        XCTAssertFalse(page.asksOffer(on: sync.clinicalTarget))
    }

    func testErasedPhoneRefusesOpenSheet_US78_AC5() async throws {
        let (sync, page) = try await opened()
        page.send(.edit(0, .taking("atorvastatin", .listed(20))))
        _ = await sync.store.erasePhone(historyJSON: nil) { _ in true }
        XCTAssertFalse(page.asksOffer(on: sync.clinicalTarget))
        let erased = sync.store.recordJSON
        await page.save(sync)?.value
        XCTAssertEqual(sync.store.recordJSON, erased)
        XCTAssertEqual(page.review, .empty)
        XCTAssertEqual(page.list, .unavailable)
    }

    func testEraseWhileSavingDropsClaimAndWritesNothing_US78_AC5() async throws {
        let (sync, page) = try await opened()
        let before = sync.store.recordJSON
        page.send(.edit(0, .dismiss))
        let pause = ClinicalHold()
        let line = sync.store.chain { await pause.pause() }
        await pause.waitForPause()
        let save = try XCTUnwrap(page.save(sync))
        XCTAssertTrue(page.review.busy)
        XCTAssertNil(page.save(sync))
        _ = await sync.erased(wasConnected: false)
        pause.release()
        await line.value
        await save.value
        XCTAssertEqual(page.review, .empty)
        XCTAssertEqual(sync.store.recordJSON, before)
    }

    func testYesKeeps_US78_AC13() async throws { try await answerStop(.keep) }
    func testNoStops_US78_AC13() async throws { try await answerStop(.stop) }

    private func answerStop(_ choice: S.Choice) async throws {
        try Data(DemoSample.json.utf8).write(to: RecordStore.file(in: folder))
        let sync = try parts(DemoRecord.health(arguments: ["--demo-health-records"]), engine: HealthEngine())
        _ = await sync.importMedicines().task.value
        let page = MedicationPage()
        await page.refresh(sync)
        page.send(.open)
        let draft = try XCTUnwrap(page.review.draft)
        XCTAssertEqual(draft.choices, [.untouched, .untouched, .untouched])
        let i = try XCTUnwrap(draft.snapshot.offers.firstIndex { $0.kind == .stop })
        XCTAssertEqual(draft.snapshot.offers[i].row.key, "ezetimibe")
        page.send(.edit(i, choice))
        await page.save(sync)?.value
        XCTAssertEqual(page.review.rowTitle, "2 medicines to review")
        XCTAssertEqual(sync.store.myData?.medicineRows("cholesterol").first { $0.key == "ezetimibe" }?.status,
                       choice == .keep ? .taking : .notTaking)
    }

    func testDemoAndFixedEvents_US78_AC9_AC18() async throws {
        let client = DemoRecord.health(arguments: ["--demo-health-records"])
        let sync = try parts(client, engine: HealthEngine())
        let sdk = AnalyticsMaskingTests.FakeSDK()
        let analytics = Analytics(sdk: sdk, projectId: "abc", testing: false)
        analytics.start(in: UIWindow())
        sync.analytics = analytics
        await sync.connect()
        _ = await sync.importMedicines().task.value
        let page = MedicationPage()
        await page.refresh(sync)
        guard case .listed(let current, let past) = page.list else { return XCTFail() }
        XCTAssertEqual(current.count, 3)
        XCTAssertEqual(current.first?.lines.first?.kind, "Prescription")
        XCTAssertEqual(current.first?.lines.first?.providerStatus, "Active")
        XCTAssertEqual(current.first?.lines.first?.date, "Prescribed 2 Dec 2026")
        XCTAssertEqual(past.first?.lines.first?.displayName, "Ezetimibe")
        XCTAssertEqual(page.review.rowTitle, "2 medicines to review")
        page.send(.open)
        page.send(.edit(0, .dismiss))
        await page.save(sync)?.value
        XCTAssertEqual(page.review.rowTitle, "1 medicine to review")
        page.send(.open)
        let drug = try XCTUnwrap(page.review.draft?.snapshot.offers.first?.drugs.first)
        page.send(.edit(0, .taking(drug.value, .unknown)))
        await page.save(sync)?.value
        XCTAssertEqual(page.review, .empty)
        XCTAssertEqual(page.list.lines.count, 4)
        XCTAssertEqual(sdk.calls.filter { $0.hasPrefix("event ") && $0 != "event Health Records imported" },
                       ["event Medicine list imported", "event Medicines reviewed and saved"])
        XCTAssertNil(MedicationOutcome.reviewed(.init(confirmed: 0)).event)
        XCTAssertEqual(MedicationOutcome.imported(.init(medicines: 0, added: 0, withdrawn: 1, alreadyInRecord: 0, notRead: 0)).event,
                       .medicineListImported)
    }
}
