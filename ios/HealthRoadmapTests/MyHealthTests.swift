import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-73: the My health tab draws `HealthPage`, built from the engine's screen and series.
/// MyDataView maps the page to views and reads nothing else for its cards and rows, so these
/// checks on the page are checks on what the tab draws, for a broad set of records.
@MainActor
final class MyHealthTests: XCTestCase {
    private var folder: URL!
    private let today = DayText.iso(.now)

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "My Health \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    // MARK: Records

    private func sample() throws -> [String: Any] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    }

    private func text(_ record: [String: Any]) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: record), as: UTF8.self)
    }

    private static func measurement(_ id: String, _ metric: String, _ value: Double, _ day: String) -> [String: Any] {
        ["id": id, "metricType": metric, "value": value, "recordedAt": day, "createdAt": "\(day)T08:00:00Z",
         "source": "manual", "status": "active", "correctsId": NSNull(), "externalId": NSNull()]
    }

    private static func lab(_ id: String, _ name: String, _ value: Double, _ unit: String, _ day: String, core: Bool = false, comparator: String? = nil) -> [String: Any] {
        ReviewFixesTests.lab(id, name, value, unit, day, core: core, comparator: comparator)
    }

    /// The sample with more added: `measurements` and `labValues` rows, and profile changes.
    private func record(measurements: [[String: Any]] = [], labs: [[String: Any]] = [], profile: (inout [String: Any]) -> Void = { _ in }) throws -> String {
        var record = try sample()
        record["measurements"] = (record["measurements"] as? [[String: Any]] ?? []) + measurements
        record["labValues"] = (record["labValues"] as? [[String: Any]] ?? []) + labs
        var person = record["profile"] as? [String: Any] ?? [:]
        profile(&person)
        record["profile"] = person
        return try text(record)
    }

    /// A crisis blood pressure today: on the web an urgent card; on the record none (US-77 AC15).
    private func urgent() throws -> String {
        try record(measurements: [Self.measurement("u1", "systolic_bp", 185, today), Self.measurement("u2", "diastolic_bp", 125, today)])
    }

    /// Waist twice, core creatinine twice and a newer lab eGFR (US-73 AC7).
    private func kidneysAndWaist() throws -> String {
        try record(measurements: [Self.measurement("w1", "waist", 88, "2026-03-01"), Self.measurement("w2", "waist", 84, "2026-06-01")],
                   labs: [Self.lab("c1", "creatinine", 80, "µmol/L", "2026-03-01", core: true), Self.lab("c2", "creatinine", 85, "µmol/L", "2026-06-01", core: true),
                          Self.lab("e1", "egfr", 72, "mL/min/1.73m²", "2026-07-01")])
    }

    private static let egfrUnit = "mL/min/1.73m²"

    private func records() throws -> [(name: String, json: String)] {
        let year = Calendar.current.component(.year, from: .now)
        let engine = try HealthEngine()
        let empty = try engine.blocking { try $0.newRecord(now: .now, deviceId: "test") }
        return [
            ("sample", try text(sample())), ("crisis reading", try urgent()), ("kidneys", try kidneysAndWaist()), ("empty", empty),
            ("no sex", try record { $0.removeValue(forKey: "sex") }),
            ("minor", try record { $0["birthYear"] = year - 15 }),
            ("male", try record { $0["sex"] = "male" }),
            ("older man", try record { $0["sex"] = "male"; $0["birthYear"] = year - 62 }),
            ("no height", try record { $0.removeValue(forKey: "heightCm") }),
            ("crisis reading, man", try record(measurements: [Self.measurement("u1", "systolic_bp", 185, today), Self.measurement("u2", "diastolic_bp", 125, today)]) { $0["sex"] = "male"; $0["birthYear"] = year - 62 }),
        ]
    }

    private func drawn(_ json: String) throws -> HealthEngine.Drawn {
        try HealthEngine().blocking { try $0.screen(recordJSON: json, now: .now, deviceId: "test") }
    }

    /// The page My health draws for `json`, its series read as the tab reads them.
    private func page(_ json: String) throws -> HealthPage {
        let engine = try HealthEngine()
        let shown = try drawn(json)
        let series = { (name: String) in try? engine.blocking { try $0.history(recordJSON: json, metric: name, now: .now, deviceId: "test", series: name) } }
        return HealthPage(data: shown.myData, plan: shown.plan, layout: shown.topics, whtr: series("whtr"))
    }

    private func ids(_ cards: [PlanCard]) -> [String] { cards.flatMap(\.suggestions).map(\.id) }

    // MARK: AC2, AC4, AC5

    func testTheSectionsAreInBradsOrder_US73_AC2() throws {
        let order = ["weight", "sleep", "fitness", "bloodPressure", "cholesterol", "screening", "skin", "bloodTests", "supplements", "other"]
        XCTAssertEqual(HealthTopic.allCases.map(\.rawValue), order)
        XCTAssertEqual(HealthTopic.pills, [.bloodTests, .screening, .supplements])
        for (name, json) in try records() {
            let topics = try drawn(json).topics?.sections.map(\.topic) ?? []
            XCTAssertEqual(topics, order.filter(topics.contains), "\(name): the engine's sections follow the tab's order")
        }
    }

    /// "Upload labs" sits on Weight & diabetes, Cholesterol and Blood tests only, each naming its
    /// heading, the same three the web's `UPLOAD_LABS_PLACEMENTS` names.
    func testUploadLabsSitsOnThreeHeadingsEachNamingItself_US73_AC14() {
        let carried = HealthTopic.allCases.compactMap { topic in topic.uploadLabsEvent.map { (topic, $0) } }
        XCTAssertEqual(carried.map { $0.0 }, [.weight, .cholesterol, .bloodTests])
        XCTAssertEqual(carried.map { $0.1.rawValue }, ["Upload labs weight", "Upload labs cholesterol", "Upload labs blood tests"])
    }

    func testWithinASectionAttentionLeadsAndAResultLeadsAdvice_US73_AC4() throws {
        let rank = ["attention": 1, "info": 2]
        for (name, json) in try records() {
            let page = try page(json)
            for topic in HealthTopic.allCases {
                let order = page[topic].cards.map { (rank[$0.priority] ?? 3) * 2 + ($0.suggestions.contains { ["bloodwork", "blood_pressure"].contains($0.category) } ? 0 : 1) }
                XCTAssertEqual(order, order.sorted(), "\(name) \(topic): attention, info; results first within each")
            }
        }
    }

    /// US-77 AC15: a crisis reading raises no card on the record, so no urgent card and no banner.
    func testACrisisReadingRaisesNoCard_US77_AC15() throws {
        for json in [try urgent(), try text(sample())] {
            let drawn = try page(json).drawn
            XCTAssertFalse((drawn.cards + drawn.rows).contains { $0.id == "bp-crisis" || $0.priority == "urgent" })
        }
    }

    /// US-57 AC2: each tour tip's anchor is one the page draws: the waist row, the first
    /// Weight & diabetes card (the one `cardSection` hangs tip 2 on) and the Blood tests heading,
    /// which every page has. A record without one names no target, so that step passes.
    func testEveryTourTargetIsAnAnchorThePageDraws_US57_AC2() throws {
        var full = 0
        for (name, json) in try records() {
            let page = try page(json)
            let targets = MyDataView.tourTargets(page)
            XCTAssertEqual(targets[.bloodTests], TourTarget(id: HealthTopic.bloodTests.anchor, atTop: true), "\(name): Blood tests' heading, scrolled to the top")
            let firstDrawn = page.waist != nil || page.weight != nil || page.hba1c != nil
            XCTAssertEqual(targets[.snapshot], firstDrawn ? TourTarget(id: MyDataView.firstRow, atTop: false) : nil, "\(name): the first row Weight & diabetes draws (US-57 AC13)")
            XCTAssertEqual(targets[.foundation]?.id, page[.weight].cards.first?.anchor, "\(name): the first weight card")
            if targets.count == 3 { full += 1 }
        }
        XCTAssertGreaterThan(full, 0, "some record has all three anchors")
        XCTAssertNil(HealthPage(data: nil, plan: .needsDetails, layout: nil, whtr: nil).firstWeightCard, "no plan, no card: tip 2 passes")
    }

    /// US-57 AC13, US-54 (2026-12-18, the owner's rule): when onboarding ends the person is at the top of
    /// My health. Onboarding asks no waist, so on the record it leaves (sex, birth, height, weight) the waist
    /// row is drawn empty and tip 1 sits on it; before, it passed with no anchor, and with no Weight & diabetes
    /// card tip 2 passed too, so the tour scrolled straight to Blood tests.
    func testTipOneAnchorsOnTheFirstRowSoOnboardingEndsAtTheTop_US57_AC13() throws {
        let year = Calendar.current.component(.year, from: .now)
        let empty = try HealthEngine().blocking { try $0.newRecord(now: .now, deviceId: "test") }
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(empty.utf8)) as? [String: Any])
        var person = record["profile"] as? [String: Any] ?? [:]
        person["sex"] = "female"
        person["birthYear"] = year - 45
        person["heightCm"] = 165
        record["profile"] = person
        record["measurements"] = [Self.measurement("o1", "weight", 70, today)]
        let page = try page(try text(record))
        XCTAssertNil(page.waist?.latest, "onboarding asks no waist, so its row is drawn empty")
        XCTAssertNotNil(page.weight, "onboarding requires the weight")
        XCTAssertEqual(page.firstWeightRow?.metric, "waist", "the first row drawn is the empty waist row")
        XCTAssertEqual(MyDataView.tourTargets(page)[.snapshot], TourTarget(id: MyDataView.firstRow, atTop: false),
                       "tip 1 anchors on the first row at the top, so the tour does not start at Blood tests")
    }

    // MARK: AC3

    /// Every suggestion the plan holds is drawn exactly once (Codex R4, adversary R8): in one card,
    /// or on one row (a medicine question the two medicine sections ask, a screening group with a
    /// question). The page holds nothing the plan does not.
    func testEverySuggestionIsDrawnExactlyOnce_US73_AC3() throws {
        var checked = 0
        for (name, json) in try records() {
            let shown = try drawn(json)
            guard case .planned(_, let sections) = shown.plan else { continue }
            let drawn = try page(json).drawn
            let planned = sections.flatMap(\.cards).flatMap(\.suggestions)
            for suggestion in planned {
                let cards = drawn.cards.filter { $0.id == suggestion.id }.count
                let rows = drawn.rows.filter { $0.id == suggestion.id }.count
                // The record plan holds no urgent card (US-77 AC15), so each is drawn once.
                XCTAssertEqual(cards + rows, 1, "\(name): \(suggestion.id) is drawn \(cards) times as a card and \(rows) on a row")
                checked += 1
            }
            let ids = Set(planned.map(\.id))
            XCTAssertTrue((drawn.cards + drawn.rows).allSatisfy { ids.contains($0.id) }, "\(name): the page draws only the plan's suggestions")
            XCTAssertNotNil(shown.topics, "\(name): the bundled engine lays the plan out by topic")
        }
        XCTAssertGreaterThan(checked, 20, "the records hold enough suggestions to mean something")
    }

    func testATopicTheAppDoesNotKnowAndAMissingLayoutGoUnderOther_US73_AC3() throws {
        let card = #"{"category":"general","priority":"info","suggestions":[{"id":"new-thing","category":"general","priority":"info","title":"New","description":"A newer engine's"}]}"#
        let layout = try JSONDecoder().decode(TopicLayout.self, from: Data(#"{"sections":[{"topic":"hearing","cards":[\#(card)]}],"medicines":[],"screenings":[]}"#.utf8))
        let section = try JSONDecoder().decode(PlanSection.self, from: Data(#"{"key":"info","title":"Foundation","cards":[\#(card)]}"#.utf8))
        let planned = PlanState.planned(tiles: [], sections: [section])
        let page = { (layout: TopicLayout?, plan: PlanState) in HealthPage(data: nil, plan: plan, layout: layout, whtr: nil) }
        XCTAssertEqual(ids(page(layout, planned)[.other].cards), ["new-thing"])
        XCTAssertEqual(ids(page(nil, planned)[.other].cards), ["new-thing"], "no layout: every card under Other, none dropped")
        XCTAssertTrue(HealthTopic.allCases.allSatisfy { page(nil, .needsDetails)[$0].isEmpty }, "no plan, no cards")
    }

    /// AC6: a screening suggestion sits on its screening row, never as a card. The record plan holds no
    /// medicine suggestion (US-77 AC7, AC11), so the sample (a woman of 42) has none anywhere.
    func testScreeningSuggestionsSitOnTheirRows_US73_AC6() throws {
        let page = try page(try text(sample()))
        XCTAssertEqual(page.screenings["cervical"]?.map(\.id), ["screening-cervical"])
        XCTAssertEqual(page.screenings["breast"]?.map(\.id), ["screening-breast"])
        XCTAssertFalse(page.drawn.cards.contains { $0.category == "screening" || $0.category == "medication" })
    }

    // MARK: AC7

    func testWaistSummaryMatchesTheFullHistory_US25_AC61() async throws {
        let rows = (1...9).map { Self.measurement("w\($0)", "waist", Double(80 + $0), "2025-0\($0)-01") }
        let store = try store(try record(measurements: rows))
        _ = await store.chart(for: HealthPage.whtrSummary, series: "whtr")
        let summary = try XCTUnwrap(HealthPage(store).whtr)
        let chart = await store.chart(for: "whtr", series: "whtr")
        let full = try XCTUnwrap(DerivedRow(chart?.history))
        XCTAssertEqual(full.history.rows.count, 9)
        XCTAssertEqual(summary.history.rows.count, 2)
        XCTAssertEqual(summary.history.label, full.history.label)
        XCTAssertEqual(summary.history.unit, full.history.unit)
        XCTAssertEqual(summary.latest.value, full.latest.value)
        XCTAssertEqual(summary.latest.day, full.latest.day)
        XCTAssertEqual(summary.previous, full.previous)
        XCTAssertEqual(summary.trend, full.trend)
    }

    func testTheWaistToHeightRowIsTheEnginesSeries_US73_AC7() throws {
        let json = try kidneysAndWaist()
        let page = try page(json)
        let whtr = try XCTUnwrap(page.whtr)
        XCTAssertEqual(whtr.history.rows.count, 2, "one ratio a waist day")
        XCTAssertEqual(whtr.latest.value, page.tiles["whtr"]?.value, "the row's value is the tile's")
        XCTAssertNotNil(whtr.previous)
        XCTAssertEqual(whtr.trend.count, 2)
    }

    /// US-77 AC7: a core row prints no target or cut-off under its name, whatever the value; weight's line stays its
    /// BMI, a plain number, and with no BMI it has none.
    func testTheCoreRowsPrintNoLine_US77_AC7() throws {
        let shown = try page(try text(sample()))
        XCTAssertNil(shown.hba1c?.target)
        XCTAssertNil(shown.pressure?.target)
        let lipids = shown.lipids.compactMap { (lipid: HealthPage.Lipid) -> MyData.Row? in if case .row(let row) = lipid { row } else { nil } }
        XCTAssertEqual(lipids.map(\.target), Array(repeating: nil, count: lipids.count))
        XCTAssertFalse(lipids.isEmpty)
        XCTAssertEqual(shown.weightTarget?.hasPrefix("BMI "), true)
        let high = try page(try record(measurements: [Self.measurement("h1", "hba1c", 90, today)]))
        XCTAssertNil(high.hba1c?.target, "a high value has no line either")
        let noHeight = try page(try record { $0.removeValue(forKey: "heightCm") })
        XCTAssertNil(noHeight.weightTarget, "no BMI, no line under weight")
    }

    /// US-62 AC43: the row draws the engine's trend, the web's window, not the newest seven rows.
    func testTheWaistToHeightTrendIsTheEnginesWindow_US62_AC43() throws {
        let rows = (1...9).map { #"{"id":"whtr:w\#($0)","value":"0.50","day":"2026-0\#($0)-01","status":"active","current":false,"correction":false,"number":0.5}"# }
        let json = #"{"metric":"whtr","label":"Waist-to-height","unit":"","excluded":false,"markers":[],"rows":[\#(rows.joined(separator: ","))],"trend":[0.51,0.52]}"#
        let history = try JSONDecoder().decode(MetricHistory.self, from: Data(json.utf8))
        XCTAssertEqual(DerivedRow(history)?.trend, [0.51, 0.52], "the engine's window, not the newest seven rows")
    }



    /// Review round 2: a redraw of the same record (at a later time, or for another storefront)
    /// moves what the page is built for, so My health never keeps the earlier screen's cards.
    func testARedrawMovesThePage_US73_AC3() async throws {
        let store = try store(try text(sample()))
        let built = MyDataView.pageKey(store)
        let before = HealthPage(store).drawn
        await store.redraw(now: try XCTUnwrap(Calendar.current.date(byAdding: .year, value: 12, to: .now))).value
        let after = HealthPage(store).drawn
        XCTAssertNotEqual(Set((after.cards + after.rows).map(\.id)), Set((before.cards + before.rows).map(\.id)), "twelve years on, the plan differs")
        XCTAssertNotEqual(MyDataView.pageKey(store), built, "a redraw builds the page again")
        let redrawn = MyDataView.pageKey(store)
        await store.follow(storefrontIsUS: true)
        XCTAssertNotEqual(MyDataView.pageKey(store), redrawn, "so does a storefront switch")
        try await redrawReadsTheWorkedOutSeriesAgain()
    }

    /// Review round 3: the worked-out series read the plan for the day drawn (an 18th birthday,
    /// a next-day resume), so a redraw of the same record reads them again, as the page's task
    /// does; a history read for the record alone stays current.
    private func redrawReadsTheWorkedOutSeriesAgain() async throws {
        let store = try store(try kidneysAndWaist())
        _ = await store.chart(for: HealthPage.whtrSummary, series: "whtr")
        _ = await store.chart(for: "waist")
        XCTAssertNotNil(store.shownHistory(for: HealthPage.whtrSummary, series: "whtr"))
        let revision = store.revision
        await store.redraw().value
        XCTAssertEqual(store.revision, revision, "a redraw moves no revision")
        XCTAssertNil(store.shownHistory(for: HealthPage.whtrSummary, series: "whtr"))
        XCTAssertNotNil(store.shownHistory(for: "waist"), "a record's own history needs no second read")
        XCTAssertNotNil(store.shownChart(for: HealthPage.whtrSummary, series: "whtr"), "until it is read again, the page draws the last one")
        _ = await store.chart(for: HealthPage.whtrSummary, series: "whtr")
        XCTAssertNotNil(store.shownHistory(for: HealthPage.whtrSummary, series: "whtr"))
    }

    /// Review round 2: the core creatinine and a kept-apart lab "creatinine" series share a name,
    /// and stay two rows of the add sheet, each opening its own test, typed or not.
    func testTheAddSheetKeepsSameNamedTestsApart_US73_AC8() throws {
        let data = try drawn(try record(labs: [Self.lab("u1", "creatinine", 9, "mmol/L", "2026-08-01")])).myData
        let held = AddBloodTestSheet.held(data)
        let creatinines = held.filter { $0.metric == "creatinine" }
        XCTAssertEqual(Set(creatinines.map(\.id)), ["creatinine", "lab:creatinine"])
        XCTAssertEqual(Set(creatinines.map(\.label)).count, 1, "the two share a name: \(creatinines.map(\.label))")
        let core = LabSearchMatch(name: "Creatinine", key: "creatinine", kind: "core", units: ["µmol/L"])
        for (typed, found) in [("", [LabSearchMatch]()), ("creat", [core])] {
            let items = AddBloodTestSheet.items(typed: typed, held: held, found: found, searches: true)
            XCTAssertEqual(Set(items.map(\.id)).count, items.count, "'\(typed)': one identity a row, \(items.map(\.id))")
            let rows = items.compactMap { item -> String? in if case .row(let row) = item.pick { row.id } else { nil } }
            XCTAssertTrue(Set(rows).isSuperset(of: ["creatinine", "lab:creatinine"]), "'\(typed)': both can be picked, \(rows)")
        }
    }

    /// Creatinine's page links to the lab's printed eGFR results, so a lab eGFR can always be reached for
    /// correction (US-25 AC9); the record profile works out no eGFR of its own (US-77).
    func testCreatininesPageLinksToTheLabEgfr_US73_AC7() throws {
        let data = try drawn(try kidneysAndWaist()).myData
        let creatinine = try XCTUnwrap(data.bloodTests.first { $0.metric == "creatinine" })
        let lab = try XCTUnwrap(data.labTests?.first { $0.series == "lab" && $0.metric == "egfr" })
        XCTAssertEqual(MetricDetailView.otherEgfr(creatinine, in: data)?.row.id, lab.id)
        XCTAssertEqual(MetricDetailView.otherEgfr(creatinine, in: data)?.title, "Lab eGFR results")
        XCTAssertNil(MetricDetailView.otherEgfr(lab, in: data))
        let plain = try drawn(try text(sample())).myData
        XCTAssertNil(MetricDetailView.otherEgfr(try XCTUnwrap(plain.bloodTests.first { $0.metric == "creatinine" }), in: plain), "no lab eGFR, no link")
    }


    /// Waist's own value sets the column when there is no ratio (no height).
    func testTheWaistRowSetsTheColumnWithoutARatio_US73_AC7() throws {
        // No height, so no ratio; no weight or HbA1c, so only waist can set the column.
        var plain = try sample()
        plain["measurements"] = (plain["measurements"] as? [[String: Any]] ?? []).filter { !["weight", "hba1c"].contains($0["metricType"] as? String) }
            + [Self.measurement("w1", "waist", 102, "2026-06-01")]
        plain["labValues"] = (plain["labValues"] as? [[String: Any]] ?? []).filter { ($0["metricName"] as? String) != "hba1c" }
        var person = plain["profile"] as? [String: Any] ?? [:]
        person.removeValue(forKey: "heightCm")
        plain["profile"] = person
        let page = try page(try text(plain))
        XCTAssertNil(page.whtr)
        XCTAssertNil(page.weight?.latest)
        XCTAssertNil(page.hba1c?.latest)
        XCTAssertEqual(page.waist?.latest?.value, "102")
        XCTAssertEqual(page.weightColumn.value, "000", "the column holds waist's own value")
    }

    // MARK: AC9

    /// Every tile the engine draws has a home on a row's page; the record profile's are plain numbers (US-77).
    func testEveryTileExplainerHasARowPage_US73_AC9() throws {
        var lipids = try sample()
        lipids["labValues"] = (lipids["labValues"] as? [[String: Any]] ?? []).filter { !["apob", "ldl"].contains($0["metricName"] as? String) }
        for (name, json) in try records() + [("non-HDL", try text(lipids))] {
            let shown = try drawn(json)
            let pages: [String: [String]] = shown.myData.planRows?.value?.tilePages ?? [:]
            let homed = Set(pages.values.flatMap { $0 })
            // The keys the record profile's tiles can give (ios/engine/record-tiles.ts), each with a page.
            XCTAssertEqual(homed, ["whtr", "bmi", "ibw", "protein", "nonHdl"], name)
            guard case .planned(let tiles, _) = shown.plan else { continue }
            for tile in tiles { XCTAssertTrue(homed.contains(tile.key), "\(name): \(tile.key) has no page") }
        }
    }

    // MARK: AC8

    private func store(_ json: String) throws -> RecordStore {
        try Data(json.utf8).write(to: folder.appending(path: "health-roadmap.json"))
        return try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
    }

    func testTheAddSheetsOutcomes_US73_AC8() async throws {
        let store = try store(try text(sample()))
        // A core test by name writes its core row.
        await XCTAssertSaved(await store.apply(.labAddName(name: "LDL", value: 3.1, day: today, unit: "mmol/L")))
        XCTAssertEqual(store.myData?.bloodTests.first { $0.metric == "ldl" }?.latest?.day, today)
        // A catalogue test keeps its key and unit.
        await XCTAssertSaved(await store.apply(.labAddName(name: "Testosterone (total)", value: 15, day: today, unit: "nmol/L")))
        XCTAssertEqual(store.myData?.labTests?.first { $0.metric == "testosterone_total" }?.latest?.value, "15")
        // A name nothing knows is a new test in the unit typed.
        await XCTAssertSaved(await store.apply(.labAddName(name: "Zeta marker", value: 5, day: today, unit: "zu/L")))
        XCTAssertEqual(store.myData?.labTests?.first { $0.metric == "zeta marker" }?.unit, "zu/L")

        // A unit the catalogue does not take, and an out-of-range value, are refused in the engine's words.
        guard case .refused(let unit, nil) = await store.apply(.labAddName(name: "Free testosterone", value: 15, day: today, unit: "furlongs")) else { return XCTFail("a bad unit saves nothing") }
        XCTAssertFalse(unit.isEmpty)
        guard case .refused(let range, _) = await store.apply(.labAddName(name: "LDL", value: 500, day: "2026-01-02", unit: "mmol/L")) else { return XCTFail("out of range saves nothing") }
        XCTAssertFalse(range.isEmpty)
        // The range is in the unit typed: mg/dL typed, mg/dL in the words.
        guard case .refused(let usRange, _) = await store.apply(.labAddName(name: "LDL", value: 5000, day: "2026-01-02", unit: "mg/dL")) else { return XCTFail("out of range saves nothing") }
        XCTAssertTrue(usRange.contains("mg/dL"), usRange)
        // A vital by name is no blood test, and a new test needs its unit: the engine's words, nothing saved.
        guard case .refused(let vital, nil) = await store.apply(.labAddName(name: "Weight", value: 80, day: today, unit: "kg")) else { return XCTFail("a vital by name saves nothing") }
        XCTAssertTrue(vital.contains("not a lab test"), vital)
        // Blood pressure by its own name, offered as a new test, is refused in the sheet (review round 3).
        guard case .refused(let pressure, nil) = await store.apply(.labAddName(name: "Blood pressure", value: 70, day: today, unit: "kg")) else { return XCTFail("blood pressure by name saves nothing") }
        XCTAssertTrue(pressure.contains("not a lab test"), pressure)
        XCTAssertNil(store.myData?.labTests?.first { $0.metric == "blood pressure" })
        guard case .refused(let unitless, nil) = await store.apply(.labAddName(name: "Omega marker", value: 5, day: today, unit: "")) else { return XCTFail("a new test with no unit saves nothing") }
        XCTAssertTrue(unitless.contains("unit"), unitless)
        XCTAssertNil(store.myData?.labTests?.first { $0.metric == "omega marker" })
        // A series' own add to a series the record does not hold: not found, never a new test.
        guard case .refused(let missing, nil) = await store.apply(.labAdd(series: "no such test", value: 5, day: today, unit: "zu/L")) else { return XCTFail("no series saves nothing") }
        XCTAssertTrue(missing.contains("no such lab test"), missing)

        // A held day, another value in the same unit: refused with the row to correct, never a second row.
        guard case .refused(_, let held?) = await store.apply(.labAddName(name: "Testosterone (total)", value: 16, day: today, unit: "nmol/L")) else {
            return XCTFail("a held day offers its correction")
        }
        await XCTAssertSaved(await store.apply(.labCorrect(id: held, value: 16)))
        XCTAssertEqual(store.myData?.labTests?.first { $0.metric == "testosterone_total" }?.latest?.value, "16")
    }

    func testOnlyTheReduceAlcoholCardAsks_US60() throws {
        let page = try page(try text(sample()))
        let question = AlcoholQuestion(answered: nil) { { _ in } }
        for card in HealthTopic.allCases.flatMap({ page[$0].cards }) {
            XCTAssertEqual(card.asking(question) != nil, card.suggestions.contains { $0.id == Suggestion.reduceAlcohol }, card.id)
        }
    }

    /// A recorded PSA is a plain Blood tests row like any lab value, now that the prostate screening question
    /// it sat under is gone (US-77); no value, no row. Its page links to the prostate screening page.
    func testARecordedPsaIsAPlainBloodTestRow_US77() throws {
        let valued = try page(try record(labs: [Self.lab("p1", "psa", 1.1, "ng/mL", "2026-05-01", core: true)]) { $0["sex"] = "male" })
        let psa = try XCTUnwrap(valued.bloodTests.first { $0.metric == "psa" }, "a PSA value: its row")
        XCTAssertEqual(psa.latest?.value, "1.1")
        XCTAssertEqual(valued.bloodTests.last?.metric, "psa", "after the core blood tests")
        XCTAssertFalse(try page(try record { $0["sex"] = "male" }).bloodTests.contains { $0.metric == "psa" }, "no PSA value, no row")
        XCTAssertEqual(try HealthEngine().blocking { try $0.aboutPage(for: psa.metric) }?.id, "screening-prostate")
    }

    /// The lab's eGFR sits under creatinine, in Blood pressure and Blood tests, as main draws its eGFR row, and
    /// is not drawn again among the lab tests (US-73 AC7; regression found 2026-12-09 against main).
    func testTheLabEgfrSitsUnderCreatinine_US73_AC7() throws {
        let page = try page(try kidneysAndWaist())
        XCTAssertEqual(page.egfr?.data.value, "72")
        XCTAssertEqual(page.egfr?.data.source, "lab", "the lab's eGFR, newer than the creatinine, as main picks it")
        XCTAssertEqual(page.egfr?.page.series, "lab", "a tap opens the lab eGFR's page")
        XCTAssertFalse(page.labs.contains { $0.id == "lab:egfr" }, "not again among the lab tests")
    }

    /// The lab eGFR leaves the lab tests only while the eGFR row stands for it: with no eGFR row drawn, it stays
    /// listed though the engine names it (US-62 AC60, as on main).
    func testTheLabEgfrStaysListedWithoutTheEgfrRow_US62_AC60() throws {
        let shown = try drawn(try kidneysAndWaist())
        XCTAssertEqual(shown.myData.planRows?.value?.egfrHides, "lab:egfr")
        var data = shown.myData
        data.egfr = nil
        let page = HealthPage(data: data, plan: shown.plan, layout: shown.topics, whtr: nil)
        XCTAssertNil(page.egfr)
        XCTAssertTrue(page.labs.contains { $0.id == "lab:egfr" }, "the lab eGFR stays among the lab tests")
    }
}

/// My health as RootView hosts it, for tests that draw it.
@MainActor
enum MyHealthHost {
    static func view(store: RecordStore, engine: HealthEngine) -> some View {
        let tokens = TokenStore(service: "test.\(UUID().uuidString)")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        // RootView's environment holds the app's one eraser; Settings' close reports to it (S65).
        let chat = ChatHistoryStore(engine: engine, folder: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString), deviceId: "ios-test")
        let eraser = DataEraser(store: store, sync: sync, chat: chat, reminders: nil, health: nil, live: nil)
        return NavigationStack { MyDataView(engine: engine, store: store, sync: sync) }.environment(store).environment(eraser)
    }
}
