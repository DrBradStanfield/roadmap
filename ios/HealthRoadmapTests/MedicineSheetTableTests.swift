import CryptoKit
import SwiftUI
import XCTest
@testable import HealthRoadmap

final class MedicineSheetTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let checkedCounts = ["cases": 41, "openings": 11, "medicineChanges": 7]
    /// After regenerating the table, check the Swift against each changed row
    /// before updating this pin.
    static let tableSHA256 = "9bd6256ccd03aca75fdf157ab5c99fa99ddb9638aefe1b0c894393f2635eb26c"

    private enum Unknown: Error { case name(String) }

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "medicine-sheet-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    private func classRows() throws -> [String: MyData.MedicineRow] {
        let engine = try HealthEngine()
        let now = Date(timeIntervalSince1970: 1_792_972_800)
        var record = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: .gmt) }
        let outcome = try engine.blocking { [record, now] in try $0.apply(.profile(sex: "male", birthYear: 1970, height: 175), to: record, now: now, deviceId: "test") }
        record = try XCTUnwrap(outcome.record)
        let proposal = #"[{"kind":"medication","medicationKey":"metformin","drugName":"xr_1000","doseValue":null,"doseUnit":null}]"#
        let edits = try JSONDecoder().decode(OpaqueJSON.self, from: Data(proposal.utf8))
        let saved = try engine.blocking { [record, now, edits] in
            try $0.apply(.chatEdits(part: .medications, edits: edits, today: "2026-10-26"), to: record, now: now, deviceId: "test")
        }
        record = try XCTUnwrap(saved.record)
        let rows = try XCTUnwrap(try engine.blocking { [record, now] in try $0.myData(recordJSON: record, now: now, deviceId: "test") }.medicines?.value)
        return Dictionary(uniqueKeysWithValues: rows.map { ($0.key, $0) })
    }

    private func status(_ name: Any?) throws -> MyData.MedicineStatus {
        guard let name = name as? String, let status = MyData.MedicineStatus(rawValue: name) else { throw Unknown.name("status \(String(describing: name))") }
        return status
    }

    private func answers(_ value: Any?) throws -> MedicineSheet.Answers {
        let held = try XCTUnwrap(value as? Row, "held answers")
        var answers = MedicineSheet.Answers(status: try status(held["status"]), drug: held["drug"] as? String)
        switch held["dose"] {
        case is NSNull, nil: break
        case let dose as Row:
            switch dose["kind"] as? String {
            case "listed": answers.dose = .listed(try XCTUnwrap(dose["mg"] as? Double, "mg"))
            case "held": answers.dose = .held(try XCTUnwrap(dose["mg"] as? Double, "mg"))
            case "typed": answers.dose = .typed; answers.typed = try XCTUnwrap(dose["text"] as? String, "text")
            case "notSure": answers.dose = .notSure
            case let kind: throw Unknown.name("dose \(kind ?? "nil")")
            }
        case let dose: throw Unknown.name("dose \(String(describing: dose))")
        }
        return answers
    }

    private func edit(_ value: Any?) throws -> FormEdit? {
        guard let answer = value as? Row else { return nil }
        return .medicine(key: try XCTUnwrap(answer["key"] as? String), status: try status(answer["status"]).rawValue,
                         drug: answer["drug"] as? String, dose: answer["dose"] as? Double)
    }

    private func answer(_ row: MyData.MedicineRow, _ held: MedicineSheet.Answers) -> FormEdit? {
        MedicineSheet.answer(row: row, status: held.status, choice: MedicineSheet.choice(row: row, drug: held.drug), dose: held.dose, typed: held.typed)
    }

    private func holding(_ row: MyData.MedicineRow, _ record: Any?) throws -> MyData.MedicineRow {
        let record = try XCTUnwrap(record as? Row, "record")
        return MyData.MedicineRow(key: row.key, topic: row.topic, label: row.label,
                                  status: record["status"] is NSNull ? nil : try status(record["status"]), summary: nil,
                                  drug: record["drug"] as? String, dose: record["dose"] as? Double, choices: row.choices, typedDose: row.typedDose)
    }

    func testEveryRowOfTheTable_US77() throws {
        let table = try table()
        let rows = try classRows()
        for (section, count) in checkedCounts {
            XCTAssertEqual((table[section] as? [Any])?.count, count, "the table's \(section) changed: check the Swift against it, then update checkedCounts")
        }
        func row(_ entry: Row) throws -> MyData.MedicineRow {
            let key = try XCTUnwrap(entry["key"] as? String)
            return try XCTUnwrap(rows[key], "the engine has no class \(key)")
        }

        for entry in try XCTUnwrap(table["cases"] as? [Row]) {
            let name = entry["name"] as? String ?? "?"
            let row = try row(entry), held = try answers(entry["held"])
            let choice = MedicineSheet.choice(row: row, drug: held.drug)
            XCTAssertEqual(choice?.value, entry["choice"] as? String, "choice: \(name)")
            let layout = try XCTUnwrap(entry["layout"] as? Row)
            let words: MedicineSheet.WordsPlace? = switch layout["words"] as? String {
            case "status": .status
            case "medicine": .medicine
            case "dose": .dose
            case let place: throw Unknown.name("words \(place ?? "nil")")
            }
            let expected = MedicineSheet.Layout(medicine: try XCTUnwrap(layout["medicine"] as? Bool), dose: try XCTUnwrap(layout["dose"] as? Bool), words: words)
            XCTAssertEqual(MedicineSheet.layout(status: held.status, row: row, choice: choice, dose: held.dose), expected, "layout: \(name)")
            XCTAssertEqual(MedicineSheet.needsDose(row: row, choice: choice), try XCTUnwrap(entry["needsDose"] as? Bool), "needsDose: \(name)")
            XCTAssertEqual(answer(row, held), try edit(entry["answer"]), "answer: \(name)")
        }

        for entry in try XCTUnwrap(table["openings"] as? [Row]) {
            let name = entry["name"] as? String ?? "?"
            let row = try holding(try row(entry), entry["record"])
            let opened = MedicineSheet.start(row)
            XCTAssertEqual(opened, try answers(entry["held"]), "opens: \(name)")
            XCTAssertEqual(answer(row, opened), try edit(entry["answer"]), "answer on opening: \(name)")
        }

        for entry in try XCTUnwrap(table["medicineChanges"] as? [Row]) {
            let name = entry["name"] as? String ?? "?"
            let row = try row(entry), drug = try XCTUnwrap(entry["drug"] as? String)
            var next = try answers(entry["held"])
            next.drug = drug
            next.dose = MedicineSheet.dose(next.dose, afterPicking: drug, row: row)
            XCTAssertEqual(next, try answers(entry["next"]), "a new medicine: \(name)")
        }
    }

    /// Keep an unlisted dose or a dose in a unit other than mg until a new choice.
    func testHeldDoses_US79_AC35() throws {
        let rows = try classRows()
        let entries = try XCTUnwrap(try table()["heldDoses"] as? [Row])
        XCTAssertEqual(entries.count, 6, "the table's heldDoses changed: check the Swift against it, then update this count")
        for entry in entries {
            let base = try XCTUnwrap(rows[try XCTUnwrap(entry["key"] as? String)])
            var row = try holding(base, ["status": "taking", "drug": entry["drug"], "dose": entry["dose"]] as Row)
            row.doseUnit = entry["doseUnit"] as? String
            let name = "\(row.key) \(row.dose ?? 0) \(row.doseUnit ?? "mg")"

            let opened = MedicineSheet.start(row)
            XCTAssertEqual(opened, try answers(entry["held"]), "opens: \(name)")
            XCTAssertEqual(entry["onOpen"] as? String, "unchanged", name)
            XCTAssertTrue(MedicineSheet.unchanged(status: opened.status, dose: opened.dose), "unchanged: \(name)")
            XCTAssertNil(answer(row, opened), "an unchanged Save sends nothing: \(name)")
            let layout = MedicineSheet.layout(status: .taking, row: row, choice: MedicineSheet.choice(row: row, drug: row.drug), dose: opened.dose)
            XCTAssertEqual(layout, .init(medicine: row.choices.count > 1, dose: true, words: .dose), "layout: \(name)")
            XCTAssertFalse(MedicineSheet.unchanged(status: .notTaking, dose: opened.dose), name)
            var left = opened
            left.status = .notTaking
            XCTAssertEqual(answer(row, left), .medicine(key: row.key, status: "notTaking", drug: nil, dose: nil), "not taking: \(name)")

            XCTAssertEqual(MedicineSheet.dose(opened.dose, afterPicking: opened.drug, row: row), opened.dose, "the same medicine: \(name)")
            var next = opened
            next.drug = entry["change"] as? String ?? opened.drug
            next.dose = MedicineSheet.dose(opened.dose, afterPicking: next.drug, row: row)
            XCTAssertEqual(next, try answers(entry["next"]), "next: \(name)")
            if next.dose == nil {
                XCTAssertFalse(MedicineSheet.unchanged(status: next.status, dose: next.dose), "Save waits: \(name)")
                XCTAssertNil(answer(row, next), "Save waits: \(name)")
            }
            guard let listed = entry["listed"] as? Double else { continue }
            next.dose = .listed(listed)
            XCTAssertFalse(MedicineSheet.unchanged(status: next.status, dose: next.dose), "a dose picked: \(name)")
            XCTAssertEqual(answer(row, next), try edit(entry["answer"]), "a dose picked: \(name)")
        }
    }

    func testWhatSaveDoes_US79_AC29a() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "medicine-sheet-save-cases", withExtension: "json"))
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: try Data(contentsOf: url)) as? Row)
        let entries = try XCTUnwrap(table["cases"] as? [Row]), rows = try classRows(), engine = try HealthEngine()
        XCTAssertGreaterThan(entries.count, 20)
        for entry in entries {
            let name = entry["name"] as? String ?? "?"
            var row = try holding(try XCTUnwrap(rows[try XCTUnwrap(entry["key"] as? String)]), entry["record"])
            row.doseUnit = (entry["record"] as? Row)?["doseUnit"] as? String
            let held = try answers(entry["held"])
            if let opens = entry["opens"] { XCTAssertEqual(MedicineSheet.start(row), try answers(opens), "opens: \(name)") }
            let save = { [row] in try engine.blocking { try $0.medicineSave(row: row, held: held) } }
            switch entry["kind"] as? String {
            case "close": XCTAssertNil(try save(), name)
            case "write": XCTAssertEqual(try save(), try edit(entry["answer"]), name)
            case "wait":
                XCTAssertThrowsError(try save(), name)
                XCTAssertNil(answer(row, held), "Save is off: \(name)")
            case let kind: throw Unknown.name("kind \(kind ?? "nil")")
            }
        }
    }

    /// The text this phone fills a typed dose with reads back as the dose, or leaves Save off.
    func testAnUntouchedTypedDoseIsNotWritten_US79_AC29a() throws {
        let base = try XCTUnwrap(try classRows()["statin"]), engine = try HealthEngine()
        for dose in [15, 0.1, 0.0001, 2.55, 12000, 12000.5, 99999.99] {
            let row = try holding(base, ["status": "taking", "drug": "atorvastatin", "dose": dose] as Row)
            XCTAssertNil(try engine.blocking { try $0.medicineSave(row: row, held: MedicineSheet.start(row)) }, "\(dose)")
        }
        for dose in [0.00005, 1e16] {
            let row = try holding(base, ["status": "taking", "drug": "atorvastatin", "dose": dose] as Row)
            XCTAssertNil(answer(row, MedicineSheet.start(row)), "Save is off: \(dose)")
        }
    }

    func testAnEngineWithoutTheDoorSavesNothing_US79_AC29a() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let strip = "HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.medicineSheetSaveJson; return o; })(HealthEngine);"
        let older = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + strip, sourceURL: nil)
        let row = try holding(try XCTUnwrap(try classRows()["statin"]), ["status": "taking", "drug": "atorvastatin", "dose": 10] as Row)
        XCTAssertThrowsError(try older.blocking { try $0.medicineSave(row: row, held: MedicineSheet.start(row)) }) { error in
            XCTAssertEqual(RecordStore.ApplyResult(refusal: error), .refused(message: "Something went wrong inside the app.", existingId: nil))
        }
    }

    func testARowWithNoUnitReadsAsMg_US79_AC35() throws {
        let row = try JSONDecoder().decode(MyData.MedicineRow.self, from: Data(#"""
        {"key":"ezetimibe","topic":"cholesterol","label":"Ezetimibe","status":"taking","drug":"ezetimibe","dose":10,
        "choices":[{"value":"ezetimibe","label":"Ezetimibe","doses":[10]}],"typedDose":false}
        """#.utf8))
        XCTAssertNil(row.doseUnit)
        XCTAssertEqual(MedicineSheet.start(row).dose, .listed(10))
    }

    @MainActor
    func testShootAHeldDose_US79_AC35() async throws {
        guard let folder = ProcessInfo.processInfo.environment["MEDICINE_SHOTS"] else {
            throw XCTSkip("Set TEST_RUNNER_MEDICINE_SHOTS=<folder> to write the design shots.")
        }
        for (key, drug, dose) in [("pcsk9i", "yes", 140.0), ("bempedoic_acid", "bempedoic_acid", 90)] {
            let row = try holding(try XCTUnwrap(try classRows()[key]), ["status": "taking", "drug": drug, "dose": dose] as Row)
            let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene))
            window.frame = CGRect(x: 0, y: 0, width: 375, height: 812)
            window.rootViewController = UIHostingController(rootView: MedicineSheet(row: row, engine: try HealthEngine()) { _ in .saved() })
            window.isHidden = false
            defer { window.isHidden = true }
            try await Task.sleep(for: .seconds(2))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: folder).appending(path: "held-\(key).png"))
        }
    }
}
