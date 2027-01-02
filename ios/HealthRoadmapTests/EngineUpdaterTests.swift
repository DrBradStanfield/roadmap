import XCTest
@testable import HealthRoadmap

@MainActor
final class EngineUpdaterTests: XCTestCase {
    private var fixture: EngineReleaseFixture!
    private var folder: EngineFolder!
    private var release: EngineFolder.Staged!
    private var now = Date()
    private let log = RequestLog()
    private var seen: [StubHTTP.Request] {
        get { log.requests }
        set { log.requests = newValue }
    }
    private let base = URL(string: "https://raw.githubusercontent.com/DrBradStanfield/roadmap/main/ios/engine-release/")!

    override func setUpWithError() throws {
        fixture = try EngineReleaseFixture()
        folder = try EngineReleaseFixture.folder()
        release = fixture.staged(daysAfterBundled: 2)
        now = ManifestCheck.versionDate(release.version)!.addingTimeInterval(3600)
        seen = []
        serve(release)
    }

    private func serve(_ release: EngineFolder.Staged, bundle: Data? = nil, delay: TimeInterval = 0) {
        let dir = "/DrBradStanfield/roadmap/main/ios/engine-release/bridge-\(EngineRelease.bridge)/"
        let log = log
        StubHTTP.handler = { request in
            log.requests.append(request)
            switch request.url.path() {
            case dir + "manifest.json": return .init(body: release.manifest)
            case dir + "manifest.sig": return .init(body: release.signature)
            case dir + "\(ManifestCheck.sha256(release.bundle)).js": return .init(body: bundle ?? release.bundle, delay: delay)
            default: return .init(status: 404)
            }
        }
    }

    private func updater(at time: Date? = nil) -> EngineUpdater {
        EngineUpdater(folder: folder, bundled: fixture.bundled.facts, session: StubHTTP.session(configuration: EngineHTTP.configuration()), base: base,
                      keys: fixture.keys, appBuild: 5, now: { [now] in time ?? now })
    }

    func testAVerifiedReleaseIsStagedForTheNextLaunch() async throws {
        let outcome = await updater().checkIfDue()
        XCTAssertEqual(outcome, .staged(release.version))
        XCTAssertEqual(folder.stagedVersions(), [release.version])
        let staged = try folder.read(release.version)
        XCTAssertEqual(staged.bundle, release.bundle)
        XCTAssertEqual(staged.manifest, release.manifest)
        XCTAssertEqual(try folder.readState(bundled: 0).highWater, release.version)
    }

    func testTheRequestsCarryNothingOfTheUser() async throws {
        await updater().checkIfDue()
        XCTAssertEqual(seen.map(\.method), ["GET", "GET", "GET"])
        for request in seen {
            XCTAssertEqual(request.url.host(), "raw.githubusercontent.com")
            XCTAssertNil(request.url.query())
            XCTAssertTrue(request.body.isEmpty)
            XCTAssertNil(request.headers["cookie"])
            XCTAssertNil(request.headers["authorization"])
            // Only what the system adds: no header of ours but the plain User-Agent.
            let ours = Set(request.headers.keys).subtracting(["user-agent", "accept", "accept-encoding", "accept-language", "connection", "host"])
            XCTAssertEqual(ours, [], "unexpected headers")
        }
        XCTAssertEqual(seen.last?.headers["user-agent"], "HealthRoadmap")
    }

    func testACheckIsDueFiveMinutesAfterTheLastUnlessAsked_US25_AC93() async throws {
        await updater().checkIfDue()
        seen = []
        let soon = await updater(at: now.addingTimeInterval(299)).checkIfDue()
        XCTAssertEqual(soon, .notDue)
        XCTAssertTrue(seen.isEmpty)
        let setBack = await updater(at: now.addingTimeInterval(-1)).checkIfDue()
        XCTAssertEqual(setBack, .upToDate, "a clock set back never stops the checks")
        seen = []
        let asked = await updater().checkIfDue(asked: true)
        XCTAssertEqual(asked, .upToDate)
        XCTAssertEqual(seen.count, 2)
        seen = []
        let later = await updater(at: now.addingTimeInterval(300)).checkIfDue()
        XCTAssertEqual(later, .upToDate, "the same release is not fetched again")
        XCTAssertEqual(seen.count, 2, "manifest and signature only")
    }

