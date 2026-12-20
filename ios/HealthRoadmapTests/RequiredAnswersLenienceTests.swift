import XCTest
@testable import HealthRoadmap

/// US-25 AC64. The typed screen and history readers stay as lenient as the hand-written ones they
/// replaced: one malformed part is dropped or falls back, and the rest of the screen still reads.
/// Cloud replies keep their stamp and erase fallbacks (US-25 AC16h).
final class RequiredAnswersLenienceTests: XCTestCase {
    private static var myData: [String: Any] { [
        "unitSystem": "si", "lpaUnit": NSNull(), "eraseEpoch": 0, "profile": ["heightUnit": "cm"],
        "vitals": [["metric": "weight", "label": "Weight", "unit": "kg"]], "bloodTests": [],
        "psa": ["metric": "psa", "label": "PSA", "unit": "ng/mL"], "medications": [], "screenings": [], "screeningNote": NSNull(),
        "supplements": ["active": [], "stopped": [], "choices": [], "units": []], "months": ["past": [], "future": []],
    ] }
    private static var suggestion: [String: Any] { [
        "id": "reduce-alcohol", "category": "general", "priority": "info", "title": "Title", "description": "Text",
    ] }

    private func screen(myData extra: [String: Any] = [:], profile: [String: Any] = [:],
                        plan: [String: Any] = ["sections": [], "tiles": []]) throws -> (myData: MyData, plan: PlanState) {
        var data = Self.myData.merging(extra) { $1 }
        data["profile"] = ["heightUnit": "cm"].merging(profile) { $1 }
        let json = try JSONSerialization.data(withJSONObject: ["myData": data, "plan": plan])
        return try readScreen(json)
    }

    private func readScreen(_ json: Data) throws -> (myData: MyData, plan: PlanState) {
        let answer = try JSONDecoder().decode(ScreenAnswer.self, from: json)
        return (answer.myData, answer.plan.state)
    }

    private func sections(_ plan: PlanState) -> [PlanSection]? {
        if case .planned(_, let sections) = plan { return sections }
        return nil
    }

    private func history(markers: Any) throws -> MetricHistory {
        let json = try JSONSerialization.data(withJSONObject: [
            "metric": "ldl", "label": "LDL", "unit": "mmol/L", "rows": [], "excluded": false, "markers": markers,
        ])
        return try JSONDecoder().decode(MetricHistory.self, from: json)
    }

    // 1. A bad marker drops only itself; a markers value that is not a list reads as none.
    func testABadHistoryMarkerDropsOnlyItself() throws {
        let good = ["id": "m1", "day": "2026-01-01", "label": "Started"]
        XCTAssertEqual(try history(markers: [good, ["id": "m2", "day": "2026-02-01"]]).medicationMarkers.map(\.id), ["m1"])
        XCTAssertEqual(try history(markers: "bad").medicationMarkers.map(\.id), [])
    }

    // 2. Each malformed optional section reads as none; My health and the plan still read.
    func testAMalformedOptionalSectionReadsAsNone() throws {
        let bad: [(String, Any, (MyData) -> Bool)] = [
            ("medicines", [["key": "statin", "topic": "cholesterol", "label": "Statin", "choices": []]], { $0.medicines?.value == nil }),
            ("egfr", 5, { $0.egfr?.value == nil }),
            ("screeningHistory", ["colorectal": [["method": 1]]], { $0.screeningHistory?.value == nil }),
            ("screeningResults", "x", { $0.screeningResults?.value == nil }),
            ("screeningResultQuestions", ["colorectal": 1], { $0.screeningResultQuestions?.value == nil }),
            ("vo2Bands", [String: Any](), { $0.vo2Bands?.value == nil }),
            ("inputRanges", ["weight": ["kg": [String: Any]()]], { $0.inputRanges?.value == nil }),
            ("documents", [Any](), { $0.documents?.value == nil }),
            ("planRows", ["cholesterol": 1], { $0.planRows?.value == nil }),
        ]
        for (key, value, isNone) in bad {
            let drawn = try screen(myData: [key: value])
            XCTAssertTrue(isNone(drawn.myData), key)
            XCTAssertEqual(drawn.myData.vitals.map(\.metric), ["weight"], key)
            XCTAssertEqual(sections(drawn.plan)?.count, 0, key)
        }
    }

