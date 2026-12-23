import XCTest
@testable import HealthRoadmap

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

    private func usStore() async throws -> RecordStore {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        try Data(contentsOf: url).write(to: folder.appending(path: "health-roadmap.json"))
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        if store.myData?.unitSystem != "conventional" { await XCTAssertSaved(await store.apply(.units("conventional"))) }
        return store
    }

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

    func testNoAddForASupplementAlreadyTaken_US06_AC29() async throws {
        let store = try await usStore()
        await XCTAssertSaved(await store.apply(.form(.customSupplement(name: "Taurine"))))
        let supplements = try XCTUnwrap(store.myData?.supplements)
        let taken = try XCTUnwrap(supplements.takenNames)
        let rows = { (search: String, taken: [String]) in
            AddSupplementSheet.rows(try store.engine.blocking { try $0.supplementSearch(search: search, choices: supplements.choices, taken: taken) },
                                    choices: supplements.choices)
        }
        XCTAssertEqual(try rows("taurine", taken), [])
        XCTAssertEqual(try rows("Beetroot", taken).last, .custom("Beetroot"))
        XCTAssertFalse(try rows("taurine", []).isEmpty)
    }

    func testAUSHeightShowsAsTheWebPrintsIt_US25_AC45() async throws {
        let store = try await usStore()
        await XCTAssertSaved(await store.apply(.feetInches(feet: 5, inches: 10)))
        let profile = try XCTUnwrap(store.myData?.profile)
        XCTAssertEqual(profile.heightText, "5'10\"")
        let parts = ValueRow.heightParts(try XCTUnwrap(profile.feetInches), text: profile.heightText)
        XCTAssertEqual(parts.map(\.0), ["5'10\""])
        XCTAssertEqual(parts.map(\.2), ["5 ft 10 in"])
        XCTAssertEqual(ValueRow.heightParts(try XCTUnwrap(profile.feetInches), text: nil).map(\.0), ["5 ft 10 in"])
        XCTAssertEqual(OnboardingSteps.summary(.height, profile: profile, weight: nil), "5'10\"")
        XCTAssertEqual(OnboardingSteps.spoken(.height, text: "5'10\"", profile: profile), "Height, 5 feet 10 inches")
    }
}
