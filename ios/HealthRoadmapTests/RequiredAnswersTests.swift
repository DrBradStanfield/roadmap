import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC60. Replay the engine's captured text with the types used by the generated doors.
final class RequiredAnswersTests: XCTestCase {
    private struct Capture: Decodable {
        let name: String
        let screenJson: String
        let historyJson: String
        let chatEditsJson: String
        let remindersJson: String
    }

    private func captures() throws -> [Capture] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "required-answers", withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(),
                       "19f57eb138f138e89d5559b9bf304312e5f321623af8d13aaaa11be1eebc8e42")
        let rows = try JSONDecoder().decode([Capture].self, from: data)
        XCTAssertEqual(rows.map(\.name), ["empty", "typical", "long", "conventional", "erased"])
        return rows
    }

    private func read<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(text.utf8))
    }

    func testScreen() throws {
        for row in try captures() {
            let screen = try read(ScreenAnswer.self, row.screenJson)
            XCTAssertEqual(screen.myData.unitSystem, row.name == "conventional" ? "conventional" : "si")
            XCTAssertFalse(screen.myData.vitals.isEmpty)
            switch screen.plan.state {
            case .needsDetails: XCTAssertTrue(["empty", "erased"].contains(row.name))
            case .planned(_, let sections):
                XCTAssertFalse(["empty", "erased"].contains(row.name))
                XCTAssertFalse(sections.isEmpty)
                XCTAssertEqual(screen.plan.usProducts != nil, row.name == "conventional")
            case .failed: XCTFail(row.name)
            }
        }
    }

    func testPlanFallbacksAndNewFieldKind() throws {
        let broken = try read(ScreenPlan.self, #"{"sections":[{}],"tiles":[]}"#)
        guard case .failed = broken.state else { return XCTFail("Unreadable cards") }
        let plain = try read(ScreenPlan.self, #"{"sections":[],"tiles":[{}],"topics":42,"screeningViews":null}"#)
        guard case .planned(let tiles, _) = plain.state else { return XCTFail("Readable cards") }
        XCTAssertTrue(tiles.isEmpty)
        XCTAssertNil(plain.topics)
        XCTAssertEqual(try read(FormField.self, #"{"kind":"later","extra":1}"#), .unknown("later"))
    }

    func testHistory() throws {
        let history = try captures().map { try read(MetricHistory.self, $0.historyJson) }
        XCTAssertEqual(history.map { $0.rows.count }, [0, 1, 730, 1, 0])
        XCTAssertEqual(history.map(\.unit), ["kg", "kg", "kg", "lbs", "kg"])
        XCTAssertEqual(history[2].rows.last?.id, "weight-729")
        XCTAssertTrue(try XCTUnwrap(history[1].rows.first).isActive)
    }

    func testChatReviewAndMedicationEdit() throws {
        let previews = try captures().map { try read(ChatEditsPreview.self, $0.chatEditsJson) }
        XCTAssertNil(previews[0].medications)
        XCTAssertNil(previews[0].review)
        XCTAssertNotNil(previews[1].medications?.undo)
        XCTAssertEqual(previews[2].review?.seen, .array([.array([.string("ldl:2026-10-21"), .null])]))
        XCTAssertNil(previews[3].review?.lines.first?.replaces)
        XCTAssertNotNil(previews[4].review?.refusal)
        XCTAssertEqual(previews[4].medications?.lines.count, 1)
    }

    func testReminders() throws {
        let lists = try captures().map { try read(PhoneReminders.self, $0.remindersJson) }
        XCTAssertEqual(lists.map(\.eraseEpoch), [0, 0, 0, 0, 1])
        XCTAssertNil(lists[0].firstSeen)
        XCTAssertEqual(lists[1].notifications.first?.hour, 9)
        XCTAssertEqual(lists[4].firstSeen, [:])
    }
}