    // 3. A malformed alcohol prompt reads as none; its suggestion and the plan still draw.
    func testAMalformedAlcoholPromptKeepsThePlan() throws {
        var item = Self.suggestion
        item["alcoholQuestion"] = ["title": "Still drinking?"]
        let card: [String: Any] = ["category": "general", "priority": "info", "suggestions": [item]]
        let drawn = try screen(plan: ["sections": [["key": "general", "title": "General", "cards": [card]]], "tiles": []])
        let suggestion = try XCTUnwrap(sections(drawn.plan)?.first?.cards.first?.suggestions.first)
        XCTAssertEqual(suggestion.id, "reduce-alcohol")
        XCTAssertNotNil(suggestion.alcoholQuestion)
        XCTAssertNil(suggestion.alcoholQuestion?.value)
    }

    // 4. A malformed or unknown block keeps the document, with no blocks: the page falls back to its text.
    func testAMalformedDocumentBlockKeepsTheDocument() throws {
        let doc = { (id: String, blocks: Any) -> [String: Any] in
            ["id": id, "title": "Scan", "typeLabel": "Scan", "content": "# Normal", "blocks": blocks]
        }
        let drawn = try screen(myData: ["documents": ["scans": [
            doc("bad-level", [["kind": "heading", "level": "two", "text": "Normal"]]),
            doc("new-kind", [["kind": "image", "url": "x"]]),
            doc("plain", [["kind": "paragraph", "text": "Normal"]]),
        ], "others": []]])
        let scans = try XCTUnwrap(drawn.myData.documents?.value?.scans)
        XCTAssertEqual(scans.map(\.id), ["bad-level", "new-kind", "plain"])
        XCTAssertNil(scans[0].blocks?.blocks)
        XCTAssertNil(scans[1].blocks?.blocks)
        XCTAssertEqual(scans[2].blocks?.blocks?.count, 1)
    }

    // 5. An alcohol answer that is not a known word reads as none; My health still reads.
    func testANonStringAlcoholReadsAsNone() throws {
        for value: Any in [2, "sometimes"] {
            let drawn = try screen(profile: ["alcohol": value])
            XCTAssertNotNil(drawn.myData.profile.alcohol)
            XCTAssertNil(drawn.myData.profile.alcohol?.value)
            XCTAssertEqual(drawn.myData.profile.heightUnit, "cm")
        }
        XCTAssertEqual(try screen(profile: ["alcohol": "drinks"]).myData.profile.alcohol?.value, .drinks)
    }

    // 6. A bad document row drops only itself and a missing list reads as empty; a plan section
    //    Swift cannot read fails the plan alone, and bad tiles, products or topics read as none.
    func testABadDocumentRowOrPlanPartStaysLocal() throws {
        let good: [String: Any] = ["id": "d1", "title": "MRI", "typeLabel": "Scan", "content": "Normal"]
        let docs = try XCTUnwrap(try screen(myData: ["documents": ["scans": [["id": "bad"], good]]]).myData.documents?.value)
        XCTAssertEqual(docs.scans.map(\.id), ["d1"])
        XCTAssertEqual(docs.others.map(\.id), [])

        let failed = try screen(plan: ["sections": [[String: Any]()], "tiles": [["key": "bmi"]]])
        guard case .failed = failed.plan else { return XCTFail("a section Swift cannot read fails the plan") }
        XCTAssertEqual(failed.myData.vitals.map(\.metric), ["weight"])

        let partial = try screen(plan: ["sections": [], "tiles": [["key": "bmi"]], "usProducts": 3, "topics": 42, "screeningViews": "x"])
        guard case .planned(let tiles, let drawn) = partial.plan else { return XCTFail("bad extras keep the plan") }
        XCTAssertTrue(tiles.isEmpty)
        XCTAssertTrue(drawn.isEmpty)
    }

