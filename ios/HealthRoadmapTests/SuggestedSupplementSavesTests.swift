import SwiftUI
import XCTest
@testable import HealthRoadmap

@MainActor
final class SuggestedSupplementSavesTests: XCTestCase {
    private typealias Section = SuggestedSupplementsSection
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Suggested Saves \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }

    /// A record taking magnesium and creatine.
    private func taking() async throws -> (RecordStore, magnesium: SupplementListRow, creatine: SupplementListRow) {
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1970, birthMonth: 1, height: 165)))
        for key in ["magnesium", "creatine"] {
            let row = try row(key, store)
            await XCTAssertSaved(await store.apply(.form(.supplement(key: key, name: row.name, dose: nil, unit: nil, stopped: false))))
        }
        return (store, try row("magnesium", store), try row("creatine", store))
    }

    private func row(_ key: String, _ store: RecordStore) throws -> SupplementListRow {
        let list = try XCTUnwrap(store.myData?.supplements.list?.value)
        return try XCTUnwrap((list.rows + (list.group?.rows ?? [])).first { $0.key == key }, key)
    }

    /// Asks for each change without waiting for the one before, as the list does.
    private func make(_ changes: [@MainActor () async -> FormEdit?], _ store: RecordStore) async {
        for save in changes.map({ change in Task { await store.apply(inTurn: change) } }) { _ = await save.value }
    }

    private func untick(_ row: SupplementListRow, _ store: RecordStore) -> @MainActor () async -> FormEdit? {
        { store.myData.flatMap { Section.edit(row, ticked: false, supplements: $0.supplements) } }
    }

    func testARenameThenAnUntickEndsStoppedUnderTheNewName_US80_AC28() async throws {
        let (store, magnesium, _) = try await taking(), saves = store.ownSaves
        await make([{ await Section.renamed(magnesium, "Brand X", in: store) }, untick(magnesium, store)], store)
        XCTAssertEqual(store.myData?.supplements.active.map(\.key), ["creatine"])
        XCTAssertEqual(store.myData?.supplements.stopped.map(\.name), ["Brand X"])
        XCTAssertEqual(store.ownSaves, saves + 2)
    }

    func testAnUntickThenALateRenameStaysStopped_US80_AC28() async throws {
        let (store, magnesium, _) = try await taking(), saves = store.ownSaves
        await make([untick(magnesium, store), { await Section.renamed(magnesium, "Brand X", in: store) }], store)
        XCTAssertEqual(store.myData?.supplements.active.map(\.key), ["creatine"])
        XCTAssertEqual(store.myData?.supplements.stopped.map(\.name), [magnesium.name])
        XCTAssertEqual(store.ownSaves, saves + 1, "a rename with no row to name is no save")
    }

    /// Done and then leaving the box send the same name twice.
    func testARenameDuringAnotherRowsSaveIsSavedOnce_US80_AC28() async throws {
        let (store, magnesium, creatine) = try await taking(), saves = store.ownSaves
        let rename: @MainActor () async -> FormEdit? = { await Section.renamed(magnesium, "Brand X", in: store) }
        await make([untick(creatine, store), rename, rename], store)
        XCTAssertEqual(store.myData?.supplements.active.map(\.name), ["Brand X"])
        XCTAssertEqual(store.myData?.supplements.stopped.map(\.key), ["creatine"])
        XCTAssertEqual(store.ownSaves, saves + 2)
    }

    func testAChangeWaitingAcrossAnErase_US80_AC28() async throws {
        let (store, magnesium, _) = try await taking()
        let erase = Task { await store.erasePhone(historyJSON: nil) { _ in true } }
        let tick = Task { await store.apply(inTurn: { store.myData.flatMap { Section.edit(magnesium, ticked: true, supplements: $0.supplements) } }) }
        let rename = Task { await store.apply(inTurn: { await Section.renamed(magnesium, "Brand X", in: store) }) }
        let stop = Task { [untick = untick(magnesium, store)] in await store.apply(inTurn: untick) }
        let (_, ticked, renamed, stopped) = await (erase.value, tick.value, rename.value, stop.value)
        XCTAssertEqual(ticked, .refused(message: RecordStore.recordChanged, existingId: nil))
        XCTAssertNil(renamed, "nothing left to rename")
        XCTAssertNil(stopped, "nothing left to stop")
        XCTAssertEqual(store.myData?.supplements.active, [])
    }

    private func tick(_ row: SupplementListRow, _ store: RecordStore) -> @MainActor () async -> FormEdit? {
        { store.myData.flatMap { Section.edit(row, ticked: true, supplements: $0.supplements) } }
    }

    func testASupplementAddedByTypingItsNameComesBackWithItsDose_US80_AC31() async throws {
        let (store, magnesium, _) = try await taking()
        await make([untick(magnesium, store)], store)
        await XCTAssertSaved(await store.apply(.form(.supplement(key: "custom_magnesium", name: " MAGNESIUM ", dose: 350, unit: "mg", stopped: false))))
        await make([untick(try row("magnesium", store), store)], store)
        XCTAssertEqual(try row("magnesium", store).stoppedKey, "custom_magnesium", "the one stopped last")
        // Two ticks of one drawing: the second finds the row ticked.
        let drawn = try row("magnesium", store), saves = store.ownSaves
        await make([tick(drawn, store), tick(drawn, store)], store)
        XCTAssertEqual(store.ownSaves, saves + 1)
        XCTAssertTrue(try row("magnesium", store).ticked)
        let back = try XCTUnwrap(store.myData?.supplements.active.first { $0.key == "custom_magnesium" })
        XCTAssertEqual([back.name, back.dose.map { "\($0)" }, back.unit], [" MAGNESIUM ", "350.0", "mg"])
        XCTAssertEqual(store.myData?.supplements.stopped.map(\.key), ["magnesium"], "the older one stays stopped")
    }

    func testATickOnARowTakenSinceItWasDrawnSavesNothing_US80_AC31() async throws {
        let (store, _, _) = try await taking()
        let drawn = try row("taurine", store)
        XCTAssertFalse(drawn.ticked)
        await XCTAssertSaved(await store.apply(.form(.supplement(key: "taurine", name: "Taurine", dose: 2, unit: "g", stopped: false))))
        let saves = store.ownSaves
        await make([tick(drawn, store)], store)
        XCTAssertEqual(store.ownSaves, saves)
        XCTAssertEqual(store.myData?.supplements.active.first { $0.key == "taurine" }?.dose, 2)
    }

    func testAnAddOfferCountsOnlyForTheWordsTyped_US06_AC40_US73_AC29() {
        let answer = SearchAnswer<String, [String]>(query: "vit", rows: [])
        XCTAssertTrue(answer.fits("vit"))
        XCTAssertFalse(answer.fits("vitamin d"), "typed on: nothing has answered for these words")
    }

    @Observable final class Opened {
        var row = SupplementEntry(key: "magnesium", name: "Magnesium", dose: nil, unit: "mg", startedDay: "2026-01-01", stoppedDay: nil)
        var saved: [FormEdit] = []
    }

    private struct Sheet: View {
        let opened: Opened, engine: HealthEngine
        var body: some View {
            SupplementSheet(row: opened.row, units: ["mg"], engine: engine) { opened.saved.append($0); return .saved() }
        }
    }

    func testADoseTypedWhileTheRowIsRenamedSavesUnderTheNewName_US80_AC29() async throws {
        let opened = Opened(), heard = try await Heard(Color.clear)
        defer { heard.stop() }
        try await heard.open(Sheet(opened: opened, engine: HealthEngine()), focused: false)
        try await heard.type("70", in: 0)
        opened.row = SupplementEntry(key: "magnesium", name: "Brand X", dose: nil, unit: "mg", startedDay: "2026-01-01", stoppedDay: nil)
        try await heard.type("5", in: 0)
        try await heard.tap(true)
        XCTAssertEqual(opened.saved, [.supplement(key: "magnesium", name: "Brand X", dose: 705, unit: "mg", stopped: false)])
    }
}
