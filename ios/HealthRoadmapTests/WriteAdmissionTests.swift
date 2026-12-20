import XCTest
@testable import HealthRoadmap

/// US-25 AC80: every way of saving asks one rule (`RecordStore.admission`) whether the record held takes
/// the write, before the engine is asked. The four writers: a typed value or ordinary edit (`apply`),
/// a lab report or document (`saveUpload`), a Health Records medication save (`saveMedicationInTurn`)
/// and a moved test (`moveTest`). Each keeps its own pin and its own refusal words.
@MainActor
final class WriteAdmissionTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Write Admission \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    private enum Writer: CaseIterable { case typed, upload, medication, move }

    private static func kind(_ writer: Writer) -> RecordStore.WriteKind { writer == .upload ? .upload : .edit }

    // MARK: The rule

    /// Every Hold case against every writer, with the pin holding and stale.
    func testEachHoldMeetsEachWriter_US25_AC80() throws {
        let problem = RecordProblem(CocoaError(.fileReadCorruptFile))
        let changed = RecordStore.WriteAdmission.recordChanged
        // hold -> (an edit: typed, medication, move; an upload), with the pin holding.
        let rows: [(RecordStore.Hold, edit: RecordStore.WriteAdmission, upload: RecordStore.WriteAdmission)] = [
            (.readable, .allowed, .allowed),
            // AC16f: a record held undrawn takes no edit until drawn; a lab report or document is still taken.
            (.heldUndrawn, changed, .allowed),
            (.empty, changed, changed),
            (.unreadable(kept: true), .unreadable(problem), .unreadable(problem)),
            (.unreadable(kept: false), .unreadable(problem), .unreadable(problem)),
            (.predatesErase, changed, changed),
        ]
        for (hold, edit, upload) in rows {
            let hasProblem: RecordProblem? = if case .unreadable = hold { problem } else { nil }
            for writer in Writer.allCases {
                let kind = Self.kind(writer)
                XCTAssertEqual(RecordStore.admission(kind, hold: hold, problem: hasProblem, pinHolds: true), kind == .upload ? upload : edit, "\(hold), \(writer)")
                XCTAssertEqual(RecordStore.admission(kind, hold: hold, problem: hasProblem, pinHolds: false), changed, "\(hold), \(writer): a stale pin")
            }
        }
    }

    // MARK: Through the store

    /// The bundled engine with its screen draw switchable to fail, counting each call to a door that writes.
    private func engine() throws -> HealthEngine {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + """

        globalThis.__screenFails = false;
        globalThis.__writes = {};
        HealthEngine = Object.assign({}, HealthEngine, { screenJson: (door => function () {
          if (__screenFails) throw new Error('test: the screen draw fails');
          return door.apply(this, arguments);
        })(HealthEngine.screenJson) }, Object.fromEntries(
          ['phoneEdit', 'cloudEdit', 'uploadSaveJson', 'medicationImportJson', 'medicationReviewSaveJson', 'moveTestJson']
            .filter(name => typeof HealthEngine[name] === 'function')
            .map(name => [name, (door => function () {
              __writes[name] = (__writes[name] || 0) + 1;
              return door.apply(this, arguments);
            })(HealthEngine[name])])));

        """
        return try HealthEngine(source: source, sourceURL: url)
    }

    private func writes(_ engine: HealthEngine) throws -> [String: Int] {
        let text: String = try engine.blocking { try $0.evaluate("JSON.stringify(__writes)").toString() } ?? "{}"
        return try JSONDecoder().decode([String: Int].self, from: Data(text.utf8))
    }

    private static let door: [Writer: String] = [.typed: "phoneEdit", .upload: "uploadSaveJson", .medication: "medicationReviewSaveJson", .move: "moveTestJson"]

    /// What one writer answered: the words it refused with, if it has its own, and whether it refused at all.
    private enum Answer: Equatable { case words(String), moved, failed, other }

    /// One write by `writer`, on the record now shown; `stale`: on a pin from before an erase.
    private func write(_ writer: Writer, _ store: RecordStore, stale: Bool) async -> Answer {
        let now = store.screen
        let seen = stale ? RecordStore.Screen(erase: now.erase, epoch: now.epoch, erasures: now.erasures + 1,
                                              units: now.units, choices: now.choices, lpaUnit: now.lpaUnit) : now
        switch writer {
        case .typed:
            if case .refused(let message, _) = await store.apply(.add(metric: "weight", value: 70, day: "2026-11-13"), as: seen) { return .words(message) }
            return .other
        case .upload:
            if case .failure(let refusal) = await store.saveUpload(state: "{}", originals: [:], read: { _ in nil }, as: seen) { return .words(refusal.message) }
            return .other
        case .medication:
            let target = AppleHealthSync.ClinicalTarget(identity: .init(generation: 0, erasures: store.erasures), mark: seen.mark, recordId: "phone")
            do {
                _ = try await store.saveMedicationInTurn(.review("{}"), on: target, incomplete: false)
                return .other
            } catch MedicationFailure.moved {
                return .moved
            } catch {
                return .other
            }
        case .move:
            let ask = RecordStore.MoveAsk(from: "2026-09-10", to: "2026-09-11", revision: store.revision, shown: now)
            return await store.moveTest(ask, rows: [], keep: [:], as: seen) == .failed(.error) ? .failed : .other
        }
    }

    /// Each writer is refused in its own words, and no door that writes is called; the record and file are unchanged.
    private func assertRefusedBeforeTheEngine(_ store: RecordStore, _ engine: HealthEngine, stale: Bool = false, except admitted: Set<Writer> = [],
                                              words: String, _ label: String) async throws {
        let file = RecordStore.file(in: folder)
        for writer in Writer.allCases {
            let (record, onDisk, before) = (store.recordJSON, try? Data(contentsOf: file), try writes(engine))
            let answer = await write(writer, store, stale: stale)
            let called = try writes(engine)[Self.door[writer]!, default: 0] - before[Self.door[writer]!, default: 0]
            if admitted.contains(writer) {
                XCTAssertEqual(called, 1, "\(label), \(writer): admitted, so its door is asked")
                continue
            }
            XCTAssertEqual(try writes(engine), before, "\(label), \(writer): refused before any engine write")
            XCTAssertEqual(store.recordJSON, record, "\(label), \(writer)")
            XCTAssertEqual(try? Data(contentsOf: file), onDisk, "\(label), \(writer): the phone's file is untouched")
            switch writer {
            case .typed, .upload: XCTAssertEqual(answer, .words(words), "\(label), \(writer): its words")
            case .medication: XCTAssertEqual(answer, .moved, "\(label), \(writer)")
            case .move: XCTAssertEqual(answer, .failed, "\(label), \(writer)")
            }
        }
    }

    private func filled() async throws -> (RecordStore, HealthEngine) {
        let engine = try engine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1970, birthMonth: 3, height: 165)))
        await XCTAssertSaved(await store.apply(.add(metric: "ldl", value: 2.9, day: "2026-09-10")))
        XCTAssertEqual(store.hold, .readable)
        return (store, engine)
    }

    func testAReadableRecordTakesEachWriteOnAPinThatHolds_US25_AC80() async throws {
        let (store, engine) = try await filled()
        for writer in Writer.allCases {
            let before = try writes(engine)[Self.door[writer]!, default: 0]
            _ = await write(writer, store, stale: false)
            XCTAssertEqual(try writes(engine)[Self.door[writer]!, default: 0], before + 1, "\(writer): its door is asked")
        }
    }

    func testAStalePinIsRefusedByEveryWriter_US25_AC80() async throws {
        let (store, engine) = try await filled()
        try await assertRefusedBeforeTheEngine(store, engine, stale: true, words: RecordStore.recordChanged, "a stale pin")
    }

    /// A phone record that cannot be read: each writer's words are the ones it gave before (the problem's own for an edit and an upload).
    func testAnUnreadablePhoneRecordIsRefusedInTheProblemsWords_US25_AC80() async throws {
        let (store, engine) = try await filled()
        try FileManager.default.removeItem(at: folder)
        await store.showPhone().value
        let problem = try XCTUnwrap(store.problem)
        XCTAssertEqual(store.hold, .unreadable(kept: false))
        XCTAssertTrue(problem.words.hasPrefix("Your saved record did not load, so nothing will be saved over it."))
        try await assertRefusedBeforeTheEngine(store, engine, words: problem.words, "unreadable")
    }

    /// AC16f: a cloud erase held undrawn takes no edit, and still takes a lab report or document.
    func testARecordHeldUndrawnTakesOnlyAnUpload_US25_AC80() async throws {
        let (store, engine) = try await filled()
        let erased = try await engine.eraseOnPhone(recordJSON: store.recordJSON, historyJSON: nil, now: .now, deviceId: store.deviceId).record
        _ = try engine.blocking { try $0.evaluate("__screenFails = true") }
        await store.showErased(HealthEngine.CloudView(record: erased, erase: "e1", session: 1, order: 1)).value
        _ = try engine.blocking { try $0.evaluate("__screenFails = false") }
        XCTAssertEqual(store.hold, .heldUndrawn)
        try await assertRefusedBeforeTheEngine(store, engine, except: [.upload], words: RecordStore.recordChanged, "held undrawn")
    }

    func testARecordThatPredatesAnEraseIsRefusedByEveryWriter_US25_AC80() async throws {
        let (store, engine) = try await filled()
        await store.showErased(nil).value
        XCTAssertEqual(store.hold, .predatesErase)
        try await assertRefusedBeforeTheEngine(store, engine, words: RecordStore.recordChanged, "predates an erase")
    }

    // `.empty` cannot be reached through the store (HoldTableTests): the rule's table covers it.
}
