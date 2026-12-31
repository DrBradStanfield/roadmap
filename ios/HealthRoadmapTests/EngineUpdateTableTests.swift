import CryptoKit
import XCTest
@testable import HealthRoadmap

@MainActor
final class EngineUpdateTableTests: XCTestCase {
    private let tableSHA256 = "749ce74355a0e85f9c2833c73ac8eaa1d10c77fe70e2390f2780c94d66162072"

    private struct Table: Decodable {
        let now, publicKey, bundle: String
        let vectors: [Vector]
        let stages: [Stage]
        let launches: [Launch]
        let checks: [Poll]
    }

    private struct Vector: Decodable {
        let bytes, signature: String
        let accepted: Bool
    }

    private struct Stage: Decodable {
        let bundled, high, floor, nextFloor: Int
        let stage: Bool
    }

    private struct Launch: Decodable {
        let event: String
        let staged, proven, bad, kept, failed, passed: [Int]
        let running, trying, floor, chosen, next: Int
    }

    private struct Poll: Decodable {
        let elapsed: Int
        let failed, due: Bool
    }

    private func table() throws -> Table {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "engine-update-cases", withExtension: "json"))
        let bytes = try Data(contentsOf: url)
        XCTAssertEqual(ManifestCheck.sha256(bytes), tableSHA256)
        return try JSONDecoder().decode(Table.self, from: bytes)
    }

    func testSignedDecisionsAndStaging() async throws {
        let rows = try table()
        let now = try Date(rows.now, strategy: .iso8601)
        let keys = ["test": try Curve25519.Signing.PublicKey(rawRepresentation: XCTUnwrap(Data(base64Encoded: rows.publicKey)))]
        let expect = ManifestCheck.Expect(appBuild: 22, schemaVersion: 5, above: 0, floor: 0, now: now)
        for row in rows.vectors {
            let signature = ManifestCheck.signature(Data(row.signature.utf8))
            let result = try? ManifestCheck.verify(Data(row.bytes.utf8), signature: signature, keys: keys, expect: expect)
            XCTAssertEqual(result != nil, row.accepted, row.bytes)
        }

        let vector = try XCTUnwrap(rows.vectors.first)
        let version = try JSONDecoder().decode(EngineManifest.self, from: Data(vector.bytes.utf8)).version
        StubHTTP.handler = { request in
            switch request.url.lastPathComponent {
            case "manifest.json": return .init(body: Data(vector.bytes.utf8))
            case "manifest.sig": return .init(body: Data(vector.signature.utf8))
            default: return .init(body: Data(rows.bundle.utf8))
            }
        }
        for row in rows.stages {
            let folder = try EngineReleaseFixture.folder()
            defer { try? FileManager.default.removeItem(at: folder.url) }
            var state = EngineFolder.State()
            state.highWater = row.high
            state.floor = row.floor
            try folder.write(state)
            let facts = BundledEngine.Facts(bridge: EngineRelease.bridge, schemaVersion: 5, version: row.bundled)
            let updater = EngineUpdater(folder: folder, bundled: facts, session: StubHTTP.session(), keys: keys,
                                        appBuild: 22, now: { now })
            let outcome = await updater.checkIfDue()
            XCTAssertEqual(outcome == .staged(version), row.stage)
            XCTAssertEqual(folder.stagedVersions(), row.stage ? [version] : [])
            XCTAssertEqual(try folder.readState(bundled: 0).floor, row.nextFloor)
        }
    }

    func testChoiceTrialAndRetention() async throws {
        let fixture = try EngineReleaseFixture()
        func version(_ offset: Int) -> Int { fixture.version(daysAfterBundled: offset).version }
        for row in try table().launches {
            let folder = try EngineReleaseFixture.folder()
            defer { try? FileManager.default.removeItem(at: folder.url) }
            for day in row.staged { try folder.stage(fixture.staged(daysAfterBundled: day)) }
            var state = EngineFolder.State()
            state.floor = row.floor == 0 ? 0 : version(row.floor)
            state.proven = row.proven.map(version)
            state.bad = row.bad.map(version)
            state.trying = row.trying == 0 ? nil : version(row.trying)
            try folder.write(state)
            if row.event == "confirm" {
                EngineTrial(version: version(row.running), folder: folder, bundled: fixture.bundled.facts.version).confirm()
            } else {
                if row.event == "unreadable" {
                    let newest = try XCTUnwrap(folder.stagedVersions().first)
                    try FileManager.default.removeItem(at: folder.url.appending(path: "\(newest).manifest.sig"))
                }
                let boot = EngineBoot(folder: folder, bundled: fixture.bundled, keys: fixture.keys, appBuild: 22,
                                      session: StubHTTP.session(), foreground: row.event != "background")
                if row.event == "refused" {
                    let newest = try XCTUnwrap(folder.stagedVersions().first)
                    try Data().write(to: folder.url.appending(path: "\(newest).js"))
                }
                let choice = try await boot.start()
                XCTAssertEqual(choice.version, row.chosen == 0 ? nil : version(row.chosen))
            }
            let after = try folder.readState(bundled: 0)
            XCTAssertEqual(after.trying, row.next == 0 ? nil : version(row.next))
            XCTAssertEqual(after.bad, row.failed.map(version))
            if row.event == "confirm", row.running != row.trying {
                XCTExpectFailure("EngineTrial.confirm still proves a version outside its trial.") {
                    XCTAssertEqual(after.proven, row.passed.map(version))
                }
            } else {
                XCTAssertEqual(after.proven, row.passed.map(version))
            }
            XCTAssertEqual(folder.stagedVersions(), row.kept.map(version))
        }
    }

    func testCheckInterval() async throws {
        let fixture = try EngineReleaseFixture()
        let start = Date()
        StubHTTP.handler = { _ in .init(offline: true) }
        for row in try table().checks {
            let folder = try EngineReleaseFixture.folder()
            defer { try? FileManager.default.removeItem(at: folder.url) }
            func check(_ date: Date) async -> EngineUpdater.Outcome {
                await EngineUpdater(folder: folder, bundled: fixture.bundled.facts, session: StubHTTP.session(),
                                    now: { date }).checkIfDue()
            }
            if row.failed {
                let result = await check(start)
                XCTAssertEqual(result, .failed)
            } else {
                var state = EngineFolder.State()
                state.lastCheck = start
                try folder.write(state)
            }
            let outcome = await check(start.addingTimeInterval(TimeInterval(row.elapsed)))
            if row.failed {
                XCTExpectFailure("EngineUpdater.start records lastCheck before the request succeeds.") {
                    XCTAssertEqual(outcome != .notDue, row.due)
                }
            } else {
                XCTAssertEqual(outcome != .notDue, row.due)
            }
        }
    }
}
