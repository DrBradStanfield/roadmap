import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-77 (with AC19): the phone's medicine sheet (`MedicineSheet`) answers every row of the table health-core
/// states its rules in (packages/health-core/src/__fixtures__/medicine-sheet-cases.json, made by
/// medicine-sheet-cases.test.ts from record-medicine-sheet.ts and copied here by ios/scripts/build-engine.mjs):
/// `cases` against `choice`, `layout`, `needsDose` and `answer`; `openings` against `start`, then `answer`;
/// `medicineChanges` against the medicine-change rule. The class rows are the bundled engine's, for a record with
/// Metformin held. An unknown name fails, and so do row counts and a table hash other than the ones checked here, so a
/// changed table never passes unread; medicine-sheet-cases.test.ts checks the same hash in CI. Whether the record
/// write takes each answer (`written`) is the engine's, checked there, not here.
final class MedicineSheetTableTests: XCTestCase {
    private typealias Row = [String: Any]
    /// Rows of each section this replay was checked against; a table with more or fewer fails.
    private let checkedCounts = ["cases": 41, "openings": 11, "medicineChanges": 7]
    /// SHA-256 of the table file's bytes this replay was checked against. After a regenerated table,
    /// check the Swift against each changed row, then update this pin.
    static let tableSHA256 = "bf1cab250c59e45274c92b7470630794f79a4d8cd0ef88e2a9fe967f8c02aa60"

    private enum Unknown: Error { case name(String) }

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "medicine-sheet-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    /// The engine's class rows for a record that holds Metformin, by key.
    private func classRows() throws -> [String: MyData.MedicineRow] {
        let engine = try HealthEngine()
        let now = Date(timeIntervalSince1970: 1_792_972_800) // 2026-10-26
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

    /// The table's held answers as the sheet's: a listed strength, a typed dose with its text, "Not sure", or none.
    private func answers(_ value: Any?) throws -> MedicineSheet.Answers {
        let held = try XCTUnwrap(value as? Row, "held answers")
        var answers = MedicineSheet.Answers(status: try status(held["status"]), drug: held["drug"] as? String)
        switch held["dose"] {
        case is NSNull, nil: break
        case let dose as Row:
            switch dose["kind"] as? String {
            case "listed": answers.dose = .listed(try XCTUnwrap(dose["mg"] as? Double, "mg"))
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

    /// A class row as the record holds `record`'s status, medicine and dose.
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
            XCTAssertEqual(MedicineSheet.layout(status: held.status, row: row, choice: choice), expected, "layout: \(name)")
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
            next.dose = MedicineSheet.dose(next.dose, afterPicking: MedicineSheet.choice(row: row, drug: drug))
            XCTAssertEqual(next, try answers(entry["next"]), "a new medicine: \(name)")
        }
    }
}
