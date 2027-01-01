import CryptoKit
import JavaScriptCore
import XCTest
@testable import HealthRoadmap

final class EngineBridgeContractTests: XCTestCase {
    private let ios = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()

    private struct Contract: Decodable {
        let natives: [String: String]
        let events: [String]
        let doors: [String: Door]
        struct Door: Decodable { let args: [String] }
    }

    /// These additions never enter the bridge hash.
    private struct Additions: Decodable {
        let doors: [String: Door]
        let optionalDoors: [String: OptionalDoor]
        struct Door: Decodable { let optionalArgs: [String]? }
        struct OptionalDoor: Decodable { let args: [String]; let optionalArgs: [String]? }
    }

    private func contractBytes() throws -> Data {
        try Data(contentsOf: ios.appending(path: "engine/bridge-contract.json"))
    }

    private func additions() throws -> Additions {
        try JSONDecoder().decode(Additions.self, from: Data(contentsOf: ios.appending(path: "engine/bridge-optional.json")))
    }

    func testTheBridgeIdIsTheContractsHash() throws {
        let hash = SHA256.hash(data: try contractBytes()).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(EngineRelease.bridge, String(hash.prefix(16)), "bridge-contract.json changed: a new bridge id")
        XCTAssertEqual(try BundledEngine().facts.bridge, EngineRelease.bridge, "the bundled engine was built for another bridge")
    }

    func testTheNativesSwiftInstallsAreTheContracts() throws {
        let contract = try JSONDecoder().decode(Contract.self, from: contractBytes())
        let context = try XCTUnwrap(JSContext())
        EngineNatives(session: StubHTTP.session(), queue: DispatchSerialQueue(label: "test"), gate: PartsGate()).install(in: context)
        let installed = context.evaluateScript("Object.keys(__native).sort().join(',')")?.toString()
        XCTAssertEqual(installed, contract.natives.keys.sorted().joined(separator: ","))
    }

    func testTheDoorsTheSelfTestChecksAreTheContracts() throws {
        let contract = try JSONDecoder().decode(Contract.self, from: contractBytes())
        XCTAssertEqual(EngineRelease.doors.sorted(), contract.doors.keys.sorted())
        let extra = try additions()
        let engine = try HealthEngine()
        for (name, door) in contract.doors {
            let arity = door.args.count + (extra.doors[name]?.optionalArgs?.count ?? 0)
            XCTAssertEqual(try engine.blocking { try $0.evaluate("HealthEngine.\(name).length").toInt32() }, Int32(arity), name)
        }
        XCTAssertTrue(Set(extra.doors.keys).isSubset(of: contract.doors.keys))
    }

    /// Reach optional doors only through `optionalCall`. Safety depends on nil for a missing door,
    /// not on the engine version. Keep them out of the contract and self-test.
    func testAnOptionalDoorIsOutsideTheContractAndCalledOnlyThroughTheGuard() throws {
        let contract = try JSONDecoder().decode(Contract.self, from: contractBytes())
        let optional = try additions().optionalDoors
        XCTAssertFalse(optional.isEmpty)
        let engine = try HealthEngine()
        let app = ios.appending(path: "HealthRoadmap")
        let sources = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil)).compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }.map { try String(contentsOf: $0, encoding: .utf8) }
        for (name, door) in optional {
            XCTAssertNil(contract.doors[name], name)
            XCTAssertFalse(EngineRelease.doors.contains(name), name)
            XCTAssertEqual(try engine.blocking { try $0.evaluate("HealthEngine.\(name).length").toInt32() }, Int32(door.args.count + (door.optionalArgs?.count ?? 0)), name)
            let calls = sources.flatMap { $0.components(separatedBy: "\n") }.filter { $0.contains("\"\(name)\"") }
            XCTAssertFalse(calls.isEmpty, name)
            for line in calls { XCTAssertTrue(line.contains("optionalCall(\"\(name)\""), "\(name) called outside optionalCall: \(line)") }
        }
    }

    func testTheGuardReadsAMissingDoorAsUnavailable() throws {
        let engine = try HealthEngine()
        XCTAssertNil(try engine.blocking { try $0.optionalCall("noSuchOptionalDoor", []) })
        let matches = try XCTUnwrap(engine.blocking { try $0.labSearch("ferr") })
        XCTAssertEqual(matches.first, LabSearchMatch(name: "Ferritin", key: "ferritin", kind: "catalogue", units: matches.first?.units ?? []))
        XCTAssertEqual(matches.first?.units.first, "µg/L")
        XCTAssertTrue(matches.first?.units.contains("ng/mL") ?? false)
    }

    func testAnAnswerThatThrowsAsItIsReadIsCallFailedAndCleared_US25_AC49() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let stand = """
            HealthEngine = Object.assign({}, HealthEngine, {
              numberJson: function (t) { return { get ok() { throw new Error('test: the ok getter throws'); } }; },
              sectionsJson: function (p) { return { ok: false, toJSON: function () { throw new Error('test: toJSON throws'); } }; },
            });
            """
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + stand, sourceURL: nil, session: StubHTTP.session())
        // JavaScriptCore reads a throwing getter as no value. A throwing toJSON returns the exception message.
        for (door, words) in [("number", "the engine returned no text"), ("sections", "toJSON throws")] {
            XCTAssertThrowsError(try engine.blocking { try (door == "number" ? $0.doorNumberJson(text: "1") : $0.doorSectionsJson(planJson: "{}")) }) {
                guard case HealthEngine.EngineError.callFailed(let message, .engineError) = $0 else { return XCTFail("\($0)") }
                XCTAssertTrue(message.contains(words), message)
            }
            XCTAssertNoThrow(try engine.blocking { try $0.convert(80, metric: "weight", from: "si", to: "si") }, "the next call reads no stale exception")
        }
    }

    func testCloudSyncHandlesEveryContractEvent() throws {
        let contract = try JSONDecoder().decode(Contract.self, from: contractBytes())
        let source = try String(contentsOf: ios.appending(path: "HealthRoadmap/Engine/HealthEngine+Cloud.swift"), encoding: .utf8)
        for event in contract.events { XCTAssertTrue(source.contains("case \"\(event)\""), event) }
    }

    func testThePinnedKeysAreTheReleaseScriptsKeys() throws {
        let file = try JSONDecoder().decode([String: String].self, from: Data(contentsOf: ios.appending(path: "engine/signing-keys.json")))
        XCTAssertEqual(file, EngineRelease.publicKeys)
        XCTAssertEqual(Set(EngineRelease.publicKeys.keys), ["daily", "cold", "ci"])
        for (id, text) in EngineRelease.publicKeys {
            XCTAssertNoThrow(try Curve25519.Signing.PublicKey(rawRepresentation: XCTUnwrap(Data(base64Encoded: text))), id)
        }
    }
}
