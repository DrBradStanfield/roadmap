import CryptoKit
import XCTest
@testable import HealthRoadmap

final class ScreeningTestSheetTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let checkedCounts = ["transitions": 146, "starts": 6, "latestAndPast": 7, "lines": 6, "choices": 33]
    // Check the Swift against each changed row before updating this pin.
    static let tableSHA256 = "c16776f40e4928876b69a10e75326c79583f07a8ede379865668efa54f4d3d2f"

    private enum Unknown: Error { case name(String) }

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "screening-test-sheet-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    private func decode<T: Decodable>(_ type: T.Type, _ value: Any?) throws -> T {
        try JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: try XCTUnwrap(value)))
    }

    private func step(_ kind: String?, from: String? = nil) throws -> TestEntry.Step {
        switch kind {
        case "method": return .method
        case "month": return .month
        case "result": return .result
        case "saving": return .saving
        case "done": return .done
        case "removing": return .removing(from: try step(from))
        case let kind: throw Unknown.name("step \(kind ?? "nil")")
        }
    }

    private func entry(_ value: Any?) throws -> TestEntry {
        let json = try XCTUnwrap(value as? Row, "state")
        let s = try XCTUnwrap(json["step"] as? Row, "step")
        let d = try XCTUnwrap(json["draft"] as? [String: String], "draft")
        return TestEntry(step: try step(s["kind"] as? String, from: s["from"] as? String),
                         draft: TestDraft(method: d["method"] ?? "", month: d["month"] ?? "", result: d["result"] ?? ""),
                         message: json["message"] as? String)
    }

    private func landing(_ value: Any?) throws -> RecordStore.ApplyResult {
        let json = try XCTUnwrap(value as? Row, "landing")
        return json["ok"] as? Bool == true ? .saved() : .refused(message: try XCTUnwrap(json["message"] as? String), existingId: nil)
    }

    private func event(_ value: Any?) throws -> TestEntry.Event {
        let json = try XCTUnwrap(value as? Row, "event")
        switch json["kind"] as? String {
        case "method": return .method(try XCTUnwrap(json["value"] as? String))
        case "month": return .month(try XCTUnwrap(json["value"] as? String))
        case "monthDone": return .monthDone
        case "monthAgain": return .monthAgain
        case "result": return .result(try XCTUnwrap(json["value"] as? String))
        case "save": return .save
        case "remove": return .remove
        case "landed": return .landed(try landing(json["landing"]))
        case "removed": return .removed(try landing(json["landing"]))
        case let kind: throw Unknown.name("event \(kind ?? "nil")")
        }
    }

    // `phone` holds the expected state and facts where clients differ.
    private func checkFacts(_ got: TestEntry, _ row: Row, _ name: String) throws {
        let expected = (row["phone"] as? Row) ?? row
        XCTAssertEqual(got, try entry(expected["to"]), name)
        let shown = try XCTUnwrap(expected["shown"] as? String)
        XCTAssertEqual(got.shown, try step(shown), "shown: \(name)")
        XCTAssertEqual(got.busy, try XCTUnwrap(expected["busy"] as? Bool), "busy: \(name)")
        XCTAssertEqual(got.canSave, try XCTUnwrap(expected["canSave"] as? Bool), "canSave: \(name)")
    }

    private func methodRecord(_ count: Int) -> ScreeningRecord {
        let options = (0..<count).map { FormOption(value: "m\($0)", label: "M\($0)", disabled: nil) }
        let method = FormField.choice(key: "colorectal_method", label: "", options: options, value: "")
        return ScreeningRecord(group: FormGroup(id: "colorectal", title: "", notes: [], fields: [method]))
    }

    private func pairs(_ options: [FormOption]) -> [String] { options.map { "\($0.value)=\($0.label)" } }

    func testCurrentTestUsesTheHistoryWhenPresent_US77_AC30() {
        let method = FormField.choice(key: "colorectal_method", label: "", options: [], value: "fit_annual")
        let date = FormField.month(key: "colorectal_last_date", label: "", value: "2025-09-01", future: false, min: nil)
        let record = ScreeningRecord(group: FormGroup(id: "colorectal", title: "", notes: [], fields: [method, date]))
        let derived = ScreeningHistoryEntry(id: nil, method: "fit_annual", methodLabel: "", date: "2025-09",
                                            dateLabel: "", result: nil, resultLabel: nil, derived: true, current: true)
        XCTAssertEqual(record.sheet([derived]).latest, derived.test)
        XCTAssertTrue(record.sheet([derived]).others.isEmpty)
        var past = derived
        past.current = false
        XCTAssertNil(record.sheet([past]).latest)
        XCTAssertEqual(record.sheet([past]).others, record.fields)
        XCTAssertEqual(record.sheet(nil).latest, ScreeningTest(method: "fit_annual", date: "2025-09-01", result: ""))
        XCTAssertTrue(record.sheet(nil).others.isEmpty)
    }

    // History may be empty when the form's screening month is after the record's save stamp.
    func testAnEmptyHistoryReadsTheFormsTest_US77_AC30() {
        let method = FormField.choice(key: "colorectal_method", label: "", options: [], value: "fit_annual")
        let date = FormField.month(key: "colorectal_last_date", label: "", value: "2025-09-01", future: false, min: nil)
        let other = FormField.choice(key: "colorectal_followup", label: "", options: [], value: "")
        let record = ScreeningRecord(group: FormGroup(id: "colorectal", title: "", notes: [], fields: [method, date, other]))
        let sheet = record.sheet([])
        XCTAssertEqual(sheet.latest, ScreeningTest(method: "fit_annual", date: "2025-09-01", result: ""))
        XCTAssertTrue(sheet.past.isEmpty)
        XCTAssertEqual(sheet.others, [other], "the test's own questions sit in Latest, not below")
    }

    private func colorectalAfterAnAbnormalFIT(status: String, dated: String = "") -> ScreeningRecord {
        let answers = [FormOption(value: "", label: "Select...", disabled: nil), FormOption(value: "not_organized", label: "Not yet organized", disabled: nil),
                       FormOption(value: "scheduled", label: "Scheduled", disabled: nil), FormOption(value: "completed", label: "Completed", disabled: nil),
                       FormOption(value: "agreed_not_having", label: "Not having it (agreed with my doctor)", disabled: nil)]
        return ScreeningRecord(group: FormGroup(id: "colorectal", title: "Colorectal", notes: [], fields: [
            .choice(key: "colorectal_method", label: "", options: [], value: "fit_annual"),
            .month(key: "colorectal_last_date", label: "", value: "2026-08", future: false, min: nil),
            .choice(key: "colorectal_result", label: "Result", options: [], value: "abnormal"),
            .choice(key: "colorectal_followup_status", label: "Colonoscopy status", options: answers, value: status),
            .month(key: "colorectal_followup_date", label: "", value: dated, future: true, min: nil),
            .number(key: "colorectal_other", label: "", hint: "", value: ""),
        ]))
    }

    private func fit(current: Bool?) -> ScreeningHistoryEntry {
        ScreeningHistoryEntry(id: "a", method: "fit_annual", methodLabel: "", date: "2026-08", dateLabel: "",
                              result: "abnormal", resultLabel: "Abnormal", derived: false, current: current)
    }

    func testTheFollowUpQuestionsSitWithTheResult_US77_AC57() {
        let record = colorectalAfterAnAbnormalFIT(status: "")
        for history in [[fit(current: true)], [fit(current: nil)], []] {
            let sheet = record.sheet(history)
            XCTAssertNotNil(sheet.latest)
            XCTAssertEqual(sheet.followup.map(\.key), ["colorectal_followup_status", "colorectal_followup_date"])
            XCTAssertEqual(sheet.others.map(\.key), ["colorectal_other"], "asked once, not below the past tests as well")
        }
        let noCurrent = record.sheet([fit(current: false)])
        XCTAssertTrue(noCurrent.followup.isEmpty, "no latest test to sit under")
        XCTAssertEqual(noCurrent.others, record.fields)
    }

    func testTheRowRepeatsAFollowUpAnswerDatedFromTheTestOn_US77_AC57() {
        let month = ScreeningRecord.shortMonth("2026-08"), bare = "\(month) · Abnormal"
        let cases: [(status: String, dated: String, row: String, why: String)] = [
            ("", "", bare, "no answer"),
            ("scheduled", "2026-10", "\(bare) · colonoscopy scheduled", "after the test"),
            ("completed", "2026-08", "\(bare) · colonoscopy completed", "in the test's month"),
            ("completed", "2024-10", bare, "an earlier test's follow-up"),
            ("scheduled", "", bare, "no date, so it could be an earlier test's"),
            ("completed", "", bare, "no date, so it could be an earlier test's"),
            ("not_organized", "", bare, "never dated"),
            ("agreed_not_having", "", bare, "never dated"),
        ]
        for one in cases {
            let record = colorectalAfterAnAbnormalFIT(status: one.status, dated: one.dated)
            XCTAssertEqual(record.summary([fit(current: true)]), one.row, one.why)
            XCTAssertEqual(record.line(fit(current: true), dateFirst: true), bare, "a test's own line keeps to the test")
        }
    }

    func testEveryRowOfTheTable_US77_AC26() throws {
        let table = try table()
        for (section, count) in checkedCounts {
            XCTAssertEqual((table[section] as? [Any])?.count, count, "the table's \(section) changed: check the Swift against it, then update checkedCounts")
        }

        for row in try XCTUnwrap(table["transitions"] as? [Row]) {
            let name = row["name"] as? String ?? "?"
            try checkFacts(TestEntry.transition(try entry(row["from"]), try event(row["event"])), row, name)
        }

        for row in try XCTUnwrap(table["starts"] as? [Row]) {
            let name = row["name"] as? String ?? "?"
            if let start = row["start"] as? Row {
                let got = TestEntry.start(methods: try XCTUnwrap(start["methods"] as? [String]), month: try XCTUnwrap(start["month"] as? String))
                try checkFacts(got, row, name)
            } else {
                let edit = try XCTUnwrap(row["edit"] as? Row, name)
                let test = ScreeningTest(method: try XCTUnwrap(edit["method"] as? String), date: try XCTUnwrap(edit["date"] as? String),
                                         result: edit["result"] as? String ?? "")
                try checkFacts(TestEntry.editing(test), row, name)
            }
        }

        for row in try XCTUnwrap(table["latestAndPast"] as? [Row]) {
            let name = row["name"] as? String ?? "?"
            let entries = try decode([ScreeningHistoryEntry].self, row["entries"])
            let expected = (row["phone"] as? Row) ?? row
            let split = methodRecord(2).sheet(entries)
            XCTAssertEqual(split.latest, (expected["latest"] as? Int).map { entries[$0].test }, "latest: \(name)")
            XCTAssertEqual(split.past, try XCTUnwrap(expected["past"] as? [Int]).map { entries[$0] }, "past: \(name)")
        }

        for row in try XCTUnwrap(table["lines"] as? [Row]) {
            let name = row["name"] as? String ?? "?"
            let test = try decode(ScreeningHistoryEntry.self, row["entry"])
            let parts = try XCTUnwrap(((row["phone"] as? Row) ?? row)["parts"] as? [String])
            let expected = parts.map { $0 == test.date ? ScreeningRecord.shortMonth($0) : $0 }.joined(separator: " · ")
            let record = methodRecord(try XCTUnwrap(row["methodCount"] as? Int))
            XCTAssertEqual(record.line(test, dateFirst: try XCTUnwrap(row["dateFirst"] as? Bool)), expected, name)
        }

        let engineResults = try decode([String: [FormOption]].self, table["screeningResults"])
        let engineQuestions = try decode([String: String].self, table["screeningResultQuestions"])
        for row in try XCTUnwrap(table["choices"] as? [Row]) {
            let name = row["name"] as? String ?? "?"
            let screening = ScreeningRecord(group: try decode(FormGroup.self, row["group"]))
            guard let choices = ((row["phone"] as? Row) ?? row)["choices"] as? Row else {
                XCTAssertFalse(screening.recordsTests, "no test can be added: \(name)")
                continue
            }
            XCTAssertTrue(screening.recordsTests, name)
            XCTAssertEqual(pairs(screening.methods), pairs(try decode([FormOption].self, choices["methods"])), "methods: \(name)")
            let results = pairs(try decode([FormOption].self, choices["results"]))
            XCTAssertEqual(screening.resultOptions(engineResults).map(pairs), results, "results: \(name)")
            let fallback = screening.resultOptions([:])
            if screening.resultField != nil {
                XCTAssertEqual(fallback.map(pairs), results, "fallback, the form's own results: \(name)")
            } else {
                XCTAssertNil(fallback, "fallback before the form asks: \(name)")
            }
            XCTAssertEqual(screening.resultQuestion(engineQuestions), try XCTUnwrap(choices["resultQuestion"] as? String), "resultQuestion: \(name)")
        }
    }
}
