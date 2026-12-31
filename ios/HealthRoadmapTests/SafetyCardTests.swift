import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-73 AC31: the safety cards at the top of My health, from the bundled engine to the view.
@MainActor
final class SafetyCardTests: XCTestCase {
    private var folder: URL!
    private let today = DayText.iso(.now)

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Safety \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    private func record(_ change: (inout [String: Any]) -> Void = { _ in }) throws -> String {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let rows = record["measurements"] as? [[String: Any]] ?? []
        record["measurements"] = rows.filter { !($0["metricType"] as? String ?? "").hasSuffix("_bp") }
        change(&record)
        return String(decoding: try JSONSerialization.data(withJSONObject: record), as: UTF8.self)
    }

    private func set(_ systolic: Double, _ diastolic: Double, in record: inout [String: Any]) {
        let half = { (id: String, metric: String, value: Double) -> [String: Any] in
            ["id": id, "metricType": metric, "value": value, "recordedAt": self.today, "createdAt": "\(self.today)T08:00:00Z",
             "source": "manual", "status": "active", "correctsId": NSNull(), "externalId": NSNull()]
        }
        record["measurements"] = (record["measurements"] as? [[String: Any]] ?? []) + [half("s1", "systolic_bp", systolic), half("d1", "diastolic_bp", diastolic)]
    }

    private func bleeds(_ record: inout [String: Any]) {
        var person = record["profile"] as? [String: Any] ?? [:]
        person["sex"] = "female"
        person["birthYear"] = Calendar.current.component(.year, from: .now) - 60
        record["profile"] = person
        var answers = record["screenings"] as? [String: Any] ?? [:]
        answers["endometrialAbnormalBleeding"] = "yes_need_to_report"
        record["screenings"] = answers
    }

    private func drawn(_ json: String) throws -> HealthEngine.Drawn {
        try HealthEngine().blocking { try $0.screen(recordJSON: json, now: .now, deviceId: "test") }
    }

    func testTheEnginesCardsReachTheScreen_US73_AC31() throws {
        XCTAssertEqual(try drawn(record()).alerts.map(\.id), [])
        XCTAssertEqual(try drawn(record { set(179, 119, in: &$0) }).alerts.map(\.id), [])
        XCTAssertEqual(try drawn(record { set(180, 70, in: &$0) }).alerts.map(\.id), ["bp-crisis"])
        XCTAssertEqual(try drawn(record { bleeds(&$0) }).alerts.map(\.id), ["screening-endometrial-bleeding"])

        let both = try drawn(record { set(186, 122, in: &$0); bleeds(&$0) })
        XCTAssertEqual(both.alerts.map(\.id), ["bp-crisis", "screening-endometrial-bleeding"])
        XCTAssertTrue(both.alerts.first?.readingDate?.hasPrefix("Reading from ") == true)
        XCTAssertNil(both.alerts.last?.readingDate)
        XCTAssertEqual(both.alerts.map(\.priority), ["urgent", "urgent"])
        XCTAssertTrue(both.alerts.allSatisfy(\.hasEvidence))
    }

    func testACardShowsWithNoPlan_US73_AC31() throws {
        let shown = try drawn(record {
            set(186, 122, in: &$0)
            var person = $0["profile"] as? [String: Any] ?? [:]
            person.removeValue(forKey: "heightCm")
            $0["profile"] = person
        })
        guard case .needsDetails = shown.plan else { return XCTFail("no height makes no plan") }
        XCTAssertEqual(shown.alerts.map(\.id), ["bp-crisis"])
    }

    func testACorrectedReadingClearsTheCard_US73_AC31() async throws {
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.bloodPressure(systolic: 186, diastolic: 80, day: today, replace: false)))
        XCTAssertEqual(store.alerts.map(\.id), ["bp-crisis"])
        let history = try await store.engine.history(recordJSON: store.recordJSON, metric: "systolic_bp", now: .now, deviceId: "test")
        let id = try XCTUnwrap(history.rows.first?.id)
        await XCTAssertSaved(await store.apply(.correct(id: id, value: 126)))
        XCTAssertEqual(store.alerts.map(\.id), [])
    }

    func testTheCardGrowsWithItsText_US73_AC31() throws {
        let card = try XCTUnwrap(try drawn(record { set(186, 122, in: &$0) }).alerts.first)
        let height = { (size: DynamicTypeSize) in
            UIHostingController(rootView: SafetyCard(card: card).dynamicTypeSize(size)).sizeThatFits(in: CGSize(width: 361, height: CGFloat.greatestFiniteMagnitude)).height
        }
        XCTAssertGreaterThan(height(.large), 120, "the words show without a tap")
        XCTAssertGreaterThan(height(.accessibility5), height(.large) * 2)
    }
}
