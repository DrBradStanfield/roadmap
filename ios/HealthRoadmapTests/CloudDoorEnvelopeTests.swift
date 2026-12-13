import XCTest
@testable import HealthRoadmap

/// US-25 AC52 (I-10 step 5a): the cloud's Promise doors (cloudOpen, cloudRefresh, cloudFlush,
/// cloudClose, documentOriginal, cloudEraseHeld) resolve the envelope. Swift reads a value through
/// `call`'s reader, a cloud failure as `EngineError.cloud(reason)`, which SyncProblem and the
/// document page word by reason, and never parses a fault's text. A Promise answer that is not
/// text throws, so a missing value never reads as "same" or "none". US-25 AC53 (step 5b): cloudErase
/// too; a door that rejects anyway is `callFailed`, never classed by its name, and never hangs.
final class CloudDoorEnvelopeTests: XCTestCase {
    /// The bundled engine, with `standIn` (JavaScript run after it) replacing doors on `HealthEngine`.
    private func engine(_ standIn: String = "") throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        return try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + standIn, sourceURL: nil, session: StubHTTP.session())
    }

    /// `door` resolving `answer`, a JavaScript expression.
    private func resolving(_ door: String, _ answer: String) -> String {
        "HealthEngine.\(door) = function () { return Promise.resolve(\(answer)); };"
    }

    // US-25 AC70. Replay the words in order through the same envelope as the bundled engine.
    private func words(_ door: String, _ values: [String], promise: Bool = true) throws -> HealthEngine {
        let list = try String(decoding: JSONEncoder().encode(values), as: UTF8.self)
        let reply = promise ? "Promise.resolve(answer)" : "answer"
        return try engine("""
            HealthEngine.\(door) = (function (words) {
                return function () {
                    const answer = { ok: true, value: words.shift() };
                    return \(reply);
                };
            })(\(list));
            """)
    }

    func testRefreshWords() async throws {
        let rows: [(String, CloudRefreshAnswer, Bool)] = [
            ("changed", .changed, true), ("same", .same, false), ("later", .unknown("later"), false)
        ]
        let e = try words("cloudRefresh", rows.map { $0.0 })
        for (text, word, changed) in rows {
            XCTAssertEqual(HealthEngine.readCloudRefresh(text), word)
            let result = try await e.cloudRefresh()
            XCTAssertEqual(result, changed, text)
        }
    }

    func testFlushWords() async throws {
        let rows: [(String, CloudFlushAnswer, Bool)] = [
            ("saved", .saved, true), ("failed", .failed, false), ("later", .unknown("later"), false)
        ]
        let e = try words("cloudFlush", rows.map { $0.0 })
        for (text, word, saved) in rows {
            XCTAssertEqual(HealthEngine.readCloudFlush(text), word)
            let result = try await e.cloudFlush()
            XCTAssertEqual(result, saved, text)
        }
    }

    func testCloseWords() async throws {
        let rows: [(String, CloudCloseAnswer, CloudCloseAnswer)] = [
            ("none", .none, .none), ("closed", .closed, .closed), ("copied", .copied, .copied),
            ("unreachable", .unreachable, .unreachable), ("later", .unknown("later"), .unreachable)
        ]
        let e = try words("cloudClose", rows.map { $0.0 })
        for (text, word, close) in rows {
            XCTAssertEqual(HealthEngine.readCloudClose(text), word)
            let result = try await e.cloudClose(copyDown: true)
            XCTAssertEqual(result, close, text)
        }
    }

    func testEraseHeldWords() async throws {
        let rows: [(String, EraseHeldAnswer, EraseHeldAnswer?)] = [
            ("none", .notHeld, .notHeld), ("transient", .transient, .transient), ("definite", .definite, .definite),
            ("unknown", .deliveryUnknown, .deliveryUnknown), ("expired", .expired, .expired), ("later", .unknown("later"), nil)
        ]
        let e = try words("cloudEraseHeld", rows.map { $0.0 })
        for (text, word, held) in rows {
            XCTAssertEqual(HealthEngine.readCloudEraseHeld(text), word)
            let result = try await e.eraseHeld()
            XCTAssertEqual(result, held, text)
        }
    }

    func testSystolicWords() throws {
        let rows: [(String, BpAdvance, BpAdvance?)] = [
            ("advance", .advance, .advance), ("defer", .`defer`, .`defer`), ("stay", .stay, .stay), ("later", .unknown("later"), nil)
        ]
        let e = try words("bpSysAdvance", rows.map { $0.0 }, promise: false)
        for (text, word, advance) in rows {
            XCTAssertEqual(HealthEngine.readBpSysAdvance(text), word)
            let result = try e.blocking { try $0.bpSysAdvance(systolic: "75", diastolic: "") }
            XCTAssertEqual(result, advance, text)
        }
    }

    func testMissingWordDoors() async throws {
        let e = try engine("delete HealthEngine.cloudEraseHeld; delete HealthEngine.bpSysAdvance;")
        let held = try await e.eraseHeld()
        XCTAssertNil(held)
        let advance = try await e.perform { try $0.bpSysAdvance(systolic: "75", diastolic: "") }
        XCTAssertNil(advance)
    }

    private func fails<T>(_ body: () async throws -> T) async -> Error? {
        do {
            let value = try await body()
            XCTFail("answered \(value)")
            return nil
        } catch {
            return error
        }
    }

    /// With no cloud open, each door's value comes out of the envelope as before. Mutation: drop
    /// `answered` in `settle`, and each reads the envelope object, which is not text, and throws.
    func testEachDoorsValueIsReadFromTheEnvelope_US25_AC52() async throws {
        let engine = try engine()
        let changed = try await engine.cloudRefresh()
        XCTAssertFalse(changed, "'same' with no session")
        let saved = try await engine.cloudFlush()
        XCTAssertTrue(saved, "'saved' with nothing open")
        let closed = try await engine.cloudClose(copyDown: true)
        XCTAssertEqual(closed, HealthEngine.CloudClose.none)
        let held = try await engine.eraseHeld()
        XCTAssertEqual(held, .notHeld)
    }

    /// A value that is missing or not text throws as `call`'s does, never "" read as "same", "none"
    /// or "not saved". Mutation: put back `$0.isUndefined ? "" : $0.toString()` in `settle(_ value:)`
    /// (or the generated optional reader, or `stamped`), and an answer reads as an empty word.
    func testAMissingValueThrowsNeverAnEmptyWord_US25_AC52() async throws {
        for (door, call) in [
            ("cloudRefresh", { (e: HealthEngine) in _ = try await e.cloudRefresh() }),
            ("cloudFlush", { e in _ = try await e.cloudFlush() }),
            ("cloudClose", { e in _ = try await e.cloudClose(copyDown: false) }),
            ("cloudEraseHeld", { e in _ = try await e.eraseHeld() }),
            ("cloudOpen", { e in _ = try await e.cloudOpen(provider: .dropbox, deviceId: "test", firstConnect: false) }),
        ] as [(String, (HealthEngine) async throws -> Void)] {
            for answer in ["{ ok: true }", "{ ok: true, value: 7 }"] {
                let engine = try engine(resolving(door, answer))
                let error = await fails { try await call(engine) }
                guard case HealthEngine.EngineError.callFailed(let message, .engineError)? = error else { XCTFail("\(door) \(answer): \(String(describing: error))"); continue }
                XCTAssertEqual(message, "the engine returned no text", "\(door) \(answer)")
            }
        }
    }

    /// A cloud failure is `EngineError.cloud` with its reason, and Sync says it by that reason; a
    /// reason this build does not know is unreachable. Mutation: drop SyncProblem's `.cloud` branch,
    /// and every cloud failure reads unreachable, a refused sign-in included.
    func testACloudFailureIsWordedByItsReason_US25_AC52() async throws {
        for (reason, kind) in [("sign-in", SyncProblem.Kind.signIn), ("too-new", .tooNew), ("storage-full", .storageFull), ("unreachable", .unreachable), ("added-later", .unreachable)] {
            let engine = try engine(resolving("cloudOpen", "{ kind: 'cloud', ok: false, reason: '\(reason)', message: 'The record in Dropbox: x' }"))
            let error = await fails { try await engine.cloudOpen(provider: .dropbox, deviceId: "test", firstConnect: false) }
            guard case HealthEngine.EngineError.cloud(let read)? = error else { XCTFail("\(reason): \(String(describing: error))"); continue }
            XCTAssertEqual(read.rawValue, reason)
            XCTAssertEqual(SyncProblem(error!).kind, kind, reason)
        }
        let refresh = try engine(resolving("cloudRefresh", "{ kind: 'cloud', ok: false, reason: 'sign-in', message: 'x' }"))
        let refreshed = await fails { try await refresh.cloudRefresh() }
        XCTAssertEqual(refreshed.map(SyncProblem.init)?.kind, .signIn)
    }

    /// A fault on a cloud door is `callFailed`, Sync's unreachable, never words for the person.
    /// Mutation: read every failure as `EngineError.refused`, and the fault's text would be shown.
    func testAFaultIsNeverARefusalOrACloudReason_US25_AC52() async throws {
        let engine = try engine(resolving("cloudFlush", "{ kind: 'failed', ok: false, reason: 'engine-error', message: 'Error: superseded' }"))
        let error = await fails { try await engine.cloudFlush() }
        guard case HealthEngine.EngineError.callFailed(let message, .engineError)? = error else { return XCTFail(String(describing: error)) }
        XCTAssertEqual(message, "Error: superseded")
        XCTAssertEqual(SyncProblem(error!).kind, .unreachable)
    }

    /// The real door with no cloud open answers the cloud failure not-open, which the document page
    /// reads as still opening. Mutation: drop documentOriginal's `envelope` flag (contract-optional-doors.ts,
    /// then rebuild the engine): it rejects as a plain Error, `callFailed`, read as unreachable.
    func testAnOriginalWithNoCloudOpenIsStillOpening_US25_AC52() async throws {
        let engine = try engine()
        let error = await fails { try await engine.documentOriginal(id: "doc-1") }
        guard case HealthEngine.EngineError.cloud(.notOpen)? = error else { return XCTFail(String(describing: error)) }
        XCTAssertEqual(RecordStore.failure(error!), .opening)
        let missing = try self.engine(resolving("documentOriginal", "{ kind: 'cloud', ok: false, reason: 'no-original', message: 'x' }"))
        let gone = await fails { try await missing.documentOriginal(id: "doc-1") }
        XCTAssertEqual(gone.map(RecordStore.failure), .missing)
    }

    /// documentOriginal's value is the original's bytes, read as bytes. Mutation: read its value with
    /// the text reader, and the bytes throw "the engine returned no text".
    func testAnOriginalsValueIsItsBytes_US25_AC52() async throws {
        let engine = try engine(resolving("documentOriginal", "{ ok: true, value: new Uint8Array([37, 80, 68, 70]).buffer }"))
        let data = try await engine.documentOriginal(id: "doc-1")
        XCTAssertEqual(data, Data("%PDF".utf8))
    }

    /// The bundled cloudErase resolves the envelope (US-25 AC53), and Swift reads its answer from it:
    /// with no cloud open, the engine's own "not erased", nothing changed. A fault is `callFailed`, in
    /// the same words DataEraser shows for any thrown erase. Mutations: drop cloudErase's `envelope`
    /// flag (contract.ts, then rebuild the engine), and the raw door resolves text; in `settle`'s
    /// fulfilled block pass `answer` to `read` without `answered`, and the erase throws, never an answer.
    func testACloudErasesAnswerIsReadFromTheEnvelope_US25_AC53() async throws {
        let engine = try engine()
        let raw = try await engine.settleScript("HealthEngine.cloudErase(null, '2026-10-21T08:00:00.000Z').then((a) => a !== null && typeof a === 'object' && a.ok === true && typeof a.value === 'string' ? 'envelope' : typeof a)")
        XCTAssertEqual(raw, "envelope")
        let answer = try await engine.cloudErase(historyJSON: nil, now: .now) { _ in true }
        XCTAssertFalse(answer.success)
        XCTAssertFalse(answer.erased, "nothing erased with no cloud open")
        XCTAssertEqual(answer.error, "Your cloud storage could not be reached, so nothing was deleted. Try again once it answers.")
        let faulty = try self.engine(resolving("cloudErase", "{ kind: 'failed', ok: false, reason: 'engine-error', message: 'Error: a fault' }"))
        let error = await fails { try await faulty.cloudErase(historyJSON: nil, now: .now) { _ in true } }
        guard case HealthEngine.EngineError.callFailed(let message, .engineError)? = error else { return XCTFail(String(describing: error)) }
        XCTAssertEqual(message, "Error: a fault")
        XCTAssertEqual(error?.localizedDescription, "Something went wrong inside the app.")
        XCTAssertEqual(SyncProblem(error!).kind, .unreachable)
    }

    /// No door rejects since AC53, but one that does is still a fault, `callFailed` with its message,
    /// whatever the error's name, and Swift never waits on it (AC52's test, kept by AC53). Mutation: put
    /// back `EngineError.refusal`'s name check in `settle`'s rejection handler, and a rejection named
    /// Refusal shows its text as words.
    func testARejectionIsAFaultWhateverItsName_US25_AC52() async throws {
        let engine = try engine("HealthEngine.cloudErase = function () { var e = new Error('a fault'); e.name = 'Refusal'; return Promise.reject(e); };")
        let error = await fails { try await engine.cloudErase(historyJSON: nil, now: .now) { _ in true } }
        guard case HealthEngine.EngineError.callFailed(let message, .engineError)? = error else { return XCTFail(String(describing: error)) }
        XCTAssertEqual(message, "a fault")
        XCTAssertEqual(error?.localizedDescription, "Something went wrong inside the app.")
    }
}
