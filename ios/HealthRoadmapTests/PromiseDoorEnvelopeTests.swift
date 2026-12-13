import XCTest
@testable import HealthRoadmap

/// US-25 AC51 (I-10 step 4): the upload's Promise doors resolve the envelope and the settle doors
/// answer it through `settledJson`, so the app reads ok, refused and failed from the answer's kind,
/// never from a rejection's name or a `refused` flag. A failed door stays a thrown fault.
final class PromiseDoorEnvelopeTests: XCTestCase {
    private static let choosing = #"{"phase":"choosing","platform":"phone","run":0}"#
    /// A saving phone upload holding one read lab report with one value.
    private static let saving = #"{"phase":"saving","platform":"phone","run":1,"started":"2026-10-21T08:00:00.000Z","firstRead":"2026-10-21T08:00:00.000Z","attempt":1,"files":[{"id":"f1","name":"a.pdf","bytes":1,"hash":"h-a","pages":{"count":1,"truncated":false},"status":{"s":"read","choices":{"ticks":{},"testDay":null,"previousDay":null,"replace":{},"edits":{},"document":{}},"extraction":{"classification":"lab_report","reportDate":"2026-10-01","values":[{"metric":"ldl","valueSI":3.1,"displayValue":3.1,"displayUnit":"mmol/L","displaySystem":"si","confidence":"high"}],"additionalValues":[],"unrecognized":[],"document":null}}}]}"#
    private static let letter = ##"{"classification":"clinic_letter","reportDate":null,"values":[],"additionalValues":[],"document":{"classification":"clinic_letter","title":"Synthetic letter","documentDate":"2026-09-14","contentMarkdown":"# Letter","metadata":{}}}"##
    private static let letterChoice = #"{"kind":"document","sourceFileName":"Letter.pdf","title":"Synthetic letter","documentDate":null,"mimeType":"application/pdf","contentHash":"sha256-letter"}"#