    func testTheEngineSetsTheTimeBetweenChecksWithinBounds_US25_AC93() async throws {
        XCTAssertEqual([nil, 7, 4.9, 0, -1, 361, .infinity, .nan].map { EngineRelease.checkInterval(minutes: $0) / 60 }, [5, 7, 5, 5, 5, 360, 360, 5])

        func minutes(_ value: String) async throws -> Double? {
            let source = fixture.bundled.source + "\nHealthEngine = Object.assign({}, HealthEngine, { updateCheckMinutes: \(value) });\n"
            return await try HealthEngine(source: source, sourceURL: nil, session: StubHTTP.session(), quarantined: true).updateCheckMinutes()
        }
        let given = try await [minutes("7"), minutes("undefined"), minutes("'7'")]
        XCTAssertEqual(given, [7, nil, nil])

        await updater().checkIfDue()
        let early = await updater(at: now.addingTimeInterval(419)).checkIfDue(every: 420)
        let due = await updater(at: now.addingTimeInterval(420)).checkIfDue(every: 420)
        XCTAssertEqual([early, due], [.notDue, .upToDate])
    }

    func testTheTimeUntilACheckIsDue_US25_AC93() throws {
        XCTAssertEqual(updater().untilDue(every: 300), .seconds(300), "no check on record")
        var state = EngineFolder.State()
        state.lastCheck = now
        try folder.write(state)
        let waits = [-3600, 0, 200, 299, 9000].map { updater(at: now.addingTimeInterval($0)).untilDue(every: 300) }
        XCTAssertEqual(waits, [.seconds(300), .seconds(300), .seconds(100), .seconds(60), .seconds(60)])
    }

    func testAnUnchangedManifestIsNotSentAgain_US25_AC93() async throws {
        let (release, log) = (release!, log)
        StubHTTP.handler = { request in
            log.requests.append(request)
            let tag = "\"\(ManifestCheck.sha256(release.manifest))\""
            switch request.url.pathExtension {
            case "json" where request.headers["if-none-match"] == tag: return .init(status: 304)
            case "json": return .init(headers: ["ETag": tag], body: release.manifest)
            case "sig": return .init(body: release.signature)
            default: return .init(body: release.bundle)
            }
        }
        let updater = updater()
        let first = await updater.checkIfDue()
        seen = []
        let again = await updater.checkIfDue(asked: true)
        XCTAssertEqual([first, again], [.staged(release.version), .upToDate])
        XCTAssertEqual(seen.count, 1, "one request, no body")

        let newer = fixture.staged(daysAfterBundled: 2, broken: true)
        serve(newer)
        let read = await updater.checkIfDue(asked: true)
        XCTAssertEqual(read, .upToDate)
        XCTAssertEqual(seen.count, 3, "a manifest that changed is read and checked")
    }

    func testAManifestThatWasRefusedIsReadAgain_US25_AC93() async throws {
        let (release, log) = (release!, log)
        StubHTTP.handler = { request in
            log.requests.append(request)
            return request.url.pathExtension == "json" ? .init(headers: ["ETag": "\"one\""], body: release.manifest) : .init(body: Data("old".utf8))
        }
        let updater = updater()
        await updater.checkIfDue()
        serve(release)
        let again = await updater.checkIfDue(asked: true)
        XCTAssertEqual(again, .staged(release.version))
        XCTAssertTrue(seen.allSatisfy { $0.headers["if-none-match"] == nil })
    }

    func testABadSignatureFetchesNoBundle() async throws {
        serve(EngineFolder.Staged(version: release.version, bundle: release.bundle, manifest: release.manifest,
                                  signature: fixture.signatureFile(release.manifest, with: .init())))
        let outcome = await updater().checkIfDue()
        XCTAssertEqual(outcome, .refused("badSignature"))
        XCTAssertEqual(seen.count, 2)
        XCTAssertEqual(folder.stagedVersions(), [])
    }

    func testRollbackIsRefused() async throws {
        var state = EngineFolder.State()
        state.highWater = release.version
        try folder.write(state)
        let outcome = await updater().checkIfDue()
        XCTAssertEqual(outcome, .upToDate)
        XCTAssertEqual(folder.stagedVersions(), [])
    }

    func testABundleWhoseHashDiffersIsNotStaged() async throws {
        var other = release.bundle
        other[other.count - 2] ^= 1
        serve(release, bundle: other)
        let outcome = await updater().checkIfDue()
        XCTAssertEqual(outcome, .refused("hashMismatch"))
        XCTAssertEqual(folder.stagedVersions(), [])
        XCTAssertEqual(try folder.readState(bundled: 0).highWater, 0)
    }

    func testAnOversizeBundleIsNotRead() async throws {
        serve(release, bundle: release.bundle + Data(repeating: 32, count: 10))
        let outcome = await updater().checkIfDue()
        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(folder.stagedVersions(), [])
    }

