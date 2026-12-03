import XCTest
@testable import HealthRoadmap

/// US-25 AC41 (lead H413): when a correction's sheet closes on Show All Data, VoiceOver lands
/// on the corrected row: the active row that now holds the value's day, or the value itself
/// when nothing was saved. Run against the real engine's history, before and after a save.
@MainActor
final class CorrectionFocusTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Correction Focus \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        UnitChoices().save()
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    func testFocusLandsOnTheCorrectedRow_US25_AC41() async throws {
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-19")))
        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 79, day: "2026-10-20")))
        let beforeRead = await store.chart(for: "weight")?.history
        let before = try XCTUnwrap(beforeRead)
        let tapped = try XCTUnwrap(before.rows.first { $0.day == "2026-10-19" })

        // Closed with nothing saved: back on the row that was tapped.
        XCTAssertEqual(MetricDetailView.focusAfterCorrection(of: tapped, in: before), tapped.id)

        await XCTAssertSaved(await store.apply(.correct(id: tapped.id, value: 82)))
        let afterRead = await store.chart(for: "weight")?.history
        let after = try XCTUnwrap(afterRead)
        let focus = try XCTUnwrap(MetricDetailView.focusAfterCorrection(of: tapped, in: after))
        let landed = try XCTUnwrap(after.rows.first { $0.id == focus })
        XCTAssertEqual(landed.value, "82.0", "the corrected value, not the other day's")
        XCTAssertTrue(landed.isActive && landed.correction)
        XCTAssertNotEqual(focus, tapped.id, "not the row kept as a mistake")
    }

    func testNoHistoryNoFocus_US25_AC41() throws {
        let value = MetricHistory.Row(id: "a", value: "80.0", day: "2026-10-19", status: "active", current: true, correction: false)
        XCTAssertNil(MetricDetailView.focusAfterCorrection(of: value, in: nil))
    }
}
