import XCTest
@testable import HealthRoadmap

/// Brad's ruling 2026-12-04: where the iPhone and the web said different things, the iPhone shows
/// the web's words, sent by the engine from health-core. Each test reads what the screen draws.
@MainActor
final class WebWordsTests: XCTestCase {
    private var folder: URL!
    private let today = DayText.iso(.now)

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Web Words \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    /// The sample record, in US units.
    private func usStore() async throws -> RecordStore {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        try Data(contentsOf: url).write(to: folder.appending(path: "health-roadmap.json"))
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        if store.myData?.unitSystem != "conventional" { await XCTAssertSaved(await store.apply(.units("conventional"))) }
        return store
    }

    /// US-25 AC44: a weight typed past its range on a US phone is refused in the web's words, in lbs.
    func testAnOutOfRangeValueReadsAsTheWebSaysIt_US25_AC44() async throws {
        let store = try await usStore()
        guard case .refused(let words, _) = await store.apply(.add(metric: "weight", value: 900, day: today)) else {
            return XCTFail("900 lbs must be refused")
        }
        XCTAssertEqual(words, "Max 661 lbs")
        guard case .refused(let low, _) = await store.apply(.add(metric: "waist", value: 8, day: today)) else {
            return XCTFail("8 in must be refused")
        }
        XCTAssertEqual(low, "Min 16 in")
    }

    /// US-06 AC29: a typed name that is a supplement already taken offers no Add; another name does.
    func testNoAddForASupplementAlreadyTaken_US06_AC29() async throws {
        let store = try await usStore()
        await XCTAssertSaved(await store.apply(.form(.customSupplement(name: "Taurine"))))
        let supplements = try XCTUnwrap(store.myData?.supplements)
        let taken = try XCTUnwrap(supplements.takenNames)
        XCTAssertFalse(AddSupplementSheet.canAdd("taurine", choices: supplements.choices, taken: taken))
        XCTAssertTrue(AddSupplementSheet.canAdd("Glycine", choices: supplements.choices, taken: taken))
        // With no list from the engine, Add shows as before.
        XCTAssertTrue(AddSupplementSheet.canAdd("taurine", choices: supplements.choices, taken: []))
    }
}
