import XCTest
@testable import HealthRoadmap

@MainActor
final class WelcomeConnectTests: XCTestCase {
    private typealias Phase = WelcomeConnect.Phase
    private let unreachable = SyncProblem(kind: .unreachable)

    func testEveryStatusHasAPhase_US54_AC2b() {
        let statuses: [CloudSync.Status] = [.onPhone, .connecting, .synced(.now), .saving, .problem(unreachable), .disconnecting]
        let connected: [Phase] = [.opening, .opening, .opening, .opening, .failed(unreachable), .disconnecting]
        for (status, expected) in zip(statuses, connected) {
            XCTAssertEqual(WelcomeConnect.phase(provider: .dropbox, status: status, recordOpen: false), expected, "\(status)")
            XCTAssertEqual(WelcomeConnect.phase(provider: .dropbox, status: status, recordOpen: true), .opened, "\(status)")
            XCTAssertEqual(WelcomeConnect.phase(provider: nil, status: status, recordOpen: false), .choosing, "\(status)")
            XCTAssertEqual(WelcomeConnect.phase(provider: nil, status: status, recordOpen: true), .opened, "\(status)")
        }
    }

    func testTheConnectButtonsHideWhileARecordOpens_US54_AC2b() {
        let rows: [(Phase, Bool)] = [(.choosing, true), (.opening, false), (.failed(unreachable), false), (.opened, false), (.disconnecting, false)]
        for (phase, shows) in rows {
            XCTAssertEqual(WelcomeConnect.showsConnect(phase), shows, "\(phase)")
        }
    }

    func testOnlyAFailedOpenOffersSignInAgainAndTheSwitchRows_US54_AC2d() {
        let rows: [(Phase, Bool)] = [(.choosing, false), (.opening, false), (.failed(unreachable), true), (.opened, false), (.disconnecting, false)]
        for (phase, shows) in rows {
            XCTAssertEqual(WelcomeConnect.showsRecovery(phase), shows, "\(phase)")
        }
        for kind in SyncProblem.Kind.allCases {
            XCTAssertTrue(WelcomeConnect.showsRecovery(.failed(SyncProblem(kind: kind))), "\(kind)")
        }
        XCTAssertEqual(SwitchCloudRow.targets(from: .googleDrive), [.dropbox])
        XCTAssertEqual(SwitchCloudRow.targets(from: .dropbox), [.googleDrive])
    }

    func testWhatEachTapDoes_US54_AC2b() {
        typealias D = WelcomeConnect.Decision
        let phases: [Phase] = [.choosing, .opening, .failed(unreachable), .opened]
        // Event, sheet shown, connect alert shown, decision per phase.
        let rows: [(WelcomeConnect.Event, Bool, Bool, [D])] = [
            (.getStarted, false, false, [.start, .showSheetAndOpen, .showSheetAndOpen, .goOn]),
            (.existing, false, false, [.showSheet, .showSheetAndOpen, .showSheetAndOpen, .goOn]),
            (.tryAgain, true, false, [.nothing, .open, .open, .nothing]),
            (.phaseChanged, true, false, [.nothing, .nothing, .nothing, .goOn]),
            (.phaseChanged, false, false, [.nothing, .nothing, .nothing, .nothing]),
            (.phaseChanged, true, true, [.nothing, .nothing, .nothing, .nothing]),
            (.alertDismissed, true, false, [.nothing, .nothing, .nothing, .goOn]),
            (.alertDismissed, false, false, [.nothing, .nothing, .nothing, .nothing]),
        ]
        for (event, sheetShown, alertShown, expected) in rows {
            for (phase, decision) in zip(phases, expected) {
                XCTAssertEqual(WelcomeConnect.decide(event, phase: phase, sheetShown: sheetShown, alertShown: alertShown), decision,
                               "\(event) \(phase) sheet \(sheetShown) alert \(alertShown)")
            }
        }
    }

    func testGetStartedDuringTheLaunchOpenStartsAnOpen_US54_AC2b() {
        let phase = WelcomeConnect.phase(provider: .dropbox, status: .connecting, recordOpen: false)
        XCTAssertEqual(phase, .opening)
        XCTAssertEqual(WelcomeConnect.decide(.getStarted, phase: phase, sheetShown: false, alertShown: false), .showSheetAndOpen)
    }

