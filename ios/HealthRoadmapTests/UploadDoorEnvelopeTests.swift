import XCTest
@testable import HealthRoadmap

/// US-25 AC50 (I-10 step 3): the shared upload's five sync doors answer the envelope, and the app
/// reads a refusal from its kind and reason (`UploadDoors.answer`), never from the answer's text.
/// A failed door stays a thrown fault, never words for the person.
final class UploadDoorEnvelopeTests: XCTestCase {
    /// The bundled engine, with `standIn` (JavaScript run after it) replacing doors on `HealthEngine`.
    private func engine(_ standIn: String = "") throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        return try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + standIn, sourceURL: nil, session: StubHTTP.session())
    }

    private func refusal<T>(_ answer: UploadDoors.Answer<T>?, line: UInt = #line) -> UploadDoors.Refusal? {
        guard case .refused(let refusal)? = answer else { XCTFail("not refused", line: line); return nil }
        return refusal
    }

    /// Mutation: drop `UploadDoors.answer`'s catch of `EngineError.refused`, and each call throws instead.
    func testEachDoorsRefusalIsReadFromItsReasonWithTheDoorsWords_US25_AC50() async throws {
        let engine = try engine()
        let start = try await engine.perform { try $0.uploadStart(platform: "android") }
        XCTAssertEqual(refusal(start), UploadDoors.Refusal(reason: .invalidPlatform, message: "The upload was started for an unknown device."))
        let step = try await engine.perform { try $0.uploadStep(state: "{", event: #"{"type":"stop"}"#, record: "", deviceId: "test") }
        XCTAssertEqual(refusal(step), UploadDoors.Refusal(reason: .invalidState, message: "The upload could not be read."))
        let view = try await engine.perform { try $0.uploadView(state: #"{"phase":"choosing","platform":"phone","run":0}"#, record: "not json", now: .now, cloudConnected: false, deviceId: "test") }
        XCTAssertEqual(refusal(view), UploadDoors.Refusal(reason: .invalidRecord, message: "Your record could not be read."))
        let usage = try await engine.perform { try $0.uploadUsage(state: "null") }
        XCTAssertNil(usage, "a refused usage read counts nothing")
    }

    /// Mutation: read every `EngineError` as a refusal, and the fault's text would reach the page.
    func testAFailedDoorThrowsAndIsNeverARefusal_US25_AC50() async throws {
        let engine = try engine(#"HealthEngine.uploadViewJson = function () { return { kind: 'failed', ok: false, reason: 'engine-error', message: 'TypeError: probe' }; };"#)
        do {
            let answer = try await engine.perform { try $0.uploadView(state: "{}", record: "", now: .now, cloudConnected: false, deviceId: "test") }
            XCTFail("a failed door answered \(String(describing: answer))")
        } catch HealthEngine.EngineError.callFailed(let message, let reason) {
            XCTAssertEqual(message, "TypeError: probe")
            XCTAssertEqual(reason, .engineError)
        }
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
