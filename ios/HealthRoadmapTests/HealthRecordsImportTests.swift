import XCTest
@testable import HealthRoadmap

/// US-72 AC20: Health Records named in the app. The Apple Health page's one state and its words,
/// the import through the one existing path,
/// onboarding's words, and the demo's Health Records. HealthKit is faked (`FakeHealthStore`).
@MainActor
final class HealthRecordsImportTests: XCTestCase {
    private typealias S = HealthRecordsImport
    private var folder: URL!
    private var defaults: UserDefaults!
    private var suite: String!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Health Records Page \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        suite = "HealthRecordsImportTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        defaults.removePersistentDomain(forName: suite)
    }

    private func recordsStore() -> FakeHealthStore {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        return health
    }

    private func parts(_ health: HealthStoreClient) throws -> (RecordStore, AppleHealthSync) {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        return (store, AppleHealthSync(store: store, engine: engine, client: health, memory: memory, medicationMemory: MedicationMemory(defaults: defaults)))
    }

    /// Every state against every event: the whole table.
    func testTheTransitionTable_US72_AC20() {
        let imported = S.imported(1, names: ["Name · Day"])
        let failure = S.failed("New")
        let events: [S.Event] = [.tapped, .answered, .ended(.init()), .ended(.init(found: true)),
                                 .ended(.init(found: true, active: true)),
                                 .ended(.init(found: true, active: true, rows: 1, names: ["Name · Day"])),
                                 .ended(.init(failure: "New")), .erased]
        let old = S.failed("Old")
        let table: [(S, Bool, [S])] = [
            (.idle, true, [.asking, .idle, .idle, .idle, .idle, .idle, .idle, .idle]),
            (.asking, false, [.asking, .importing, .nothingFound, .noneAdded, .upToDate, imported, failure, .idle]),
            (.importing, false, [.importing, .importing, .nothingFound, .noneAdded, .upToDate, imported, failure, .idle]),
            (imported, false, Array(repeating: imported, count: 7) + [.idle]),
            (.upToDate, false, Array(repeating: .upToDate, count: 7) + [.idle]),
            (.noneAdded, false, Array(repeating: .noneAdded, count: 7) + [.idle]),
            (.nothingFound, true, [.asking] + Array(repeating: .nothingFound, count: 6) + [.idle]),
            (old, true, [.asking, old, old, old, old, old, old, .idle]),
        ]
        for (state, canStart, expected) in table {
            XCTAssertEqual(expected.count, events.count)
            for (event, next) in zip(events, expected) {
                let move = S.transition(state, event)
                XCTAssertEqual(move.state, next, "\(state) x \(event)")
                XCTAssertEqual(move.started, canStart && event == .tapped)
            }
        }
    }

    func testOutcomePrecedence_US72_AC20() {
        let table: [(S.Ended, S)] = [
            (.init(found: true, active: true, rows: 1, names: ["Name"], failure: "Error"), .imported(1, names: ["Name"])),
            (.init(found: true, active: true, failure: "Error"), .failed("Error")),
            (.init(failure: "Error"), .failed("Error")),
            (.init(active: true), .nothingFound),
            (.init(found: true, active: true), .upToDate),
            (.init(found: true), .noneAdded),
        ]
        for (facts, expected) in table { XCTAssertEqual(facts.outcome, expected) }
        XCTAssertTrue(S.imported(1, names: []).lines.isEmpty)
    }

    /// AC22: the page draws the engine's lines as sent. An engine before them, or a field Swift cannot
    /// read, gives the count with no list, and the save's answer still decodes.
    func testThePageDrawsTheEnginesLinesAndAnOlderEngineGivesTheCountAlone_US72_AC22() throws {
        func ended(_ fields: String) throws -> S.Ended {
            let json = #"{"ok":true,"healthRecords":{"added":2,"corrected":1,"withdrawn":0,"alreadyInRecord":0,"notRead":0"# + fields + "}}"
            return S.Ended(saved: try JSONDecoder().decode(EditOutcome.self, from: Data(json.utf8)).healthRecords)
        }
        let lines = (1...7).map { "Ferritin · \($0) Oct 2026" }
        let sent = try ended(#","held":true,"lines":"# + String(decoding: try JSONEncoder().encode(lines), as: UTF8.self))
        XCTAssertEqual(sent.outcome, .imported(7, names: lines))
        XCTAssertEqual(sent.outcome.lines, Array(lines.prefix(6)) + ["and 1 more"])
        XCTAssertEqual(try ended(#","held":true,"lines":[]"#).outcome, .upToDate)
        XCTAssertEqual(try ended(#","held":false,"lines":[]"#).outcome, .noneAdded)
        let table: [(String, S)] = [
            ("", .imported(3, names: [])),
            (#","held":"yes","lines":[1,2]"#, .imported(3, names: [])),
            (#","held":true,"lines":{"a":1}"#, .imported(3, names: [])),
        ]
        for (fields, expected) in table {
            XCTAssertEqual(try ended(fields).outcome, expected, fields)
            XCTAssertTrue(try ended(fields).outcome.lines.isEmpty)
        }
        XCTAssertEqual(S.Ended(saved: nil).outcome, .noneAdded)
    }

    // MARK: The page's words, state by state

    func testEachStateSaysItsWords_US72_AC20() {
        XCTAssertEqual(S.noneAdded.outcome?.headline, "No new lab results to add.")
        XCTAssertEqual(S.noneAdded.outcome?.detail, "The results in Health Records are already in your record, or are not ones this app reads yet.")
        XCTAssertTrue(S.noneAdded.complete)
        XCTAssertNil(S.idle.outcome)
        XCTAssertNil(S.asking.outcome)
        XCTAssertNil(S.importing.outcome)
        XCTAssertEqual(HealthRecordsText.reading, "Reading Health Records…")
        XCTAssertEqual(S.upToDate.outcome?.headline, "Your lab results from Health Records are already in your blood tests.")
        XCTAssertNil(S.upToDate.outcome?.detail)
        XCTAssertTrue(S.upToDate.complete)
        XCTAssertTrue(S.upToDate.lines.isEmpty)
        XCTAssertTrue(S.imported(1, names: ["Name · Day"]).complete)
        XCTAssertFalse(S.nothingFound.complete)
        XCTAssertFalse(S.failed("Failed").complete)
        XCTAssertEqual(S.imported(3, names: []).outcome?.headline, "Imported 3 lab results.")
        XCTAssertEqual(S.imported(1, names: []).outcome?.headline, "Imported 1 lab result.")
        XCTAssertNil(S.imported(3, names: []).outcome?.detail)
        XCTAssertEqual(S.nothingFound.outcome?.headline, "No lab results found in Health Records.")
        XCTAssertEqual(S.nothingFound.outcome?.detail,
                       "To add your provider: open the Health app, tap Browse, then Health Records, then Add Account. To let this app read them: Health app › Sharing › Apps › Dr Brad.")
        XCTAssertEqual(S.failed(HealthRecordsText.failed).outcome?.headline, "Something went wrong inside the app.")

        XCTAssertEqual(HealthRecordsText.importRecords, "Import from Health Records")
        XCTAssertEqual(HealthRecordsText.importButton, "Import lab results")
        XCTAssertEqual(HealthRecordsText.done, "Done")
    }

    /// The Sharing path names the app as the Health app lists it.
    func testTheSharingPathNamesTheAppsDisplayName_US72_AC20() throws {
        let name = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)
        XCTAssertEqual(HealthRecordsText.appName, name)
        XCTAssertTrue(HealthRecordsText.howToAdd.hasSuffix("Apps › \(name)."))
    }

    func testThePageAndSourceWords_US72_AC20() {
        XCTAssertEqual(HealthRecordsText.source, "Apple Health")
        XCTAssertEqual(HealthRecordsText.sourceDetail, "Lab results and medicines from Health Records")
        XCTAssertEqual(HealthRecordsText.sourceFooter, "Lab results and medicines your healthcare provider sent to the Health app. The app reads those and nothing else from your health records.")
        XCTAssertEqual(HealthRecordsText.about, "Your healthcare provider can send lab results and medicines to the Health app on this iPhone. This app reads those lab results and medicines, and nothing else from your health records. It adds the lab results it recognises to your blood tests, and lists your medicines for you to review.")
        XCTAssertEqual(HealthRecordsText.footnote, "Health Records is offered by Apple in the US, Canada and the UK. Results stay in your record, on this iPhone or in your own cloud.")
        XCTAssertEqual(HealthRecordsText.settingsRow, "Health Records")
        XCTAssertEqual(HealthRecordsText.settingsStatus, "Lab results and medicines")
    }

    // MARK: Only where Health Records works

    func testOnboardingNamesLabsAndMedicinesOnlyWhereHealthRecordsWorks_US72_AC20() {
        let without = OnboardingView.healthDetail(labResults: false)
        XCTAssertEqual(without, "So you type less. Your sex, birth date, height, weight, waist and blood pressure go only into your record, on this iPhone or in your own cloud. Values you add here are saved back to Apple Health.")
        XCTAssertEqual(OnboardingView.healthDetail(labResults: true),
                       without + " Lab results and medicines your healthcare provider sent to Health Records come in too, so your blood tests fill in and your medicines are ready for you to check.")

        XCTAssertEqual(HealthFillScene.items(labResults: false).map { $0.name }, ["Sex", "Birth date", "Height", "Weight", "Waist", "Blood pressure"])
        XCTAssertEqual(HealthFillScene.items(labResults: true).suffix(2).map { $0.name }, ["Lab results", "Medicines"])
        XCTAssertEqual(HealthFillScene.spoken(labResults: false), "Apple Health fills in six things: sex, birth date, height, weight, waist, blood pressure.")
        XCTAssertEqual(HealthFillScene.spoken(labResults: true), "Apple Health fills in eight things: sex, birth date, height, weight, waist, blood pressure, lab results, medicines.")
    }

    // MARK: The import, by starting state

    private var memory: HealthSyncMemory { HealthSyncMemory(defaults: defaults) }
    private static var result: HealthRecord { DemoHealthRecords.labResults[1] }

    private var firstRead: S { .imported(1, names: ["HbA1c · " + DayText.short("2026-12-01")]) }

    func testOverlappingImportsWithoutAConnection_US72_AC20() async throws { try await overlappingImports(connected: false) }

    func testOverlappingImportsWithAConnection_US72_AC20() async throws { try await overlappingImports(connected: true) }

    private func overlappingImports(connected: Bool) async throws {
        memory.connected = connected
        let health = recordsStore()
        health.recordsStayDue = true
        health.pendingRecords = [Self.result]
        let (_, sync) = try parts(health)
        sync.start()
        var reopened: S.Summary?
        health.onLabRead = { [weak sync] in
            reopened = sync?.importPage
            XCTAssertEqual(reopened?.state, .importing)
        }
        let page = sync.importPage
        let first = try XCTUnwrap(sync.tapRecords(labs: page.state, medicine: nil)?.labs)
        XCTAssertEqual(first.summary.state, .asking)
        XCTAssertNil(sync.tapRecords(labs: first.summary.state, medicine: nil), "second tap before the task gets a turn")
        let second = sync.importHealthRecords()
        XCTAssertTrue(first.task == second.task)
        XCTAssertTrue(sync.importPage === first.summary)
        let result = await second.task.value
        let original = await first.task.value
        XCTAssertEqual(result, firstRead)
        XCTAssertEqual(original, result)
        XCTAssertEqual(reopened?.state, result)
        XCTAssertEqual(health.clinicalRequests, [[.labs]])
        XCTAssertEqual(sync.importPage.state, .idle)
        XCTAssertEqual(health.labRequests, 1)
        XCTAssertEqual(health.recordReads, 1)
    }

    func testConnectAndRefreshQueueBehindManualRead_US72_AC20() async throws {
        let health = recordsStore()
        let hold = ClinicalHold()
        health.labHold = { await hold.pause() }
        let (_, sync) = try parts(health)
        let tap = sync.importHealthRecords()
        await hold.waitForPause()
        health.labHold = nil
        let first = sync.labTurn
        let connect = Task { await sync.connect() }
        while sync.labTurn == first && health.recordReads == 0 { await Task.yield() }
        let refresh = Task { await sync.refresh() }
        while sync.waiting.isEmpty && health.recordReads == 0 { await Task.yield() }
        hold.release()
        _ = await tap.task.value
        await connect.value
        await refresh.value
        XCTAssertEqual(health.peakLabReads, 1)
        XCTAssertEqual(health.recordReads, 3)
    }

    func testEraseDuringPermissionStopsBeforeReading_US72_AC20() async throws {
        let health = recordsStore()
        health.pendingRecords = [Self.result]
        let hold = ClinicalHold()
        health.requestHold = { await hold.pause() }
        let (store, sync) = try parts(health)
        let tap = sync.importHealthRecords()
        await hold.waitForPause()
        let before = store.erasures
        _ = await store.erasePhone(historyJSON: nil) { _ in true }
        XCTAssertGreaterThan(store.erasures, before)
        let revision = store.revision
        XCTAssertEqual(tap.summary.state, .idle)
        hold.release()
        let result = await tap.task.value
        XCTAssertEqual(result, .idle)
        XCTAssertEqual(health.recordReads, 0)
        XCTAssertEqual(store.revision, revision)
    }

    func testFreshTapAfterEraseOwnsItsCompletion_US72_AC20() async throws {
        let health = recordsStore()
        let first = ClinicalHold(), second = ClinicalHold()
        health.labHold = { await first.pause() }
        health.pendingRecords = [Self.result]
        let (store, sync) = try parts(health)
        let old = sync.importHealthRecords()
        await first.waitForPause()
        _ = await store.erasePhone(historyJSON: nil) { _ in true }
        let revision = store.revision
        let fresh = sync.importHealthRecords()
        guard fresh.task != old.task else {
            first.release()
            return XCTFail("Joined a pre-erase read")
        }
        health.labHold = { await second.pause() }
        first.release()
        let dropped = await old.task.value
        await second.waitForPause()
        XCTAssertEqual(dropped, .idle)
        XCTAssertEqual(store.revision, revision)
        XCTAssertTrue(sync.importPage === fresh.summary)
        XCTAssertEqual(fresh.summary.state, .importing)
        health.pendingRecords = [Self.result]
        second.release()
        let result = await fresh.task.value
        XCTAssertEqual(result, firstRead)
        XCTAssertEqual(old.summary.state, .idle)
        XCTAssertEqual(health.requestCalls, 2)
        _ = await sync.erased(wasConnected: false)
        XCTAssertEqual(fresh.summary.state, .idle)
        XCTAssertTrue(fresh.summary.state.lines.isEmpty)
    }

    func testIdentityChangeClearsBothSummaries_US78_AC5() async throws {
        let (_, sync) = try parts(recordsStore())
        let runs = try XCTUnwrap(sync.tapRecords(labs: .idle, medicine: .idle))
        let labs = try XCTUnwrap(runs.labs), meds = try XCTUnwrap(runs.medicines)
        _ = await (labs.task.value, meds.task.value)
        let rows: [(S, MedicationImport)] = [(.nothingFound, .nothingFound), (.idle, .idle)]
        for (lab, medicine) in rows {
            if lab == .idle { _ = await sync.erased(wasConnected: false) }
            HealthRecordsPage.identityChanged(labs.summary, meds.summary)
            XCTAssertEqual(labs.summary.phase, lab)
            XCTAssertEqual(meds.summary.phase.state, medicine)
        }
    }

    func testDisconnectDropsAnUnfinishedTap_US72_AC20() async throws {
        let health = recordsStore()
        let hold = ClinicalHold()
        health.labHold = { await hold.pause() }
        let (_, sync) = try parts(health)
        let run = sync.importHealthRecords()
        await hold.waitForPause()
        _ = await sync.erased(wasConnected: false)
        XCTAssertNil(sync.labImport)
        XCTAssertEqual(run.summary.state, .idle)
        hold.release()
        let result = await run.task.value
        XCTAssertEqual(result, .idle)
    }

    func testEraseWhileConnectingLeavesHealthDisconnected_US72_AC20() async throws {
        let health = FakeHealthStore()
        let hold = ClinicalHold()
        health.authorizationHold = { await hold.pause() }
        let (_, sync) = try parts(health)
        let connect = Task { await sync.connect() }
        await hold.waitForPause()
        _ = await sync.erased(wasConnected: false)
        hold.release()
        await connect.value
        XCTAssertFalse(memory.connected)
        XCTAssertEqual(health.observeCalls, 0)
        XCTAssertEqual(health.reads, 0)
    }

    func testTapWaitsForTheForegroundRequest_US72_AC20() async throws {
        memory.connected = true
        let health = recordsStore()
        let hold = ClinicalHold()
        health.requestHold = { await hold.pause() }
        let (_, sync) = try parts(health)
        let foreground = Task { await sync.foreground() }
        await hold.waitForPause()
        health.requestHold = nil
        let tap = sync.importHealthRecords()
        for _ in 0..<10 { await Task.yield() }
        XCTAssertEqual(tap.summary.state, .asking)
        XCTAssertEqual(health.requestCalls, 1)
        XCTAssertEqual(health.recordReads, 0)
        hold.release()
        let result = await tap.task.value
        await foreground.value
        XCTAssertEqual(result, .nothingFound)
        XCTAssertEqual(health.requestCalls, 1)
        XCTAssertEqual(health.recordReads, 2)
    }

    func testOnlyTheTapReportsASharedRequestError_US72_AC20() async throws {
        memory.connected = true
        let health = recordsStore()
        health.labRequestError = CocoaError(.featureUnsupported)
        let hold = ClinicalHold()
        health.requestHold = { await hold.pause() }
        let (_, sync) = try parts(health)
        let foreground = Task { await sync.foreground() }
        await hold.waitForPause()
        health.requestHold = nil
        let tap = sync.importHealthRecords()
        for _ in 0..<10 { await Task.yield() }
        hold.release()
        let result = await tap.task.value
        await foreground.value
        XCTAssertEqual(result, .failed(HealthRecordsText.failed))
        XCTAssertEqual(health.requestCalls, 1)
        XCTAssertEqual(health.recordReads, 1)
    }

    func testConnectedRequestFailureStopsBeforeReading_US72_AC20() async throws {
        memory.connected = true
        let health = recordsStore()
        health.labRequestError = HealthStoreError.locked
        let (_, sync) = try parts(health)
        let result = await sync.importHealthRecords().task.value
        XCTAssertEqual(result, .failed("Something went wrong inside the app."))
        XCTAssertEqual(health.recordReads, 0)
    }

    func testConnectedTapLeavesPendingWritesAndVitalsAlone_US72_AC20() async throws {
        memory.connected = true
        let health = recordsStore()
        health.pendingRecords = [Self.result]
        let (store, sync) = try parts(health)
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 82, day: "2026-10-20")))
        sync.start()
        let result = await sync.importHealthRecords().task.value
        XCTAssertEqual(result, firstRead)
        await Task.yield()
        XCTAssertFalse(sync.run.passing)
        XCTAssertTrue(health.saved.isEmpty)
        XCTAssertTrue(health.sampleAnchors.isEmpty)
        XCTAssertEqual(health.recordReads, 1)
        XCTAssertEqual(health.observeCalls, 1)
        await sync.refresh()
        XCTAssertEqual(health.saved.count, 1)
    }

    /// Never asked (or the onboarding page skipped): Health's lab results sheet alone, then lab results
    /// alone. No full request, no vitals read, no observer, no anchor, and Apple Health stays not connected.
    func testNeverAskedAsksForLabResultsAloneAndStaysNotConnected_US72_AC20() async throws {
        let health = recordsStore()
        health.pendingRecords = [Self.result]
        let (_, sync) = try parts(health)
        let anchor = memory.labResultsAnchor
        XCTAssertNil(anchor)
        let run = sync.importHealthRecords()
        let ended = await run.task.value
        XCTAssertEqual(memory.labResultsAnchor, anchor)
        XCTAssertEqual(ended, firstRead)
        XCTAssertTrue(run.summary.state.complete)
        XCTAssertEqual(health.labRequests, 1, "Health's lab results sheet")
        XCTAssertEqual(health.requests, 0, "never the full request")
        XCTAssertEqual(health.reads, health.recordReads, "no vitals read")
        XCTAssertEqual(health.observeCalls, 0, "nothing observed")
        XCTAssertFalse(sync.everConnected)
        XCTAssertFalse(sync.connected)
        XCTAssertNil(memory.labResultsAnchor, "no anchor kept")
        XCTAssertNotNil(memory.labResultsAsked)

        // Again: read from the start, the result already in the record, so up to date, and still not connected.
        health.pendingRecords = [Self.result]
        let again = await sync.importHealthRecords().task.value
        XCTAssertEqual(again, .upToDate)
        XCTAssertEqual(health.recordAnchors.last, .some(nil), "read from the start")
        XCTAssertFalse(sync.everConnected)
    }

    func testConnectedTapPreservesTheNextBackgroundAnchor_US72_AC20() async throws {
        let health = recordsStore()
        let (_, sync) = try parts(health)
        await sync.connect()
        memory.labResultsAnchor = Data("stored".utf8)
        let anchor = try XCTUnwrap(memory.labResultsAnchor)
        health.pendingRecords = [Self.result]
        let ended = await sync.importHealthRecords().task.value
        XCTAssertEqual(memory.labResultsAnchor, anchor)
        XCTAssertEqual(health.recordAnchors.last, .some(nil))
        XCTAssertEqual(ended, firstRead)
        XCTAssertEqual(health.requests, 1, "no second full request")
        XCTAssertEqual(health.labRequests, 0, "HealthKit said no sheet was needed")
        XCTAssertTrue(sync.everConnected)

        health.pendingRecords = [Self.result]
        let again = await sync.importHealthRecords().task.value
        XCTAssertEqual(again, .upToDate)
        XCTAssertEqual(health.recordAnchors.last, .some(nil), "a tap reads past the saved anchor")
        XCTAssertEqual(memory.labResultsAnchor, anchor)
        await sync.refresh()
        XCTAssertEqual(health.recordAnchors.last, .some(anchor), "automatic reads still use the anchor")
    }

    /// Connected before Health Records was asked for: Health's lab results sheet first, then the read.
    func testConnectedBeforeHealthRecordsAsksForThemThenImports_US72_AC20() async throws {
        let health = FakeHealthStore()
        let (_, sync) = try parts(health)
        await sync.connect()
        health.supportsHealthRecords = true
        health.recordsNotYetAsked = true
        health.pendingRecords = [Self.result]
        let ended = await sync.importHealthRecords().task.value
        XCTAssertEqual(ended, firstRead)
        XCTAssertEqual(health.labRequests, 1)
        XCTAssertEqual(health.requests, 1)
    }

    /// "Don't Allow" in the full request: Connect connected anyway; HealthKit hides the
    /// refusal, so nothing comes, which the page says as none found.
    func testDeclinedFindsNone_US72_AC20() async throws {
        let health = recordsStore()
        health.writable = []
        let (_, sync) = try parts(health)
        await sync.connect()
        XCTAssertEqual(sync.status, .notAllowed)
        let before = health.recordReads
        let ended = await sync.importHealthRecords().task.value
        XCTAssertEqual(health.recordReads, before + 1)
        XCTAssertEqual(ended, .nothingFound)
        XCTAssertEqual(health.requests, 1)
    }

    func testAFailedLabResultsRequestSaysTheGenericWords_US72_AC20() async throws {
        let health = recordsStore()
        health.labRequestError = CocoaError(.featureUnsupported)
        let (_, sync) = try parts(health)
        let run = sync.importHealthRecords()
        let ended = await run.task.value
        XCTAssertEqual(ended, .failed("Something went wrong inside the app."))
        XCTAssertEqual(health.recordReads, 0, "the import never ran")
    }

    func testALockedPhoneSaysSo_US72_AC20() async throws {
        let health = recordsStore()
        health.locked = true
        let (_, notConnected) = try parts(health)
        let alone = await notConnected.importHealthRecords().task.value
        XCTAssertEqual(alone, .failed(HealthStoreError.locked.localizedDescription))

        health.locked = false
        await notConnected.connect()
        health.locked = true
        let connected = await notConnected.importHealthRecords().task.value
        XCTAssertEqual(connected, .failed(HealthStoreError.locked.localizedDescription))
    }

    // MARK: The demo's Health Records (DEBUG)

    func testTheDemoOffersHealthRecordsOnlyWhenAsked_US72_AC20() {
        XCTAssertFalse(DemoRecord.health(arguments: []).supportsHealthRecords, "screenshots and other demos unchanged")
        XCTAssertFalse(DemoRecord.health(arguments: []).isAvailable)
        for flag in ["--demo-health-records", "--demo-health-records-empty", "--demo-health-records-unreadable"] {
            let health = DemoRecord.health(arguments: [flag])
            XCTAssertTrue(health.isAvailable && health.supportsHealthRecords, flag)
        }
    }

    /// The UI test's "Imported 3 lab results.": the demo's three results all land through the engine,
    /// then up to date; the empty demo lands none.
    func testTheDemosThreeResultsLand_US72_AC20() async throws {
        let (_, sync) = try parts(DemoRecord.health(arguments: ["--demo-health-records"]))
        let first = await sync.importHealthRecords().task.value
        let names = ["LDL cholesterol", "HbA1c", "Creatinine"].map { $0 + " · " + DayText.short("2026-12-01") }
        XCTAssertEqual(first, .imported(3, names: names))
        let again = await sync.importHealthRecords().task.value
        XCTAssertEqual(again, .upToDate)
    }

    func testTheUnreadableDemoShowsNoneAdded_US72_AC20() async throws {
        let (_, sync) = try parts(DemoRecord.health(arguments: ["--demo-health-records-unreadable"]))
        let result = await sync.importHealthRecords().task.value
        XCTAssertEqual(result, .noneAdded)
    }

    func testTheEmptyDemoLandsNone_US72_AC20() async throws {
        let health = try XCTUnwrap(DemoRecord.health(arguments: ["--demo-health-records-empty"]) as? DemoHealthRecords)
        let (_, sync) = try parts(health)
        let before = health.recordReads
        let empty = await sync.importHealthRecords().task.value
        XCTAssertEqual(health.recordReads, before + 1)
        XCTAssertEqual(empty, .nothingFound)
    }
}