    /// The bundled engine, with `standIn` (JavaScript run after it) replacing doors on `HealthEngine`.
    private func engine(_ standIn: String = "") throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        return try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + standIn, sourceURL: nil, session: StubHTTP.session())
    }

    private func save(_ engine: HealthEngine, state: String) async throws -> UploadSaveAnswer? {
        try await engine.uploadSave(state: state, recordJSON: "", erase: "", now: .now, deviceId: "test", originals: [:], read: { _ in nil })
    }

    /// A saved answer is the envelope's value, stamped. Mutation: read the resolved value as it comes in
    /// `settle` (drop `answered`), and the answer is the envelope object's text, which does not decode.
    func testASavedUploadIsReadFromTheEnvelopesValue_US25_AC51() async throws {
        let answer = try await save(try engine(), state: Self.saving)
        XCTAssertEqual(answer?.result.ok, true)
        XCTAssertEqual(answer?.result.outcome?.values, 1)
        XCTAssertNotNil(answer?.result.record)
        XCTAssertNotNil(answer?.order, "stamped as it resolved")
    }

    /// A refused Save is the Save's own not-saved answer in its words, as its {ok: false} text was.
    /// Mutation: drop `uploadSave`'s catch of `EngineError.refused`, and the refusal throws instead.
    func testARefusedSaveAnswersNotSavedInItsWords_US25_AC51() async throws {
        let engine = try engine()
        let answer = try await save(engine, state: Self.choosing)
        XCTAssertEqual(answer?.result.ok, false)
        XCTAssertEqual(answer?.result.message, "The upload is not saving.")
        XCTAssertNil(answer?.result.record, "nothing to write")
        let probed = await engine.runsSharedUpload()
        XCTAssertTrue(probed, "the probe's refused Save still shows the door is there")
    }

    /// US-25 AC70: the probe reads the view through the generated reader. A view that names its phase
    /// but lacks a required field does not decode, so the shared upload is not run. The stand-in keeps
    /// `phase` and drops `summary`; the old text check (`contains "phase"`) would have answered true.
    func testAViewThatDoesNotDecodeIsNoSharedUpload_US25_AC70() async throws {
        let engine = try engine("var v = HealthEngine.uploadViewJson; HealthEngine.uploadViewJson = function () { var a = v.apply(null, arguments); if (!a.ok) return a; var x = JSON.parse(a.value); delete x.summary; return { ok: true, value: JSON.stringify(x) }; };")
        guard case .answered(let state)?? = try? engine.blocking({ try $0.uploadStart(platform: "phone") }),
              case .answered(let view)?? = try? engine.blocking({ try $0.uploadView(state: state, record: "", now: .now, cloudConnected: false, deviceId: "test") }) else {
            return XCTFail("the stand-in's view did not answer")
        }
        XCTAssertTrue(view.contains(#""phase""#), "the view still names its phase")
        let probed = await engine.runsSharedUpload()
        XCTAssertFalse(probed)
    }

    /// A failed Save throws, never words for the person. Mutation: catch every `EngineError` in
    /// `uploadSave` as a refusal, and the fault's text would reach the page as a not-saved answer.
    func testAFailedSaveThrowsAndIsNeverARefusal_US25_AC51() async throws {
        let engine = try engine(#"HealthEngine.uploadSaveJson = function () { return Promise.resolve({ kind: 'failed', ok: false, reason: 'engine-error', message: 'a fault' }); };"#)
        do {
            let answer = try await save(engine, state: Self.saving)
            XCTFail("a failed Save answered \(String(describing: answer))")
        } catch HealthEngine.EngineError.callFailed(let message, let reason) {
            XCTAssertEqual(message, "a fault")
            XCTAssertEqual(reason, .engineError)
        }
    }

    /// documentSave's refusal is read from the envelope with its reason. Mutation: drop `answered` in
    /// `settle`, and the door answers the envelope object's text instead of throwing the refusal.
    func testADocumentSaveRefusalIsReadByItsReason_US25_AC51() async throws {
        let engine = try engine()
        do {
            let text = try await engine.doorDocumentSave(recordJson: "", extractionJson: Self.letter, choiceJson: Self.letterChoice,
                                                         original: nil, erase: "{}", nowIso: "2026-10-21T08:00:00.000Z", deviceId: "test")
            XCTFail("a refused save answered \(text)")
        } catch HealthEngine.EngineError.refused(let words, let reason, _) {
            XCTAssertEqual(words, "The cloud record is not open.")
            XCTAssertEqual(reason, .notOpen)
        }
    }

    /// A settled refusal is read from the envelope's kind, with its reason; any other failure is
    /// failed. Mutation: throw `callFailed` for every settled failure (the old non-refused branch),
    /// and the refusal's words and reason are lost.
    func testASettledRefusalIsReadByItsKind_US25_AC51() async throws {
        let engine = try engine()
        do {
            let erased = try await engine.perform { try $0.eraseOnPhone(recordJSON: "[]", historyJSON: nil, now: .now, deviceId: "test") }
            XCTFail("an unreadable record was erased: \(erased.record.count)")
        } catch HealthEngine.EngineError.refused(let words, let reason, _) {
            XCTAssertEqual(words, "This file is not a health record.")
            XCTAssertEqual(reason, .invalidRecord)
        }
        let conversations = try await engine.perform { try $0.chatConversations(historyJSON: nil, now: .now, deviceId: "test") }
        XCTAssertEqual(conversations.count, 0, "an answered settle door's value")
    }

    func testMissingSettledValue_US25_AC76() async throws {
        let engine = try engine(#"HealthEngine.settledJson = () => '{"ok":true,"saved":false}';"#)
        do {
            _ = try await engine.chatConversations(historyJSON: nil, now: .now, deviceId: "test")
            XCTFail("Missing value accepted")
        } catch HealthEngine.EngineError.callFailed(let message, _) {
            XCTAssertEqual(message, "no answer")
        }
        do {
            _ = try await engine.doorChatRecordExchangeJson(historyText: nil, exchangeJson: "{}", nowIso: "2026-10-21T08:00:00.000Z", deviceId: "test")
            XCTFail("Missing history accepted")
        } catch DecodingError.keyNotFound(let key, _) {
            XCTAssertEqual(key.stringValue, "value")
        }
    }

    /// A settled failure that is not a refusal throws `callFailed`, never words for the person.
    /// Mutation: read every settled failure as refused, and the fault's text would be shown.
    func testASettledFaultIsNeverARefusal_US25_AC51() async throws {
        let engine = try engine(#"HealthEngine.settledJson = function () { return JSON.stringify({ kind: 'failed', ok: false, reason: 'engine-error', message: 'pending' }); };"#)
        do {
            let list = try await engine.perform { try $0.chatConversations(historyJSON: nil, now: .now, deviceId: "test") }
            XCTFail("a failed settle answered \(list)")
        } catch HealthEngine.EngineError.callFailed(let message, let reason) {
            XCTAssertEqual(message, "pending")
            XCTAssertEqual(reason, .engineError)
        }
    }
}
