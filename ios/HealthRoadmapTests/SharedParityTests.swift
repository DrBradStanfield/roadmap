import XCTest
@testable import HealthRoadmap

/// US-77 AC48, US-73 AC23, US-06 AC36: My health draws what health-core decides, read from the bundled engine's screen
/// answer and its search door. Each field is read present, absent (an engine without it: the neutral path, never a
/// copy of the rule) and wrong-typed (nil, the rest of the answer still reads); and the page follows the field, not
/// a rule of its own, so an answer changed in the test changes what is drawn. Synthetic records.
@MainActor
final class SharedParityTests: XCTestCase {
    /// The screen answer's `myData` as sent, for the sample made a man or woman born in 1970 with a PSA saved or not, and
    /// the prostate question answered `prostate` (nil: unanswered).
    private func screenMyData(sex: String, psa: Bool, prostate: String? = nil) throws -> [String: Any] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        var profile = try XCTUnwrap(record["profile"] as? [String: Any])
        profile["sex"] = sex
        profile["birthYear"] = 1970
        record["profile"] = profile
        if let prostate {
            var screenings = record["screenings"] as? [String: Any] ?? [:]
            screenings["prostateDiscussion"] = prostate
            record["screenings"] = screenings
        }
        if psa {
            record["measurements"] = (record["measurements"] as? [[String: Any]] ?? []) + [[
                "id": "psa-1", "metricType": "psa", "value": 1.2, "recordedAt": "2026-05-12", "createdAt": "2026-05-12T08:00:00Z",
                "source": "manual", "status": "active", "correctsId": NSNull(), "externalId": NSNull(),
            ]]
        }
        let json = String(decoding: try JSONSerialization.data(withJSONObject: record), as: UTF8.self)
        let raw = try HealthEngine().blocking { try $0.call("screenJson", [json, Date.now.formatted(HealthEngine.iso), "test", "{}"]) }
        return try XCTUnwrap((JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])?["myData"] as? [String: Any])
    }

    private func decoded(_ myData: [String: Any]) throws -> MyData {
        try JSONDecoder().decode(MyData.self, from: JSONSerialization.data(withJSONObject: myData))
    }

    private func page(_ data: MyData) -> HealthPage { HealthPage(data: data, plan: nil, layout: nil, whtr: nil) }

    private func listsPSA(_ data: MyData) -> Bool { page(data).bloodTests.contains { $0.metric == "psa" } }

    /// `myData` with its plan rows' `listsPsa` set to `value`, or left out for nil.
    private func withListsPsa(_ raw: [String: Any], _ value: Any?) throws -> [String: Any] {
        var raw = raw
        var rows = try XCTUnwrap(raw["planRows"] as? [String: Any])
        rows["listsPsa"] = value
        raw["planRows"] = rows
        return raw
    }

    private func offersPSA(_ data: MyData) -> Bool { AddBloodTestSheet.held(data).contains { $0.metric == "psa" } }

    /// US-77 AC48: Blood tests lists a saved PSA where the engine's `planRows.listsPsa` says so (unless the screening
    /// section shows its field), and the add sheet offers PSA where `offersPsa` says so.
    func testBloodTestsListASavedPSAWhereTheEngineSays_US77_AC48() throws {
        let woman = try screenMyData(sex: "female", psa: true)
        XCTAssertEqual(try decoded(woman).planRows?.value?.listsPsa?.value, true)
        XCTAssertTrue(listsPSA(try decoded(woman)), "no screening question holds the PSA field for a woman: her PSA is a plain row")
        XCTAssertTrue(offersPSA(try decoded(woman)))
        let man = try screenMyData(sex: "male", psa: true, prostate: "will_screen")
        XCTAssertEqual(try decoded(man).planRows?.value?.listsPsa?.value, false)
        XCTAssertFalse(listsPSA(try decoded(man)), "his screening section shows the PSA field, so it lists there")
        XCTAssertTrue(offersPSA(try decoded(man)), "his prostate group is on screen: the add sheet offers PSA")
        let unanswered = try decoded(try screenMyData(sex: "male", psa: true))
        XCTAssertTrue(listsPSA(unanswered), "no answer yet: the field is not shown, so his PSA lists under Blood tests")
        XCTAssertTrue(offersPSA(unanswered))
        XCTAssertFalse(listsPSA(try decoded(try screenMyData(sex: "female", psa: false))), "no PSA saved, none listed")
        XCTAssertFalse(offersPSA(try decoded(try screenMyData(sex: "female", psa: false))), "nor offered to a woman with none saved")

        // The page follows the field, not a rule of its own.
        XCTAssertTrue(listsPSA(try decoded(try withListsPsa(man, true))))
        XCTAssertFalse(listsPSA(try decoded(try withListsPsa(woman, false))))

        // Absent (an engine without it): the neutral path, no PSA listed. Wrong-typed: nil, the plan rows still read.
        let absent = try decoded(try withListsPsa(woman, nil))
        XCTAssertNotNil(absent.planRows?.value)
        XCTAssertNil(absent.planRows?.value?.listsPsa)
        XCTAssertFalse(listsPSA(absent))
        var noOffer = try withListsPsa(woman, nil)
        var rows = try XCTUnwrap(noOffer["planRows"] as? [String: Any])
        rows["offersPsa"] = nil
        noOffer["planRows"] = rows
        XCTAssertFalse(offersPSA(try decoded(noOffer)), "an engine without offersPsa: PSA not offered")
        rows["offersPsa"] = "yes"
        noOffer["planRows"] = rows
        XCTAssertFalse(offersPSA(try decoded(noOffer)), "a wrong-typed offersPsa: PSA not offered")
        let odd = try decoded(try withListsPsa(woman, "yes"))
        XCTAssertNotNil(odd.planRows?.value, "the plan rows still read")
        XCTAssertNil(odd.planRows?.value?.listsPsa?.value)
        XCTAssertFalse(listsPSA(odd))
    }

    /// US-73 AC23: every heading's and shortcut's words are the engine's (health-core TOPICS).
    func testHeadingsAndShortcutsAreTheEngines_US73_AC23() throws {
        let raw = try screenMyData(sex: "female", psa: false)
        let drawn = page(try decoded(raw))
        XCTAssertEqual(HealthTopic.allCases.map { drawn.title($0).title }, ["Weight & blood sugar", "Sleep", "Fitness", "Blood pressure",
            "Cholesterol", "Screening", "Skin", "Blood tests", "Supplements", "Other"])
        XCTAssertEqual(HealthTopic.pills.map(drawn.shortcut), ["Blood tests", "Screening", "Supplements"])
        XCTAssertEqual(drawn.title(.screening).symbol, "stethoscope", "the symbol stays the app's")

        // The page draws the words it is given.
        var given = raw
        given["topicLabels"] = [["topic": "screening", "title": "Heading words", "shortcut": "Pill words"]]
        let marked = page(try decoded(given))
        XCTAssertEqual(marked.title(.screening).title, "Heading words")
        XCTAssertEqual(marked.shortcut(.screening), "Pill words")
        XCTAssertEqual(marked.title(.bloodTests).title, "", "a topic the engine does not name has no words")

        // Absent or wrong-typed: no words, and the rest of the answer still reads.
        for odd in [nil, "Screening" as Any, [["topic": "screening"]] as Any] {
            var raw = raw
            raw["topicLabels"] = odd
            let data = try decoded(raw)
            XCTAssertNil(data.topicLabels?.value)
            XCTAssertFalse(data.bloodTests.isEmpty)
            XCTAssertEqual(page(data).title(.screening).title, "")
            XCTAssertEqual(page(data).shortcut(.screening), "")
        }
    }

    /// US-06 AC36: the add sheet's rows are the engine's, in its order: the matches first, the typed name last.
    func testTheAddSearchRowsAreTheEngines_US06_AC36() throws {
        let choices = ["Magnesium", "Omega-3", "Vitamin D"].map { SupplementsView.Choice(key: $0.lowercased(), name: $0, featured: false, dose: nil, unit: nil) }
        let search = { (text: String, taken: [String]) in
            try SupplementDoseEngine.engine.blocking { try $0.supplementSearch(search: text, choices: choices, taken: taken) }
        }
        let typed = try XCTUnwrap(try search("m", []))
        XCTAssertEqual(typed.state, "new")
        XCTAssertEqual(AddSupplementSheet.rows(typed, choices: choices), choices.map(AddSupplementSheet.Row.choice) + [.custom("m")])
        XCTAssertEqual(try XCTUnwrap(try search("", [])).state, "empty")
        XCTAssertEqual(AddSupplementSheet.rows(try search("", []), choices: choices), choices.map(AddSupplementSheet.Row.choice))
        let recorded = try XCTUnwrap(try search("Zinc", ["zinc"]))
        XCTAssertEqual(recorded.state, "recorded", "already recorded: no typed name")
        XCTAssertEqual(AddSupplementSheet.rows(recorded, choices: choices), [])
        XCTAssertEqual(try XCTUnwrap(try search("magnesium", [])).state, "listed")

        // The sheet draws the order it is given, and leaves out what it cannot read.
        let given = SupplementSearch(state: "new", options: [
            SupplementSearchOption(kind: "custom", key: nil, name: "m"), SupplementSearchOption(kind: "choice", key: "omega-3", name: "Omega-3"),
            SupplementSearchOption(kind: "later", key: nil, name: "x"), SupplementSearchOption(kind: "choice", key: "unknown", name: "Unknown"),
        ])
        XCTAssertEqual(AddSupplementSheet.rows(given, choices: choices), [.custom("m"), .choice(choices[1])])
        XCTAssertEqual(AddSupplementSheet.rows(nil, choices: choices), [], "an engine without the door lists nothing")
        XCTAssertThrowsError(try HealthEngine.readSupplementSearchJson(#"{"state":"new","options":"m"}"#), "a wrong-typed answer does not read")
    }
}
