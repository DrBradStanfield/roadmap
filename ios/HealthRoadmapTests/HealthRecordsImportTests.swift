import XCTest
@testable import HealthRoadmap

/// US-72 AC20: Health Records named in the app. The Apple Health page's one state and its words,
/// the entry points only where Health Records works, the import through the one existing path,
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

    private func parts(_ health: HealthStoreClient) throws -> (RecordStore, AppleHealthSync) {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        return (store, AppleHealthSync(store: store, engine: engine, client: health, memory: HealthSyncMemory(defaults: defaults)))
    }

    // MARK: The one state

    /// Every state against every event: the whole table.
    func testTheTransitionTable_US72_AC20() {
        let states: [(String, S)] = [("idle", .idle), ("asking", .asking), ("importing", .importing), ("imported", .imported(3)),
                                     ("nothingFound", .nothingFound), ("failed", .failed("Failed"))]
        let events: [(String, S.Event)] = [("tapped", .tapped), ("answered", .answered), ("landed0", .ended(.landed(0))),
                                           ("landed3", .ended(.landed(3))), ("failed", .ended(.failed("New")))]
        // Anything not listed leaves the state as it was.
        let moves: [String: S] = [
            "idle x tapped": .asking, "nothingFound x tapped": .asking, "failed x tapped": .asking,
            "asking x answered": .importing, "asking x failed": .failed("New"),
            "importing x landed0": .nothingFound, "importing x landed3": .imported(3), "importing x failed": .failed("New"),
        ]
        for (stateName, state) in states {
            for (eventName, event) in events {
                let key = "\(stateName) x \(eventName)"
                XCTAssertEqual(S.transition(state, event), moves[key] ?? state, key)
            }
        }
    }

    // MARK: The page's words, state by state

    func testEachStateSaysItsWords_US72_AC20() {
        XCTAssertNil(S.idle.outcome)
        XCTAssertNil(S.asking.outcome)
        XCTAssertEqual(S.importing.outcome?.headline, "Reading Health Records…")
        XCTAssertEqual(S.imported(3).outcome?.headline, "Imported 3 lab results.")
        XCTAssertEqual(S.imported(1).outcome?.headline, "Imported 1 lab result.")
        XCTAssertNil(S.imported(3).outcome?.detail)
        XCTAssertEqual(S.nothingFound.outcome?.headline, "No lab results found in Health Records.")
        XCTAssertEqual(S.nothingFound.outcome?.detail,
                       "To add your provider: open the Health app, tap Browse, then Health Records, then Add Account. To let this app read them: Health app › Sharing › Apps › Dr Brad.")
        XCTAssertEqual(S.failed(HealthRecordsText.failed).outcome?.headline, "Something went wrong inside the app.")

        for state in [S.idle, .nothingFound, .failed("Failed")] { XCTAssertTrue(state.button == ("Import lab results", true), "\(state)") }
        for state in [S.asking, .importing] { XCTAssertTrue(state.button == ("Import lab results", false), "\(state)") }
        XCTAssertTrue(S.imported(3).button == ("Done", true))
    }

    /// The Sharing path names the app as the Health app lists it.
    func testTheSharingPathNamesTheAppsDisplayName_US72_AC20() throws {
        let name = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)
        XCTAssertEqual(HealthRecordsText.appName, name)
        XCTAssertTrue(HealthRecordsText.howToAdd.hasSuffix("Apps › \(name)."))
    }

    func testThePageAndSourceWords_US72_AC20() {
        XCTAssertEqual(HealthRecordsText.source, "Apple Health")
        XCTAssertEqual(HealthRecordsText.sourceDetail, "Lab results from Health Records")
        XCTAssertEqual(HealthRecordsText.sourceFooter, "Lab results your healthcare provider sent to the Health app. The app reads those and nothing else from your health records.")
        XCTAssertEqual(HealthRecordsText.about, "Your healthcare provider can send lab results to the Health app on this iPhone. This app reads those lab results, and nothing else from your health records, and adds the ones it recognises to your blood tests.")
        XCTAssertEqual(HealthRecordsText.footnote, "Health Records is offered by Apple in the US, Canada and the UK. Results stay in your record, on this iPhone or in your own cloud.")
        XCTAssertEqual(HealthRecordsText.settingsRow, "Health Records")
        XCTAssertEqual(HealthRecordsText.settingsStatus, "Lab results")
    }

    // MARK: Only where Health Records works

    /// The source row, the Settings row and onboarding's line all read `offersHealthRecords`:
    /// on where Apple offers Health Records, connected or not; off elsewhere and without Health.
    func testTheEntryPointsShowOnlyWhereHealthRecordsWorks_US72_AC20() async throws {
        let supported = FakeHealthStore()
        supported.supportsHealthRecords = true
        XCTAssertTrue(try parts(supported).1.offersHealthRecords, "before any connect")

        let elsewhere = FakeHealthStore()
        XCTAssertFalse(try parts(elsewhere).1.offersHealthRecords)

        let noHealth = FakeHealthStore()
        noHealth.supportsHealthRecords = true
        noHealth.isAvailable = false
        XCTAssertFalse(try parts(noHealth).1.offersHealthRecords)
        XCTAssertFalse(try parts(NoHealth()).1.offersHealthRecords, "the release demo and a phone without Health")
    }

    func testOnboardingNamesLabResultsOnlyWhereHealthRecordsWorks_US72_AC20() {
        let without = OnboardingView.healthDetail(labResults: false)
        XCTAssertEqual(without, "So you type less. Your sex, birth date, height, weight, waist and blood pressure go only into your record, on this iPhone or in your own cloud. Values you add here are saved back to Apple Health.")
        XCTAssertEqual(OnboardingView.healthDetail(labResults: true),
                       without + " Lab results your healthcare provider sent to Health Records come in too, so your blood tests fill in by themselves.")

        XCTAssertEqual(HealthFillScene.items(labResults: false).map { $0.name }, ["Sex", "Birth date", "Height", "Weight", "Waist", "Blood pressure"])
        XCTAssertEqual(HealthFillScene.items(labResults: true).map { $0.name }.last, "Lab results")
        XCTAssertEqual(HealthFillScene.spoken(labResults: false), "Apple Health fills in six things: sex, birth date, height, weight, waist, blood pressure.")
        XCTAssertEqual(HealthFillScene.spoken(labResults: true), "Apple Health fills in seven things: sex, birth date, height, weight, waist, blood pressure, lab results.")
    }

    // MARK: The import, by starting state

    private var memory: HealthSyncMemory { HealthSyncMemory(defaults: defaults) }
    private static var result: HealthRecord { DemoHealthRecords.labResults[1] }

    /// Never asked (or the onboarding page skipped): Health's lab results sheet alone, then lab results
    /// alone. No full request, no vitals read, no observer, no anchor, and Apple Health stays not connected.
    func testNeverAskedAsksForLabResultsAloneAndStaysNotConnected_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.pendingRecords = [Self.result]
        let (_, sync) = try parts(health)
        var answered = 0
        let ended = await sync.importHealthRecords { answered += 1 }
        XCTAssertEqual(ended, .landed(1))
        XCTAssertEqual(answered, 1)
        XCTAssertEqual(health.labRequests, 1, "Health's lab results sheet")
        XCTAssertEqual(health.requests, 0, "never the full request")
        XCTAssertEqual(health.reads, health.recordReads, "no vitals read")
        XCTAssertEqual(health.observeCalls, 0, "nothing observed")
        XCTAssertFalse(sync.everConnected)
        XCTAssertFalse(sync.connected)
        XCTAssertNil(memory.labResultsAnchor, "no anchor kept")
        XCTAssertNotNil(memory.labResultsAsked)

        // Again: read from the start, the result already in the record, so none again, and still not connected.
        health.pendingRecords = [Self.result]
        let again = await sync.importHealthRecords {}
        XCTAssertEqual(again, .landed(0))
        XCTAssertEqual(health.recordAnchors.last, .some(nil), "read from the start")
        XCTAssertFalse(sync.everConnected)
    }

    /// Connected, lab results already asked about: no sheet, a refresh, the rows it landed.
    func testConnectedRefreshesAndCountsTheRowsLanded_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        let (_, sync) = try parts(health)
        await sync.connect()
        health.pendingRecords = [Self.result]
        let ended = await sync.importHealthRecords {}
        XCTAssertEqual(ended, .landed(1))
        XCTAssertEqual(health.requests, 1, "no second full request")
        XCTAssertEqual(health.labRequests, 0, "HealthKit said no sheet was needed")
        XCTAssertTrue(sync.everConnected)

        let none = await sync.importHealthRecords {}
        XCTAssertEqual(none, .landed(0))
        XCTAssertEqual(S.transition(.importing, .ended(none)), .nothingFound)
    }

    /// Connected before Health Records was asked for: Health's lab results sheet first, then the refresh.
    func testConnectedBeforeHealthRecordsAsksForThemThenImports_US72_AC20() async throws {
        let health = FakeHealthStore()
        let (_, sync) = try parts(health)
        await sync.connect()
        health.supportsHealthRecords = true
        health.recordsNotYetAsked = true
        health.pendingRecords = [Self.result]
        let ended = await sync.importHealthRecords {}
        XCTAssertEqual(ended, .landed(1))
        XCTAssertEqual(health.labRequests, 1)
        XCTAssertEqual(health.requests, 1)
    }

    /// "Don't Allow" in the full request: Connect connected anyway, so a refresh; HealthKit hides the
    /// refusal, so nothing comes, which the page says as none found.
    func testDeclinedFindsNone_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.writable = []
        let (_, sync) = try parts(health)
        await sync.connect()
        XCTAssertEqual(sync.status, .notAllowed)
        let ended = await sync.importHealthRecords {}
        XCTAssertEqual(ended, .landed(0))
        XCTAssertEqual(health.requests, 1)
        XCTAssertEqual(S.transition(.importing, .ended(ended)), .nothingFound)
    }

    func testAFailedLabResultsRequestSaysTheGenericWords_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.labRequestError = CocoaError(.featureUnsupported)
        let (_, sync) = try parts(health)
        var answered = 0
        let ended = await sync.importHealthRecords { answered += 1 }
        XCTAssertEqual(ended, .failed("Something went wrong inside the app."))
        XCTAssertEqual(answered, 0, "the import never ran")
        XCTAssertEqual(S.transition(.asking, .ended(ended)), .failed("Something went wrong inside the app."))
    }

    func testALockedPhoneSaysSo_US72_AC20() async throws {
        let health = FakeHealthStore()
        health.supportsHealthRecords = true
        health.locked = true
        let (_, notConnected) = try parts(health)
        let alone = await notConnected.importHealthRecords {}
        XCTAssertEqual(alone, .failed(HealthStoreError.locked.localizedDescription))

        health.locked = false
        await notConnected.connect()
        health.locked = true
        let connected = await notConnected.importHealthRecords {}
        XCTAssertEqual(connected, .failed(HealthStoreError.locked.localizedDescription))
    }

    // MARK: The demo's Health Records (DEBUG)

    func testTheDemoOffersHealthRecordsOnlyWhenAsked_US72_AC20() {
        XCTAssertFalse(DemoRecord.health(arguments: []).supportsHealthRecords, "screenshots and other demos unchanged")
        XCTAssertFalse(DemoRecord.health(arguments: []).isAvailable)
        for flag in ["--demo-health-records", "--demo-health-records-empty"] {
            let health = DemoRecord.health(arguments: [flag])
            XCTAssertTrue(health.isAvailable && health.supportsHealthRecords, flag)
        }
    }

    /// The UI test's "Imported 3 lab results.": the demo's three results all land through the engine,
    /// then none again; the empty demo lands none.
    func testTheDemosThreeResultsLand_US72_AC20() async throws {
        let (_, sync) = try parts(DemoRecord.health(arguments: ["--demo-health-records"]))
        let run4 = await sync.importHealthRecords {}
        XCTAssertEqual(run4, .landed(3))
        let run5 = await sync.importHealthRecords {}
        XCTAssertEqual(run5, .landed(0))
    }

    func testTheEmptyDemoLandsNone_US72_AC20() async throws {
        let (_, sync) = try parts(DemoRecord.health(arguments: ["--demo-health-records-empty"]))
        let run6 = await sync.importHealthRecords {}
        XCTAssertEqual(run6, .landed(0))
    }
}