    // Going on must close the sheet so it happens only once.
    func testTheScreenGoesOnOnce_US54_AC2b() {
        XCTAssertEqual(WelcomeConnect.decide(.phaseChanged, phase: .opened, sheetShown: false, alertShown: false), .nothing)
        XCTAssertEqual(WelcomeConnect.decide(.getStarted, phase: .opened, sheetShown: false, alertShown: false), .goOn)
        XCTAssertEqual(WelcomeConnect.decide(.phaseChanged, phase: .opened, sheetShown: true, alertShown: false), .goOn)
        XCTAssertEqual(WelcomeConnect.decide(.phaseChanged, phase: .opened, sheetShown: false, alertShown: false), .nothing)
    }

    func testARefusalAlertHoldsTheSheetUntilDismissed_US25_AC11j() {
        XCTAssertEqual(WelcomeConnect.decide(.phaseChanged, phase: .opened, sheetShown: true, alertShown: true), .nothing)
        XCTAssertEqual(WelcomeConnect.decide(.alertDismissed, phase: .opened, sheetShown: true, alertShown: false), .goOn)
        XCTAssertEqual(WelcomeConnect.decide(.phaseChanged, phase: .opened, sheetShown: false, alertShown: false), .nothing)
        XCTAssertEqual(WelcomeConnect.decide(.alertDismissed, phase: .opened, sheetShown: false, alertShown: false), .nothing)
    }

    func testTheFailedRowSaysEachProblemInTheSyncScreensWords_US54_AC2c() {
        let sentence = "Signed in, but your record could not be opened yet. Check your connection, then try again."
        // Problem, use the Sync screen’s words, offer Try again.
        let rows: [(SyncProblem.Kind, Bool, Bool)] = [
            (.unreachable, false, true),
            (.busy, true, true),
            (.signIn, true, false),
            (.tooNew, true, false),
            (.differentRecord, true, false),
            (.storageFull, true, true),
        ]
        XCTAssertEqual(Set(rows.map(\.0)), Set(SyncProblem.Kind.allCases), "one row per kind")
        for provider in CloudProvider.allCases {
            for (kind, syncWords, tryAgain) in rows {
                let problem = SyncProblem(kind: kind)
                let failure = WelcomeConnect.failure(problem, provider: provider)
                let expected = syncWords ? SyncStatusText.detail(.problem(problem), provider: provider) : sentence
                XCTAssertEqual(failure.words, expected, "\(kind) \(provider)")
                XCTAssertEqual(failure.offersTryAgain, tryAgain, "\(kind)")
            }
        }
    }

    private var folder: URL!
    private var tokens: TokenStore!
    private var dropbox: CloudSyncTests.FakeDropbox!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Welcome Connect \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        tokens = TokenStore(service: "test.\(UUID().uuidString)")
        try tokens.save(OAuthTokens(accessToken: "token-1", refreshToken: "r", expiresAt: .distantFuture), for: .dropbox)
        dropbox = CloudSyncTests.FakeDropbox()
        let fake = dropbox!
        StubHTTP.handler = { fake.answer($0) }
        let engine = try HealthEngine()
        let now = Date(timeIntervalSince1970: 1_792_000_000)
        let json = try engine.blocking { try $0.newRecord(now: now, deviceId: "web", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        dropbox.put(try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any])
    }

    override func tearDown() async throws {
        tokens.delete(.dropbox)
        try? FileManager.default.removeItem(at: folder)
    }

    private func relaunched() throws -> CloudSync {
        try Data("dropbox".utf8).write(to: folder.appending(path: "sync-provider"))
        let engine = try HealthEngine(session: StubHTTP.session())
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
        return CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
    }

    private func phase(_ sync: CloudSync) -> Phase {
        WelcomeConnect.phase(provider: sync.provider, status: sync.status, recordOpen: sync.recordOpen)
    }

    func testARelaunchShowsOpeningThenOpened_US54_AC2b() async throws {
        let sync = try relaunched()
        XCTAssertEqual(phase(sync), .opening)
        await sync.start()
        XCTAssertEqual(phase(sync), .opened)
    }

    func testGetStartedDuringTheLaunchOpenWaitsForIt_US54_AC2b() async throws {
        dropbox.downloadDelay = 0.4
        let sync = try relaunched()
        let launch = Task { await sync.start() }
        try await Task.sleep(for: .milliseconds(100))
        await sync.foreground()
        XCTAssertEqual(phase(sync), .opening, "not failed while the launch open runs")
        await launch.value
        XCTAssertEqual(phase(sync), .opened)
    }

    func testTryAgainAfterAFailedOpenFollowsTheCloud_US54_AC2b() async throws {
        dropbox.online = false
        let sync = try relaunched()
        await sync.start()
        XCTAssertEqual(phase(sync), .failed(unreachable))
        dropbox.online = true
        await sync.foreground()
        XCTAssertEqual(phase(sync), .opened)
    }
}
