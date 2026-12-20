import SwiftUI
import XCTest
@testable import HealthRoadmap

/// The first design pass on My health and its value pages (US-77 AC45 to AC47, US-73 AC18 to AC21): what the
/// person sees and hears, read from the engine's answers and from views laid out and drawn in a window.
@MainActor
final class RecordDesignPassTests: XCTestCase {
    private let now = try! Date("2026-10-21T08:00:00.000Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))

    // MARK: Record values (US-77)

    /// US-77 AC45: the blood pressure card shows the reading before the newest one and says it, as a row does.
    func testTheBloodPressureCardShowsAndSaysThePreviousReading_US77_AC45() {
        let card = ValueRow(label: "Blood pressure", value: "162/101", unit: "mmHg", day: "2026-08-18", previous: "150/95", card: true)
        let value = card.cardValue("162/101")
        XCTAssertEqual(value.previous, "150/95")
        XCTAssertEqual(value.spoken, "162/101, previous 150/95")
        let first = ValueRow(label: "Blood pressure", value: "162/101", unit: "mmHg", day: "2026-08-18", card: true).cardValue("162/101")
        XCTAssertNil(first.previous, "one reading, nothing before it")
        XCTAssertEqual(first.spoken, "162/101")
    }

    /// The sample record with more lab rows, drawn by the engine.
    private func drawn(labs: [[String: Any]]) throws -> MyData {
        try JSONDecoder().decode(MyData.self, from: JSONSerialization.data(withJSONObject: try screenMyData(labs: labs)))
    }

    /// The screen answer's `myData` as sent, for the sample with more lab and supplement rows.
    private func screenMyData(labs: [[String: Any]] = [], supplements: [[String: Any]] = []) throws -> [String: Any] {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "sample.record", withExtension: "json"))
        var record = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        record["labValues"] = (record["labValues"] as? [[String: Any]] ?? []) + labs
        record["supplements"] = (record["supplements"] as? [[String: Any]] ?? []) + supplements
        let json = String(decoding: try JSONSerialization.data(withJSONObject: record), as: UTF8.self)
        let raw = try HealthEngine().blocking { try $0.call("screenJson", [json, Date.now.formatted(HealthEngine.iso), "test", "{}"]) }
        return try XCTUnwrap((JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])?["myData"] as? [String: Any])
    }

    private func decoded(_ myData: [String: Any]) throws -> MyData {
        try JSONDecoder().decode(MyData.self, from: JSONSerialization.data(withJSONObject: myData))
    }

    /// US-77 AC46: a calculated eGFR's row opens creatinine's page, and that page shows the eGFR: its value, unit, day,
    /// source and the value before it, plain. A lab eGFR opens its own history, so creatinine's page shows none; nor
    /// does any page from an engine that does not name one.
    func testCreatininesPageShowsTheCalculatedEgfr_US77_AC46() throws {
        let creatinines = [ReviewFixesTests.lab("c1", "creatinine", 120, "µmol/L", "2026-03-01", core: true),
                           ReviewFixesTests.lab("c2", "creatinine", 135, "µmol/L", "2026-08-10", core: true)]
        let data = try drawn(labs: creatinines)
        let creatinine = try XCTUnwrap(data.bloodTests.first { $0.metric == "creatinine" })
        let egfr = try XCTUnwrap(data.egfr?.value, "two creatinines work out an eGFR")
        XCTAssertNotNil(egfr.previous, "and the one before it")
        XCTAssertEqual(egfr.source, "calculated")
        XCTAssertEqual(MetricDetailView.egfrShown(on: creatinine, in: data), egfr)
        let row = MyDataView.egfrValueRow(egfr)
        XCTAssertEqual(row.value, egfr.value)
        XCTAssertEqual(row.unit, egfr.unit)
        XCTAssertEqual(row.day, egfr.day)
        XCTAssertEqual(row.target, "Calculated")
        XCTAssertEqual(row.previous, egfr.previous)
        XCTAssertNil(MetricDetailView.egfrShown(on: try XCTUnwrap(data.vitals.first), in: data), "only the page the engine names")

        var older = data
        older.planRows = nil
        XCTAssertNil(MetricDetailView.egfrShown(on: creatinine, in: older), "an engine without the field: no eGFR on the page")

        // A later engine's egfrOnPage of the wrong type reads as none; the rest of the plan rows still read.
        var raw = try screenMyData(labs: creatinines)
        var rows = try XCTUnwrap(raw["planRows"] as? [String: Any])
        rows["egfrOnPage"] = 7
        raw["planRows"] = rows
        let odd = try decoded(raw)
        XCTAssertNotNil(odd.planRows?.value, "the plan rows still read")
        XCTAssertNil(MetricDetailView.egfrShown(on: creatinine, in: odd))

        let lab = try drawn(labs: creatinines + [ReviewFixesTests.lab("e1", "egfr", 72, "mL/min/1.73m²", "2026-09-01")])
        XCTAssertEqual(lab.egfr?.value?.source, "lab")
        XCTAssertNil(MetricDetailView.egfrShown(on: try XCTUnwrap(lab.bloodTests.first { $0.metric == "creatinine" }), in: lab),
                     "a lab eGFR's row opens its own page")
    }

    /// US-77 AC47: a value page with one reading day shows the value alone with a line on when a trend shows; with two
    /// days the chart and its range picker return.
    func testOneReadingDayDrawsNoChart_US77_AC47() throws {
        let engine = try HealthEngine()
        let now = self.now
        var record = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        let add = { (day: String, value: Double, record: String) throws -> String in
            let outcome = try engine.blocking { [now] in try $0.apply(.add(metric: "hba1c", value: value, day: day), to: record, now: now, deviceId: "test") }
            return try XCTUnwrap(outcome.record)
        }
        let chart = { (record: String) throws -> ChartData in
            ChartData(try engine.blocking { [now] in try $0.history(recordJSON: record, metric: "hba1c", now: now, deviceId: "test") })
        }
        record = try add("2026-08-10", 43, record)
        XCTAssertEqual(try chart(record).history.singleReadingLine?.value, "A trend shows once there is another value.")
        record = try add("2026-10-01", 41, record)
        XCTAssertNil(try chart(record).history.singleReadingLine)
    }

    /// US-77 AC47: the page reads the engine's line as it is sent. Absent, null or wrong-typed, the line reads as nil,
    /// so the page draws the chart as before, and the rest of the history answer still reads.
    func testSingleReadingLineReadsLeniently_US77_AC47() throws {
        let row = #"{"id":"r1","value":"43","day":"2026-08-10","status":"active","current":true,"correction":false}"#
        let history = { (extra: String) throws -> MetricHistory in
            let json = #"{"metric":"hba1c","label":"HbA1c","unit":"mmol/mol","rows":[\#(row)],"excluded":false\#(extra)}"#
            return try JSONDecoder().decode(MetricHistory.self, from: Data(json.utf8))
        }
        XCTAssertEqual(try history(#","singleReadingLine":"A trend shows once there is another value.""#).singleReadingLine?.value,
                       "A trend shows once there is another value.", "present: the engine's exact line")
        XCTAssertNil(try history("").singleReadingLine?.value, "absent: the chart path")
        XCTAssertNil(try history(#","singleReadingLine":null"#).singleReadingLine?.value, "null: the chart path")
        let wrong = try history(#","singleReadingLine":5"#)
        XCTAssertNil(wrong.singleReadingLine?.value, "wrong-typed: the chart path")
        XCTAssertEqual(wrong.rows.map(\.day), ["2026-08-10"], "the rest of the answer still reads")
    }

    func testLimitAndHalfPressureTakeSingleReadingBranch_US77_AC47() throws {
        for (metric, fields, word) in [
            ("ldl", #""value":"< 5","bound":5"#, "value"),
            ("blood_pressure", #""value":"138/–","systolic":"138","systolicValue":138"#, "reading")
        ] {
            let row = #"{"id":"r1","day":"2026-08-10","status":"active","current":true,"correction":false,\#(fields)}"#
            let line = "A trend shows once there is another \(word)."
            let json = #"{"metric":"\#(metric)","label":"\#(metric)","unit":"","rows":[\#(row)],"excluded":false,"singleReadingLine":"\#(line)"}"#
            let chart = ChartData(try JSONDecoder().decode(MetricHistory.self, from: Data(json.utf8)))
            XCTAssertNotNil(chart.last, metric)
            XCTAssertEqual(chart.history.singleReadingLine?.value, line)
        }
    }

    /// US-73 AC22: blood pressure's two chart lines differ in stroke, solid then dashed, not only in two related reds;
    /// a one-line chart stays solid.
    func testBloodPressuresTwoLinesDifferInStroke_US73_AC22() {
        let styles = MetricChart.lineStyles(for: MyData.bloodPressure)
        XCTAssertEqual(styles.count, MetricChart.colors(for: MyData.bloodPressure).count, "one stroke a line")
        XCTAssertTrue(styles[0].dash.isEmpty, "systolic solid")
        XCTAssertFalse(styles[1].dash.isEmpty, "diastolic dashed")
        XCTAssertTrue(MetricChart.lineStyles(for: "weight").allSatisfy { $0.dash.isEmpty })
    }

    // MARK: Layout (US-73)

    /// A plan card whose description runs to several lines, with sources behind its tap (none with `evidence` false).
    private func longCard(evidence: Bool = true) throws -> PlanCard {
        let description = "About 89g of protein a day (based on 73.8 kg). With lower kidney function, protein needs are often lower, "
            + "so ask your doctor before you raise it. Spread it across the day's meals."
        let sources = evidence ? #","reason":"Why","references":[{"label":"Ref A","url":"https://example.org/a"}]"# : ""
        let json = #"{"id":"protein-target","category":"nutrition","priority":"info","title":"Daily protein: 89g","description":"\#(description)"\#(sources)}"#
        return PlanCard(category: "nutrition", priority: "info", suggestions: [try JSONDecoder().decode(Suggestion.self, from: Data(json.utf8))])
    }

    /// A window of `size` showing `view`, settled; the caller hides it.
    private func window(_ view: some View, size: CGSize, style: UIUserInterfaceStyle = .light, category: UIContentSizeCategory = .large) throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: size)
        window.overrideUserInterfaceStyle = style
        window.traitOverrides.preferredContentSizeCategory = category
        let host = UIHostingController(rootView: view)
        host.safeAreaRegions = []
        window.rootViewController = host
        window.makeKeyAndVisible()
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.5))
        return window
    }

    /// US-73 AC18: a card is closed to its title, which keeps the person's number ("Daily protein: 89g"), and shows none of
    /// its description; opened, it shows the whole description, nothing ending in "…".
    func testACardIsClosedToItsTitleAndOpensToItsWholeDescription_US73_AC18() throws {
        guard #available(iOS 18, *) else { throw XCTSkip("Text.Layout.isTruncated needs iOS 18") }
        let closed = CutProbe()
        let card = PlanCardView(card: try longCard()).frame(width: 343).textRenderer(closed)
        let shownClosed = try window(card.fixedSize(horizontal: false, vertical: true), size: CGSize(width: 375, height: 800))
        defer { shownClosed.isHidden = true }
        XCTAssertGreaterThan(closed.log.drawn, 0)
        XCTAssertEqual(closed.log.cut, 0, "the title is not cut short")
        XCTAssertEqual(closed.log.lines, 1, "closed: the title's one line, no description")

        let open = CutProbe()
        let opened = SuggestionDetails(suggestion: try XCTUnwrap(try longCard().suggestions.first)).frame(width: 343).textRenderer(open)
        let shownOpen = try window(opened.fixedSize(horizontal: false, vertical: true), size: CGSize(width: 375, height: 800))
        defer { shownOpen.isHidden = true }
        XCTAssertEqual(open.log.cut, 0, "no text cut short")
        XCTAssertGreaterThan(open.log.lines, 2, "opened: the description runs past two lines")
    }

    /// US-73 AC25: a closed card whose text holds a safety line says "Read before starting" under its title, drawn in the
    /// closed row as more text than the title alone; a card without the mark, or with one that does not read, says nothing more.
    func testAClosedCardWithACautionSaysSoUnderItsTitle_US73_AC25() throws {
        func suggestion(_ caution: String?) throws -> Suggestion {
            let mark = caution.map { #","caution":\#($0)"# } ?? ""
            let json = #"{"id":"supplement-omega3","category":"supplements","priority":"info","title":"Omega-3","description":"Text."\#(mark)}"#
            return try JSONDecoder().decode(Suggestion.self, from: Data(json.utf8))
        }
        XCTAssertEqual(try suggestion("true").cautionLine, "Read before starting")
        XCTAssertNil(try suggestion("false").cautionLine)
        XCTAssertNil(try suggestion(nil).cautionLine, "no mark (an older engine): no line")
        XCTAssertNil(try suggestion(#""yes""#).cautionLine, "a mark that does not read: no line, and the card still reads")

        guard #available(iOS 18, *) else { throw XCTSkip("the drawn check needs iOS 18's TextRenderer") }
        func drawnTexts(_ s: Suggestion) throws -> Int {
            let probe = CutProbe()
            let card = PlanCardView(card: PlanCard(category: "supplements", priority: "info", suggestions: [s])).frame(width: 343).textRenderer(probe)
            let shown = try window(card.fixedSize(horizontal: false, vertical: true), size: CGSize(width: 375, height: 800))
            defer { shown.isHidden = true }
            XCTAssertEqual(probe.log.cut, 0, "nothing cut short")
            return probe.log.drawn
        }
        XCTAssertGreaterThan(try drawnTexts(try suggestion("true")), try drawnTexts(try suggestion(nil)), "closed: the title, then the caution line drawn too")
    }

    /// US-73 AC19: My health draws what the person takes and the add control first, under "What you take", then the
    /// general cards under "About supplements", in `SupplementParts`' order, which the topic is drawn from. The add reads
    /// "Add a supplement" with none taken and "Add another supplement" with one. A layout that does not read (a string,
    /// or an object missing a key) leaves the rest of the screen readable and draws the earlier order.
    func testSupplementsAreDrawnYoursFirst_US73_AC19() throws {
        let none = SupplementParts(try XCTUnwrap(try decoded(try screenMyData()).supplements.layout?.value))
        XCTAssertEqual(none, SupplementParts(SupplementLayout(order: ["taking", "cards"], taking: "What you take", cards: "About supplements", add: "Add a supplement")))
        XCTAssertTrue(none.takingFirst, "the list and the add control before the cards")
        XCTAssertEqual(none.takingHeading, "What you take")
        XCTAssertEqual(none.cardsHeading, "About supplements")
        XCTAssertEqual(none.add, "Add a supplement")

        let omega = ["id": "omega3-1", "supplementKey": "omega3", "supplementName": "Omega-3", "doseValue": 1, "doseUnit": "g", "status": "active",
                     "startedAt": "2026-08-01", "changeType": "started", "updatedAt": "2026-08-01T08:00:00Z", "lamport": 1] as [String: Any]
        let one = try decoded(try screenMyData(supplements: [omega]))
        XCTAssertEqual(one.supplements.active.count, 1)
        XCTAssertEqual(SupplementParts(one.supplements.layout?.value).add, "Add another supplement")

        let earlier = SupplementParts(nil)
        XCTAssertFalse(earlier.takingFirst, "no layout: the cards, then the list")
        XCTAssertNil(earlier.takingHeading)
        XCTAssertNil(earlier.cardsHeading)
        XCTAssertEqual(earlier.add, "Add another supplement")
        for odd: Any in ["What you take", ["order": ["taking", "cards"], "taking": "What you take", "add": "Add a supplement"]] {
            var raw = try screenMyData()
            var supplements = try XCTUnwrap(raw["supplements"] as? [String: Any])
            supplements["layout"] = odd
            raw["supplements"] = supplements
            let data = try decoded(raw)
            XCTAssertNil(data.supplements.layout?.value, "\(odd): does not read")
            XCTAssertEqual(SupplementParts(data.supplements.layout?.value), earlier, "\(odd): the earlier order")
        }
    }

    /// US-73 AC20: an opened card's description is drawn in the primary ink, not faint grey: in light appearance its
    /// darkest strokes are near black, in dark near white. Read from the drawn pixels of the description's last line.
    func testACardsDescriptionIsDrawnInThePrimaryInk_US73_AC20() throws {
        let suggestion = try XCTUnwrap(try longCard(evidence: false).suggestions.first)
        for style in [UIUserInterfaceStyle.light, .dark] {
            let view = SuggestionDetails(suggestion: suggestion).frame(width: 343).fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(Color(.systemGroupedBackground))
            let shown = try window(view, size: CGSize(width: 375, height: 500), style: style)
            defer { shown.isHidden = true }
            let format = UIGraphicsImageRendererFormat(for: shown.traitCollection)
            format.preferredRange = .standard
            let image = UIGraphicsImageRenderer(bounds: shown.bounds, format: format).image { _ in
                shown.drawHierarchy(in: shown.bounds, afterScreenUpdates: true)
            }
            let cg = try XCTUnwrap(image.cgImage)
            let bytes = try XCTUnwrap(CFDataGetBytePtr(cg.dataProvider?.data))
            let (stride, step) = (cg.bytesPerRow, cg.bitsPerPixel / 8)
            let grey = { (x: Int, y: Int) in (0..<3).map { Int(bytes[y * stride + x * step + $0]) }.reduce(0, +) / 3 }
            let ground = grey(cg.width / 2, 2) // the card's own ground, above its words
            // The last row with ink is the description's last line (with no evidence, the opened part ends with it).
            let inked = (0..<cg.height).filter { y in (0..<cg.width).contains { abs(grey($0, y) - ground) > 60 } }
            let last = try XCTUnwrap(inked.last)
            let band = inked.filter { $0 > last - Int(12 * image.scale) }
            let values = band.flatMap { y in (0..<cg.width).map { grey($0, y) } }
            if style == .light {
                XCTAssertLessThan(try XCTUnwrap(values.min()), 80, "light: the description's ink is near black")
            } else {
                XCTAssertGreaterThan(try XCTUnwrap(values.max()), 200, "dark: the description's ink is near white")
            }
        }
    }

    /// US-73 AC21: every reference link, jump pill and top icon is a target at least 44 points tall (the icons 44 wide
    /// too), at the default size and the smallest text size.
    func testLinksPillsAndTopIconsAre44PointTargets_US73_AC21() throws {
        let references = (1...4).map { Suggestion.Reference(label: "Author et al., 200\($0)", url: URL(string: "https://example.org/\($0)")!) }
        for category in [UIContentSizeCategory.large, .extraSmall] {
            let links = UIHostingController(rootView: EvidenceDetails(reason: nil, guidelines: [], references: references)
                .environment(\.dynamicTypeSize, DynamicTypeSize(category) ?? .large))
            XCTAssertGreaterThanOrEqual(links.sizeThatFits(in: CGSize(width: 343, height: 2000)).height, 4 * 44, "\(category.rawValue): four links")
            let pill = UIHostingController(rootView: Button("Blood tests") {}.buttonStyle(JumpPillStyle(tint: .green))
                .environment(\.dynamicTypeSize, DynamicTypeSize(category) ?? .large))
            XCTAssertGreaterThanOrEqual(pill.sizeThatFits(in: CGSize(width: 120, height: 200)).height, 44, "\(category.rawValue): a pill")
            let icon = UIHostingController(rootView: TopIcon(title: "Settings", systemImage: "person.crop.circle")
                .environment(\.dynamicTypeSize, DynamicTypeSize(category) ?? .large))
            let fit = icon.sizeThatFits(in: CGSize(width: 200, height: 200))
            XCTAssertGreaterThanOrEqual(fit.height, 44, "\(category.rawValue): an icon's height")
            XCTAssertGreaterThanOrEqual(fit.width, 44, "\(category.rawValue): an icon's width")
        }
    }
}

/// Draws text as usual and logs the draws, those cut short, and the most lines one text took.
@available(iOS 18.0, *)
private struct CutProbe: TextRenderer {
    final class Log {
        var drawn = 0, cut = 0, lines = 0
    }
    let log = Log()

    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        log.drawn += 1
        if layout.isTruncated { log.cut += 1 }
        log.lines = max(log.lines, layout.count)
        for line in layout { context.draw(line) }
    }
}