    func testANetworkFailureKeepsWhatIsThere() async throws {
        StubHTTP.handler = { _ in .init(offline: true) }
        let outcome = await updater().checkIfDue()
        XCTAssertEqual(outcome, .failed)
        XCTAssertEqual(folder.stagedVersions(), [])
        serve(release)
        let soon = await updater(at: now.addingTimeInterval(299)).checkIfDue()
        XCTAssertEqual(soon, .notDue, "a check with no answer counts (US-25 AC93)")
        XCTAssertTrue(seen.isEmpty)
        let again = await updater(at: now.addingTimeInterval(300)).checkIfDue()
        XCTAssertEqual(again, .staged(release.version))
    }

    func testACheckCutShortDoesNotCount_US25_AC93() async throws {
        let (gate, log) = (StubHTTP.Gate(), log)
        StubHTTP.handler = { log.requests.append($0); return .init(gate: gate) }
        let check = Task { await updater().checkIfDue() }
        for _ in 0..<5000 where seen.isEmpty { try await Task.sleep(for: .milliseconds(1)) }
        check.cancel()
        let cut = await check.value
        XCTAssertEqual(cut, .failed)
        XCTAssertNil(try folder.readState(bundled: 0).lastCheck)
        gate.open()
    }

    func testATrialConfirmedDuringADownloadIsKept() async throws {
        let onTrial = fixture.version(daysAfterBundled: 1).version
        var state = EngineFolder.State()
        state.trying = onTrial
        try folder.write(state)
        serve(release, delay: 1)
        let check = Task { await updater().checkIfDue() }
        try await Task.sleep(for: .milliseconds(400))
        EngineTrial(version: onTrial, folder: folder, bundled: fixture.bundled.facts.version).confirm()
        let outcome = await check.value
        XCTAssertEqual(outcome, .staged(release.version))
        let after = try folder.readState(bundled: 0)
        XCTAssertNil(after.trying)
        XCTAssertEqual(after.proven, [onTrial])
        XCTAssertEqual(after.highWater, release.version)
    }

    func testATrialConfirmedDuringTheFirstPassIsKept() async throws {
        let onTrial = fixture.version(daysAfterBundled: 1).version
        var state = EngineFolder.State()
        state.trying = onTrial
        try folder.write(state)
        let trial = EngineTrial(version: onTrial, folder: folder, bundled: fixture.bundled.facts.version)
        let time = now
        // The first pass must not overwrite a trial confirmation when saving lastCheck.
        // On the main actor the confirmation runs after the pass.
        let paused = EngineUpdater(
            folder: folder, bundled: fixture.bundled.facts, session: StubHTTP.session(configuration: EngineHTTP.configuration()),
            base: base, keys: fixture.keys, appBuild: 5,
            now: {
                Task { @MainActor in trial.confirm() }
                Thread.sleep(forTimeInterval: 0.3)
                return time
            })
        let outcome = await paused.checkIfDue()
        XCTAssertEqual(outcome, .staged(release.version))
        XCTAssertTrue(trial.confirmed)
        let after = try folder.readState(bundled: 0)
        XCTAssertNil(after.trying)
        XCTAssertEqual(after.proven, [onTrial], "the first pass overwrote the confirmed trial")
    }

    // Retry so the next launch does not mark a good release bad.
    func testAConfirmWhoseWriteFailsIsTriedAgainAtTheNextDraw() throws {
        let onTrial = fixture.version(daysAfterBundled: 1).version
        var state = EngineFolder.State()
        state.trying = onTrial
        try folder.write(state)
        let trial = EngineTrial(version: onTrial, folder: folder, bundled: fixture.bundled.facts.version)
        let path = folder.url.path(percentEncoded: false)
        addTeardownBlock { try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: path) }

        try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: path)
        trial.confirm()
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: path)
        XCTAssertEqual(try folder.readState(bundled: 0).trying, onTrial, "the write did not fail, so this test proves nothing")
        XCTAssertFalse(trial.confirmed)

        trial.confirm()
        XCTAssertTrue(trial.confirmed)
        let after = try folder.readState(bundled: 0)
        XCTAssertNil(after.trying, "a launch now would mark a release that drew the record bad")
        XCTAssertEqual(after.proven, [onTrial])
    }

    func testTheFloorOnlyRises() async throws {
        let bundle = release.bundle
        let manifest = fixture.manifest(version: release.version, issued: ManifestCheck.versionDate(release.version)!, bundle: bundle) {
            $0["minVersion"] = self.release.version
        }
        serve(EngineFolder.Staged(version: release.version, bundle: bundle, manifest: manifest, signature: fixture.signatureFile(manifest)))
        _ = await updater().checkIfDue()
        XCTAssertEqual(try folder.readState(bundled: 0).floor, release.version)
    }
}
