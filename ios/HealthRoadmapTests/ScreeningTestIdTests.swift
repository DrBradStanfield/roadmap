import XCTest
@testable import HealthRoadmap

/// US-77 AC22: a test in the screening sheet is the engine's history row, named by its id. Two rows with the same
/// method, month and result (two phones that each recorded the test, merged) are two tests: Edit and Remove change
/// the one tapped, never the first that looks the same.
@MainActor
final class ScreeningTestIdTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Screening Test Id \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
    }

    /// A store whose record holds two active colorectal rows alike in every value, as a merge can leave them.
    private func twins() async throws -> RecordStore {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1970, birthMonth: 3, height: 165)))
        await XCTAssertSaved(await store.apply(.screeningTest(screening: "colorectal", method: "fit_annual", date: "2025-09", result: "normal")))
        await XCTAssertSaved(await store.apply(.screeningTest(screening: "colorectal", method: "fit_annual", date: "2024-09", result: "normal")))
        let file = RecordStore.file(in: folder)
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let rows = try XCTUnwrap(record["screeningHistory"] as? [[String: Any]])
        record["screeningHistory"] = rows.map { row in
            var row = row
            if row["date"] as? String == "2024-09" { row["date"] = "2025-09" }
            return row
        }
        try JSONSerialization.data(withJSONObject: record).write(to: file)
        let reopened = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let entries = Self.entries(reopened)
        XCTAssertEqual(entries.count, 2)
        XCTAssertEqual(Set(entries.map { "\($0.method) \($0.date) \($0.result ?? "")" }).count, 1, "the two rows look the same")
        return reopened
    }

    private static func entries(_ store: RecordStore) -> [ScreeningHistoryEntry] {
        store.myData?.screeningHistory?.value?["colorectal"] ?? []
    }

    func testRemoveTakesBackTheTestTapped_US77_AC22() async throws {
        let store = try await twins()
        let entries = Self.entries(store)
        let (latest, past) = entries.latestAndPast
        XCTAssertNotNil(latest)
        XCTAssertEqual(past.count, 1, "the twin is listed under Past tests")
        let screening = try XCTUnwrap(ScreeningRecord.find("colorectal", in: store.myData))
        let tests = ScreeningTests.history(store: store, saved: { $0 })
        let tapped = try XCTUnwrap(past.first?.test)
        // The entry under Latest test (the one latestAndPast took), told apart by its place, not its values.
        let kept = try XCTUnwrap(entries.first { $0.current == true } ?? entries.first)

        await XCTAssertSaved(await tests.retract(screening, tapped))
        XCTAssertEqual(Self.entries(store).map(\.id), [kept.id], "the tapped test went; the one under Latest test stayed")
    }

    func testEditCorrectsTheTestTapped_US77_AC22() async throws {
        let store = try await twins()
        let entries = Self.entries(store)
        let (_, past) = entries.latestAndPast
        let screening = try XCTUnwrap(ScreeningRecord.find("colorectal", in: store.myData))
        let tests = ScreeningTests.history(store: store, saved: { $0 })
        let tapped = try XCTUnwrap(past.first?.test)
        // The entry under Latest test (the one latestAndPast took), told apart by its place, not its values.
        let kept = try XCTUnwrap(entries.first { $0.current == true } ?? entries.first)

        await XCTAssertSaved(await tests.correct(screening, tapped, ScreeningTest(method: "fit_annual", date: "2023-09", result: "normal")))
        let after = Self.entries(store)
        XCTAssertTrue(after.contains { $0.id == kept.id }, "the test under Latest test is untouched")
        XCTAssertEqual(after.filter { $0.id != kept.id }.map(\.date), ["2023-09"], "the tapped test moved to its new month")
    }
}
