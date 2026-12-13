import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-25 AC64. Replay the engine's captured text with the types used by the generated doors.
final class RequiredAnswersTests: XCTestCase {
    private struct Capture: Decodable {
        let name: String
        let aboutPageFor: String
        let screenJson: String
        let historyJson: String
        let chatEditsJson: String
        let remindersJson: String
    }

    private func captures() throws -> [Capture] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "required-answers", withExtension: "json"))
        let data = try Data(contentsOf: url)
        XCTAssertEqual(SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(),
                       "d0d94d2b91673b6f864649d8696e519efe873565b13873d8124817fb591ff19e")
        let rows = try JSONDecoder().decode([Capture].self, from: data)
        XCTAssertEqual(rows.map(\.name), ["empty", "typical", "long", "conventional", "erased", "full", "pressure", "labs", "waist"])
        return rows
    }

    private func read<T: Decodable>(_ type: T.Type, _ text: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(text.utf8))
    }

    func testAboutPageFor() throws {
        let links = try captures().map { try read(LibraryLink?.self, $0.aboutPageFor) }
        XCTAssertNil(links[0])
        XCTAssertEqual(links[1], LibraryLink(id: "cholesterol-apob", title: "Cholesterol and ApoB"))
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
        let full = try read(ScreenAnswer.self, try XCTUnwrap(captures().first { $0.name == "full" }).screenJson).myData
        XCTAssertEqual(full.profile.alcohol?.value, .drinks)
        XCTAssertNotNil(full.egfr?.value?.previous)
        XCTAssertNotNil(full.psa.latest)
        XCTAssertEqual(full.supplements.active.count, 1)
        XCTAssertNotNil(full.supplements.stopped.first?.stoppedDay)
        XCTAssertEqual(full.screeningHistory?.value?["colorectal"]?.count, 1)
        let shelf = try XCTUnwrap(full.documents?.value)
        XCTAssertEqual(shelf.scans.map(\.id), ["scan-1"])
        XCTAssertEqual(shelf.others.map(\.id), ["letter-1"])
        XCTAssertEqual(shelf.scans[0].blocks?.blocks?.count, 7)
        XCTAssertNotNil(shelf.scans[0].original)
        XCTAssertNotNil(full.unreadableNote)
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

    func testTwoUnknownFieldsOfOneKindKeepDistinctIds() throws {
        let fields = try read([FormField].self, #"[{"kind":"toggle","key":"a"},{"kind":"toggle","key":"b"},{"kind":"number","key":"toggle","label":"N","value":""}]"#)
        XCTAssertEqual(fields.identified.map(\.id), ["other:toggle:0", "other:toggle:1", "toggle"])
    }

    func testHistory() throws {
        let history = try captures().map { try read(MetricHistory.self, $0.historyJson) }
        XCTAssertEqual(history.map { $0.rows.count }, [0, 1, 730, 1, 0, 3, 3, 3, 2])
        XCTAssertEqual(history.map(\.unit), ["kg", "kg", "kg", "lbs", "kg", "mmol/L", "mmHg", "µg/L", ""])
        XCTAssertEqual(history[2].rows.last?.id, "weight-729")
        XCTAssertTrue(try XCTUnwrap(history[1].rows.first).isActive)
        XCTAssertEqual(history[5].medicationMarkers.map(\.id), ["statin-start"])
        XCTAssertEqual(history[5].rows.first { $0.id == "ldl-limit" }?.bound, 1)
        XCTAssertTrue(history[6].rows.contains { $0.systolicLimit != nil && $0.diastolicLimit != nil && $0.pairIds?.count == 2 })
        XCTAssertNotNil(history[7].unitsNote)
        XCTAssertNotNil(history[7].rows.first?.unit)
        XCTAssertNotNil(history[8].trend)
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
        XCTAssertNotNil(previews[5].review?.lines.first?.replaces)
        XCTAssertNotNil(previews[6].medications?.refusal)
        XCTAssertEqual(previews[6].medications?.lines.count, 0)
    }

    func testReminders() throws {
        let lists = try captures().map { try read(PhoneReminders.self, $0.remindersJson) }
        XCTAssertEqual(lists.map(\.eraseEpoch), [0, 0, 0, 0, 1, 0, 0, 0, 0])
        XCTAssertNil(lists[0].firstSeen)
        XCTAssertEqual(lists[1].notifications.first?.hour, 9)
        XCTAssertEqual(lists[4].firstSeen, [:])
    }
}