    // The grouped card's stored flag survives the generated type: it is not read from JSON.
    func testGroupedCardsHideTheirHeading() throws {
        let card: [String: Any] = ["category": "general", "priority": "info", "suggestions": [Self.suggestion], "hidesHeading": true]
        let read = try JSONDecoder().decode(PlanCard.self, from: JSONSerialization.data(withJSONObject: card))
        XCTAssertFalse(read.hidesHeading)
        let grouped = PlanCard.grouped([read, read])
        XCTAssertEqual(grouped.count, 1)
        XCTAssertTrue(grouped[0].hidesHeading)
        XCTAssertEqual(grouped[0].suggestions.count, 2)
    }

    /// US-73 AC24: grouping runs in every topic, so an engine-grouped card that draws its heading (Nutrition) keeps it
    /// when a card of its category and priority joins it; a run that starts with a single card has none, as before.
    func testAHeadedGroupKeepsItsHeadingWhenACardJoinsIt_US73_AC24() throws {
        let one = try JSONDecoder().decode(Suggestion.self, from: JSONSerialization.data(withJSONObject: Self.suggestion))
        let headed = PlanCard(category: "nutrition", priority: "info", suggestions: [one, one])
        let single = PlanCard(category: "nutrition", priority: "info", suggestions: [one])
        let joined = PlanCard.grouped([headed, single])
        XCTAssertEqual(joined.count, 1)
        XCTAssertEqual(joined[0].suggestions.count, 3)
        XCTAssertFalse(joined[0].hidesHeading, "Nutrition's heading stays")
        XCTAssertTrue(PlanCard.grouped([single, headed])[0].hidesHeading, "a run led by a single card has no heading")
    }

    func testCloudEraseRequiresOnlySuccessAndErased() throws {
        for json in [
            #"{"success":false,"erased":true}"#,
            #"{"success":false,"erased":true,"chatErased":null,"cloudChatErased":null,"view":null,"extra":1}"#,
            #"{"success":false,"erased":true,"chatErased":1,"cloudChatErased":"yes","view":{"session":2},"error":[],"warning":3,"cloudChatProblem":false}"#
        ] {
            let answer = try HealthEngine.readCloudErase(json)
            XCTAssertFalse(answer.success)
            XCTAssertTrue(answer.erased)
            XCTAssertFalse(answer.chatErased)
            XCTAssertFalse(answer.cloudChatErased)
            XCTAssertNil(answer.view)
            XCTAssertNil(answer.error)
            XCTAssertNil(answer.warning)
            XCTAssertNil(answer.cloudChatProblem)
        }
        XCTAssertThrowsError(try HealthEngine.readCloudErase(#"{"success":true}"#))
        XCTAssertThrowsError(try HealthEngine.readCloudErase(#"{"success":null,"erased":true}"#))
        XCTAssertThrowsError(try HealthEngine.readCloudErase(#"{"success":true,"erased":1}"#))
    }

    func testCloudViewAcceptsOlderAnswersAndRejectsMalformedFields() throws {
        let view = try HealthEngine.readCloudOpen(#"{"record":"{}","erase":"e","session":2,"extra":true}"#)
        XCTAssertEqual(view.session, 2)
        XCTAssertNil(view.eraseEpoch)
        XCTAssertNil(view.order)
        XCTAssertThrowsError(try HealthEngine.readCloudOpen(#"{"record":"{}","erase":"e","session":2,"eraseEpoch":"1"}"#))
    }

    func testLibraryDropsOnlyUnreadableBlocks() throws {
        let json = #"{"heading":"H","blocks":[null,{"kind":"steps","items":[1]},{"kind":"note","text":"N","extra":true}]}"#
        let section = try JSONDecoder().decode(LibrarySection.self, from: Data(json.utf8))
        XCTAssertEqual(section.blocks, [.note("N")])
        XCTAssertThrowsError(try JSONDecoder().decode(LibrarySection.self, from: Data(#"{"heading":"H","blocks":null}"#.utf8)))
    }
}
