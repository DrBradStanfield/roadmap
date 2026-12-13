import XCTest
@testable import HealthRoadmap

/// US-25 AC50 (I-10 step 3): the shared upload's five sync doors answer the envelope, and the app
/// reads a refusal from its kind and reason (`UploadDoors.answer`), never from the answer's text.
/// A failed door stays a thrown fault, never words for the person.
final class UploadDoorEnvelopeTests: XCTestCase {
    private static let choosing = #"{"phase":"choosing","platform":"phone","run":0}"#

    /// The bundled engine, with `standIn` (JavaScript run after it) replacing doors on `HealthEngine`.
    private func engine(_ standIn: String = "") throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        return try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + standIn, sourceURL: nil, session: StubHTTP.session())
    }

    private func refusal<T>(_ answer: UploadDoors.Answer<T>?, line: UInt = #line) -> UploadDoors.Refusal? {
        guard case .refused(let refusal)? = answer else { XCTFail("not refused", line: line); return nil }
        return refusal
    }

    /// Mutations: drop `UploadDoors.answer`'s catch of `EngineError.refused` (each call throws), or
    /// build its Refusal with a nil reason (the reasons no longer match).
    func testEachDoorsRefusalIsReadFromItsReasonWithTheDoorsWords_US25_AC50() async throws {
        let engine = try engine()
        let start = try await engine.perform { try $0.uploadStart(platform: "android") }
        XCTAssertEqual(refusal(start), UploadDoors.Refusal(reason: .invalidPlatform, message: "The upload was started for an unknown device."))
        let step = try await engine.perform { try $0.uploadStep(state: "{", event: #"{"type":"stop"}"#, record: "", deviceId: "test") }
        XCTAssertEqual(refusal(step), UploadDoors.Refusal(reason: .invalidState, message: "The upload could not be read."))
        let view = try await engine.perform { try $0.uploadView(state: Self.choosing, record: "not json", now: .now, cloudConnected: false, deviceId: "test") }
        XCTAssertEqual(refusal(view), UploadDoors.Refusal(reason: .invalidRecord, message: "Your record could not be read."))
    }

    func testOpaqueStateAndOpenEffects_US25_AC76() async throws {
        let engine = try engine(#"""
        HealthEngine.uploadStepJson = (state, event) => ({ ok: true, value: JSON.stringify({
            state: {z: 1.2345678901234567, a: state}, effects: JSON.parse(event)
        }) });
        """#)
        try await engine.perform { engine in
            let event = #"[{"type":"later","run":false},{"type":"abort","ids":["a"]}]"#
            guard case .answered(let step)? = try engine.uploadStep(state: "start", event: event, record: "", deviceId: "test")
            else { return XCTFail("Missing step") }
            XCTAssertEqual(Array(step.state.utf8), Array(#"{"z":1.2345678901234567,"a":"start"}"#.utf8))
            XCTAssertEqual(step.effects, [.unknown("later"), .abort(ids: ["a"])])
            guard case .answered(let next)? = try engine.uploadStep(state: step.state, event: "[]", record: "", deviceId: "test")
            else { return XCTFail("Missing next step") }
            XCTAssertEqual(Array(next.state.utf8), Array(#"{"z":1.2345678901234567,"a":"{\"z\":1.2345678901234567,\"a\":\"start\"}"}"#.utf8))
            for bad in [#"[{}]"#, #"[{"type":1}]"#, #"[{"type":"hash","run":1}]"#, #"[{"type":"save","attempt":false,"run":1}]"#] {
                XCTAssertThrowsError(try engine.uploadStep(state: step.state, event: bad, record: "", deviceId: "test"))
            }
        }
    }

    /// The usage and save-plan readers answer a value for a state that reads, and nil for one refused.
    /// Mutation: drop the refused catch, and the refused calls throw instead of answering nil.
    func testTheUsageAndSavePlanReadersCountNothingForARefusal_US25_AC50() async throws {
        let engine = try engine()
        let usage = try await engine.perform { try $0.uploadUsage(state: Self.choosing) }
        XCTAssertNotNil(usage, "the usage door answered")
        let refusedUsage = try await engine.perform { try $0.uploadUsage(state: "null") }
        XCTAssertNil(refusedUsage, "a refused usage read counts nothing")
        let letters = try await engine.perform { try $0.uploadLetters(state: Self.choosing, record: "", cloudConnected: false, deviceId: "test") }
        XCTAssertEqual(letters, [:], "the save-plan door answered, with no letter")
        let refusedLetters = try await engine.perform { try $0.uploadLetters(state: "{", record: "", cloudConnected: false, deviceId: "test") }
        XCTAssertNil(refusedLetters, "a refused save plan gives no letters")
    }

    /// The bundled door called with a wrong-typed argument is failed, thrown with its reason.
    /// Mutation: read every `EngineError` as a refusal, and the fault's text would reach the page.
    func testAFailedDoorThrowsAndIsNeverARefusal_US25_AC50() async throws {
        let engine = try engine()
        do {
            let answer = try await engine.perform { engine in try UploadDoors.answer { try engine.optionalCall("uploadUsageJson", [42]) } }
            XCTFail("a failed door answered \(String(describing: answer))")
        } catch HealthEngine.EngineError.callFailed(let message, let reason) {
            XCTAssertEqual(message, "TypeError: uploadUsageJson: stateJson is not the contract's type")
            XCTAssertEqual(reason, .engineError)
        }
    }

    /// A reason a later engine adds reads as unknown, with the engine's words.
    /// Mutation: build the Refusal with a nil reason.
    func testAReasonAddedLaterReadsAsUnknownWithTheEnginesWords_US25_AC50() async throws {
        let engine = try engine(#"HealthEngine.uploadStartJson = function () { return { kind: 'refused', ok: false, reason: 'added-later', message: "A later engine's words." }; };"#)
        let start = try await engine.perform { try $0.uploadStart(platform: "phone") }
        XCTAssertEqual(refusal(start), UploadDoors.Refusal(reason: .unknown("added-later"), message: "A later engine's words."))
    }

    /// The answer's text is the value, whatever it holds. Mutation: bring back the `{"ok":false` prefix match.
    func testAnAnsweredValueIsNeverReadAsARefusalByItsText_US25_AC50() async throws {
        let text = #"{"ok":false,"reason":"invalid-state","message":"m"}"#
        let engine = try engine("HealthEngine.uploadViewJson = function () { return { ok: true, value: '\(text)' }; };")
        let answer = try await engine.perform { try $0.uploadView(state: "{}", record: "", now: .now, cloudConnected: false, deviceId: "test") }
        guard case .answered(let drawn)? = answer else { return XCTFail("the value was read as a refusal: \(String(describing: answer))") }
        XCTAssertEqual(drawn, text)
    }
}
