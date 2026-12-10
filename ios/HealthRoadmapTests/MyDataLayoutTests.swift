import CryptoKit
import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-25 AC17: blood pressure as one reading, height in feet and inches, and the
/// metric page's range picker. The engine's rules run in JavaScriptCore here and
/// in Node in ios/engine/blood-pressure.test.ts.
final class MyDataLayoutTests: XCTestCase {
    private let now = try! Date("2026-10-21T08:00:00.000Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))

    private func record(_ engine: HealthEngine, locale: String = "en-NZ", zone: String = "Pacific/Auckland") throws -> String {
        try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: locale), timeZone: TimeZone(identifier: zone)!) }
    }

    private func rows(_ record: String) throws -> [[String: Any]] {
        try XCTUnwrap((JSONSerialization.jsonObject(with: Data(record.utf8)) as? [String: Any])?["measurements"] as? [[String: Any]])
    }

    /// US-25 AC17: the right-most strip of the chart is visible, so it is pickable.
    func testScrubbingPicksEveryDayInViewIncludingTheRightMostStrip() {
        let days = (0...10).map { Date(timeIntervalSince1970: 1_792_000_000 + Double($0) * 86_400) }
        let week: TimeInterval = 7 * 86_400
        // Daily readings, a week window scrolled to the middle of day 0 (Codex's case): day 7 and
        // day 8 (inside the margin) are pickable, day 0 (before the left edge) is not.
        let scrolled = days[0].addingTimeInterval(43_200)
        let picked = MetricChart.inView(days, scrolledTo: scrolled, window: week)
        XCTAssertTrue(picked.contains(days[7]))
        XCTAssertTrue(picked.contains(days[8]))
        XCTAssertFalse(picked.contains(days[9]))
        XCTAssertFalse(picked.contains(days[0]))
    }

    /// US-25 AC17: a range opens on the newest value, not today.
    func testARangeOpensOnTheNewestValue() {
        let newest = Date(timeIntervalSince1970: 1_792_000_000)
        XCTAssertEqual(ChartRange.month.start(ending: newest), DayText.utc.date(byAdding: .month, value: -1, to: newest))
        XCTAssertEqual(ChartRange.year.start(ending: newest), DayText.utc.date(byAdding: .year, value: -1, to: newest))
    }



    /// US-58 AC4b (2026-10-26): every row opens its page; an empty metric's page has no readings
    /// ("No data yet", "Add your first value"); its About link is the library's (US-77).
    func testAnEmptyMetricOpensAPage_US58() throws {
        let engine = try HealthEngine()
        let empty = try record(engine)
        let history = try engine.blocking { [now] in try $0.history(recordJSON: empty, metric: "apob", now: now, deviceId: "test") }
        let shown = try engine.blocking { [now] in try $0.myData(recordJSON: empty, now: now, deviceId: "test") }
        XCTAssertTrue(history.rows.isEmpty)
        XCTAssertNil(shown.bloodTests.first { $0.metric == "apob" }?.latest)
        XCTAssertEqual(try engine.blocking { try $0.aboutPage(for: "apob") }?.id, "cholesterol-apob")
    }


    /// US-58 AC4: only an https source is a link; any other scheme is shown as text.
    func testOnlyHttpsSourcesAreLinks_US58() throws {
        let decode = { (url: String) in try JSONDecoder().decode(Suggestion.Reference.self, from: Data(#"{"label":"A","url":"\#(url)"}"#.utf8)) }
        XCTAssertEqual(MetricGuide.link(try decode("https://doi.org/10.1/x"))?.host(), "doi.org")
        XCTAssertNil(MetricGuide.link(try decode("http://example.com")))
        XCTAssertNil(MetricGuide.link(try decode("javascript:alert(1)")))
        XCTAssertNil(MetricGuide.link(try decode("tel:123")))
    }

    func testABloodPressureSavesBothHalvesOrNeither() throws {
        let engine = try HealthEngine()
        let empty = try record(engine)
        // A refusal is thrown in the engine's words (US-25 AC49), nothing written.
        XCTAssertThrowsError(try engine.blocking { [now] in try $0.apply(.bloodPressure(systolic: 120, diastolic: 300, day: "2026-10-20", replace: false), to: empty, now: now, deviceId: "test") }) {
            guard case HealthEngine.EngineError.refused = $0 else { return XCTFail("\($0)") }
        }

        let saved = try XCTUnwrap(engine.blocking { [now] in try $0.apply(.bloodPressure(systolic: 120, diastolic: 80, day: "2026-10-20", replace: false), to: empty, now: now, deviceId: "test") }.record)
        XCTAssertEqual(try rows(saved).map { $0["metricType"] as? String }, ["systolic_bp", "diastolic_bp"])
        let shown = try engine.blocking { [now] in try $0.myData(recordJSON: saved, now: now, deviceId: "test") }
        XCTAssertEqual(shown.vitals.map(\.metric), ["weight", "waist", MyData.bloodPressure])
        XCTAssertEqual(shown.vitals.last?.latest?.value, "120/80")
    }

    func testReplacingABloodPressureAsksFirstThenCorrectsTheChangedHalf() throws {
        let engine = try HealthEngine()
        let start = try record(engine)
        let first = try XCTUnwrap(engine.blocking { [now] in try $0.apply(.bloodPressure(systolic: 120, diastolic: 80, day: "2026-10-20", replace: false), to: start, now: now, deviceId: "test") }.record)
        XCTAssertThrowsError(try engine.blocking { [now] in try $0.apply(.bloodPressure(systolic: 125, diastolic: 80, day: "2026-10-20", replace: false), to: first, now: now, deviceId: "test") }) {
            guard case HealthEngine.EngineError.refused(_, .slotOccupied?, .some) = $0 else { return XCTFail("\($0)") }
        }

        let shown = try XCTUnwrap(engine.blocking { [now] in try $0.history(recordJSON: first, metric: MyData.bloodPressure, now: now, deviceId: "test") }.rows.first?.pairIds)
        XCTAssertEqual(shown.count, 2)
        // A replace that names other rows than the day holds is refused (Codex R1).
        XCTAssertThrowsError(try engine.blocking { [now] in try $0.apply(.bloodPressure(systolic: 125, diastolic: 80, day: "2026-10-20", replace: true, seenIds: [shown[0]]), to: first, now: now, deviceId: "test") }) {
            guard case HealthEngine.EngineError.refused(_, .recordChanged?, _) = $0 else { return XCTFail("\($0)") }
        }

        let fixed = try XCTUnwrap(engine.blocking { [now] in try $0.apply(.bloodPressure(systolic: 125, diastolic: 80, day: "2026-10-20", replace: true, seenIds: shown), to: first, now: now, deviceId: "test") }.record)
        let after = try rows(fixed)
        XCTAssertEqual(after.count, 3)
        XCTAssertEqual(after[0]["status"] as? String, "entered-in-error")
        XCTAssertEqual(after[1]["status"] as? String, "active")
        XCTAssertEqual(after[2]["correctsId"] as? String, after[0]["id"] as? String)

        let history = try engine.blocking { [now] in try $0.history(recordJSON: fixed, metric: MyData.bloodPressure, now: now, deviceId: "test") }
        XCTAssertEqual(history.rows.map(\.value), ["125/80", "120/80"])
        XCTAssertEqual(history.rows.first?.systolic, "125")
        XCTAssertEqual(history.rows.first?.diastolic, "80")
    }

    func testAUSHeightIsFeetAndInches() throws {
        let engine = try HealthEngine()
        let empty = try record(engine, locale: "en-US", zone: "America/New_York")
        let saved = try XCTUnwrap(engine.blocking { [now] in try $0.apply(.feetInches(feet: 5, inches: 10), to: empty, now: now, deviceId: "test") }.record)
        let profile = try engine.blocking { [now] in try $0.myData(recordJSON: saved, now: now, deviceId: "test") }.profile
        XCTAssertEqual(profile.feetInches, MyData.FeetInches(feet: 5, inches: 10))
        XCTAssertEqual(profile.feetInches?.text, "5 ft 10 in")

        XCTAssertThrowsError(try engine.blocking { [now] in try $0.apply(.feetInches(feet: 5, inches: 12), to: empty, now: now, deviceId: "test") }) {
            guard case HealthEngine.EngineError.refused = $0 else { return XCTFail("\($0)") }
        }
    }

    // MARK: The range picker

    private func day(_ text: String) -> Date { DayText.date(text)! }

    /// US-25 AC17 (Brad 2026-10-25): no All. The picker offers W, M, 6M and Y, a year at
    /// most, as Apple Health's; the page opens on the narrowest range holding every value,
    /// else a year, and scrolls back across the rest.
    func testThePickerStopsAtAYearAndOpensOnTheNarrowestRangeHoldingEveryValue() {
        XCTAssertEqual(ChartRange.allCases, [.week, .month, .sixMonths, .year])
        // Values across three years: a year, scrolled back for the rest.
        let spread = ["2023-10-01", "2025-06-01", "2026-06-01", "2026-09-01"].map(day)
        XCTAssertEqual(ChartRange.opening(for: spread), .year)
        // Nine months: only a year holds them.
        XCTAssertEqual(ChartRange.opening(for: ["2026-01-01", "2026-09-30", "2026-10-19"].map(day)), .year)
        // Seven weeks: six months.
        XCTAssertEqual(ChartRange.opening(for: ["2026-09-01", "2026-10-19"].map(day)), .sixMonths)
        // Two weeks: a month.
        XCTAssertEqual(ChartRange.opening(for: ["2026-10-05", "2026-10-19"].map(day)), .month)
        // Exactly a week, two days, one value, both halves of one blood pressure: a week.
        XCTAssertEqual(ChartRange.opening(for: ["2026-10-15", "2026-10-21"].map(day)), .week)
        XCTAssertEqual(ChartRange.opening(for: ["2026-10-18", "2026-10-20"].map(day)), .week)
        XCTAssertEqual(ChartRange.opening(for: [day("2026-08-18")]), .week)
        XCTAssertEqual(ChartRange.opening(for: ["2026-08-18", "2026-08-18"].map(day)), .week)
        XCTAssertEqual(ChartRange.opening(for: []), .year)
    }

    func testTheWeekStartsSixDaysBeforeItsLastDay() {
        XCTAssertEqual(ChartRange.week.start(ending: day("2026-10-21")), day("2026-10-15"))
    }

    func testScrubbingPicksTheNearestValue() {
        let dates = ["2026-10-01", "2026-10-10", "2026-10-20"].map(day)
        XCTAssertEqual(ChartRange.nearest(to: day("2026-10-14"), in: dates, by: \.self), day("2026-10-10"))
        XCTAssertEqual(ChartRange.nearest(to: day("2026-12-01"), in: dates, by: \.self), day("2026-10-20"))
        XCTAssertNil(ChartRange.nearest(to: day("2026-10-14"), in: [], by: \.self))
    }

    /// US-25 AC17 (Brad 2026-10-23): each metric has its own graph colour, readable as a
    /// line on its card (about 3:1) in light and dark, and no two metrics share one.
    func testEveryMetricHasItsOwnReadableChartColour() {
        for style in [UIUserInterfaceStyle.light, .dark] {
            let traits = UITraitCollection(userInterfaceStyle: style)
            let card = UIColor.secondarySystemGroupedBackground.resolvedColor(with: traits)
            var seen: [String: String] = [:]
            for metric in MetricChart.palette.keys.sorted() {
                for color in MetricChart.colors(for: metric) {
                    let resolved = UIColor(color).resolvedColor(with: traits)
                    XCTAssertGreaterThanOrEqual(UIColor.contrast(resolved, card), 3, "\(metric) in \(style == .dark ? "dark" : "light")")
                    var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
                    resolved.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
                    let key = [red, green, blue].map { String(format: "%.2f", $0) }.joined(separator: ",")
                    XCTAssertNil(seen[key], "\(metric) shares \(seen[key] ?? "")'s colour")
                    seen[key] = metric
                }
            }
        }
        XCTAssertEqual(MetricChart.colors(for: "unknown"), [.accentColor], "an unmapped metric takes the accent colour")
        XCTAssertEqual(MetricChart.colors(for: MyData.bloodPressure).count, 2, "systolic and diastolic")
    }

    /// US-62 AC8/AC9: a row reads its target and previous value from the engine (health-core's
    /// rowTarget, never worked out here), and a row from an engine before them reads none.
    func testARowReadsItsTargetAndPreviousValueFromTheEngine_US62() throws {
        let engine = try HealthEngine()
        let now = self.now
        let apply = { (edit: RecordEdit, record: String) throws -> String in
            let outcome = try engine.blocking { [now] in try $0.apply(edit, to: record, now: now, deviceId: "test") }
            XCTAssertTrue(outcome.ok)
            return try XCTUnwrap(outcome.record)
        }
        var shown = try record(engine)
        shown = try apply(.profile(sex: "male", birthYear: 1970, height: 180), shown)
        shown = try apply(.add(metric: "ldl", value: 2.9, day: "2026-09-01"), shown)
        shown = try apply(.add(metric: "ldl", value: 3.4, day: "2026-10-01"), shown)
        shown = try apply(.add(metric: "hba1c", value: 38, day: "2026-10-01"), shown)
        let saved = shown
        let raw = try engine.blocking { [now] in try $0.call("screenJson", [saved, now.formatted(HealthEngine.iso), "test", "{}"]) }
        var myData = try XCTUnwrap((JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])?["myData"] as? [String: Any])
        let decoded = try JSONDecoder().decode(MyData.self, from: JSONSerialization.data(withJSONObject: myData))
        let ldl = try XCTUnwrap(decoded.bloodTests.first { $0.metric == "ldl" })
        XCTAssertEqual(ldl.latest?.value, "3.4")
        XCTAssertEqual(ldl.previous, "2.9")
        XCTAssertEqual(ldl.target, "Optimal <1.4", "the web's line under the row (US-77 AC7)")
        XCTAssertNil(decoded.bloodTests.first { $0.metric == "hba1c" }?.previous, "one reading has no previous")

        // An engine before US-62's rows sends neither field: the row draws its date alone.
        let strip = { (rows: Any?) in (rows as? [[String: Any]] ?? []).map { $0.filter { $0.key != "target" && $0.key != "previous" } } }
        myData["bloodTests"] = strip(myData["bloodTests"])
        myData["vitals"] = strip(myData["vitals"])
        let older = try JSONDecoder().decode(MyData.self, from: JSONSerialization.data(withJSONObject: myData))
        let olderLdl = try XCTUnwrap(older.bloodTests.first { $0.metric == "ldl" })
        XCTAssertEqual(olderLdl.latest?.value, "3.4")
        XCTAssertNil(olderLdl.previous)
        XCTAssertNil(olderLdl.target)
    }

    /// US-62 AC8: the section's value column makes room for the widest previous value too, so
    /// a row's bracketed "(74)" never pushes its value out of line.
    func testTheValueColumnHoldsTheWidestPreviousValue_US62() {
        let column = ValueRow.Column([("3.4", "2.9", "mmol/L", nil), ("38", nil, "mmol/mol", nil), (nil, nil, "mmol/L", nil), ("120", "1000", "nmol/L", nil)])
        XCTAssertEqual(column.value, "000")
        XCTAssertEqual(column.previous, "0000")
        XCTAssertEqual(column.unit, "mmol/mol")
        XCTAssertTrue(column.add)
        XCTAssertNil(ValueRow.Column([("3.4", nil, "mmol/L", nil)]).previous)
    }

    /// My data as the engine's one door draws it.
    private func screenMyData(_ engine: HealthEngine, _ record: String) throws -> [String: Any] {
        let now = self.now
        let raw = try engine.blocking { [now] in try $0.call("screenJson", [record, now.formatted(HealthEngine.iso), "test", "{}"]) }
        return try XCTUnwrap((JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])?["myData"] as? [String: Any])
    }

    /// US-77 AC7: the record profile's rows are plain. The engine sends no grade, spoken grade or note for a core
    /// row, however far a value sits from any line, only the web's reference line, and the row says only the value and the one before it.
    func testARowIsPlain_US77() throws {
        let engine = try HealthEngine()
        let now = self.now
        let apply = { (edit: RecordEdit, record: String) throws -> String in
            let outcome = try engine.blocking { [now] in try $0.apply(edit, to: record, now: now, deviceId: "test") }
            XCTAssertTrue(outcome.ok)
            return try XCTUnwrap(outcome.record)
        }
        var shown = try record(engine)
        shown = try apply(.profile(sex: "male", birthYear: 1970, height: 180), shown)
        shown = try apply(.add(metric: "ldl", value: 6.4, day: "2026-10-01"), shown)
        shown = try apply(.add(metric: "hba1c", value: 70, day: "2026-10-01"), shown)
        let myData = try screenMyData(engine, shown)
        for row in (myData["bloodTests"] as? [[String: Any]] ?? []) + (myData["vitals"] as? [[String: Any]] ?? []) {
            for key in ["status", "gradeWords", "note"] { XCTAssertNil(row[key], "\(row["metric"] ?? ""): \(key)") }
        }
        let decoded = try JSONDecoder().decode(MyData.self, from: JSONSerialization.data(withJSONObject: myData))
        let ldl = try XCTUnwrap(decoded.bloodTests.first { $0.metric == "ldl" })
        XCTAssertEqual(ldl.target, "Optimal <1.4", "the same line as for any value")
        XCTAssertEqual(decoded.bloodTests.first { $0.metric == "hba1c" }?.target, "Normal <39")
        XCTAssertEqual(ldl.latest?.value, "6.4")
        XCTAssertEqual(MyDataView.valueRow(ldl, tint: .blue).spokenLabel("6.4", previous: "2.9"), "6.4, previous 2.9")
        XCTAssertEqual(ValueRow.spoken("81", grade: nil, previous: "74"), "81, previous 74")
    }



    /// SHA-256 of trend-range-cases.json's bytes `Sparkline.range` was checked against. After a
    /// regenerated table, check the twin against each changed case, then update this pin.
    static let trendRangeTableSHA256 = "d164c8217f01882b81188ba813e6cd0bea1ec6e8420a4d3cd9d0d6e2141b4d1a"

    /// US-62 AC8a (Brad 2026-11-09): a trend's vertical range is at least ±5% of the latest value,
    /// so 0.57 to 0.58 draws nearly flat while a real change fills the line. The cases are generated
    /// from health-core's `trendRange` (packages/health-core/src/__fixtures__/trend-range-cases.json,
    /// made by trend-range-cases.test.ts, copied here by ios/scripts/build-engine.mjs; US-25 AC43).
    func testATrendsRangeIsAtLeastFivePercentEachWay_US62_AC8a() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "trend-range-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.trendRangeTableSHA256, "the table changed: check Sparkline.range, then update the pin")
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let cases = try XCTUnwrap(table["cases"] as? [[String: Any]])
        XCTAssertFalse(cases.isEmpty)
        for row in cases {
            let points = try XCTUnwrap(row["points"] as? [Double])
            let (low, high) = Sparkline.range(points)
            XCTAssertEqual(low, try XCTUnwrap(row["low"] as? Double), "low of \(points)")
            XCTAssertEqual(high, try XCTUnwrap(row["high"] as? Double), "high of \(points)")
        }
    }

    /// US-62 AC8a: the band a row's trend is drawn over is its ink, capped at 0.8 x its width and
    /// centred, the web's `trendBand`. While the baselines arrive one at a time it can be no band
    /// at all (the last above the first), and then there is none: a backwards range would trap.
    func testARowsTrendBandIsCappedAndCentred_US62_AC8a() throws {
        XCTAssertEqual(ValueRow.trendBand(capTop: 5, baseline: 32, width: 56), 5...32)
        let capped = try XCTUnwrap(ValueRow.trendBand(capTop: 5, baseline: 85, width: 56))
        XCTAssertEqual(capped.upperBound - capped.lowerBound, 44.8, accuracy: 1e-9)
        XCTAssertEqual((capped.lowerBound + capped.upperBound) / 2, 45, accuracy: 1e-9, "centred on the ink")
        XCTAssertNil(ValueRow.trendBand(capTop: 30, baseline: 10, width: 56), "the last baseline not yet read")
        XCTAssertNil(ValueRow.trendBand(capTop: 17 - 12, baseline: 0, width: 56), "only the first baseline read")
        XCTAssertNil(ValueRow.trendBand(capTop: 5, baseline: 9, width: 56), "no room inside the padding")
        XCTAssertNil(ValueRow.trendBand(capTop: 5, baseline: .nan, width: 56))
    }

    /// US-62 AC8a, #1002 R1: under Bold Text the label draws bold, so the room its longest word asks
    /// for (which decides whether the trend keeps its place) is measured bold. Measured regular, a
    /// word that only just fit could break mid-word at XL to XXXL. (The cap height comes from the same
    /// font, but San Francisco's is the same in both weights, so there is nothing to assert there.)
    func testARowMeasuresItsLabelBoldUnderBoldText_US62_AC8a() {
        for size in [DynamicTypeSize.xLarge, .xxLarge, .xxxLarge] {
            let regular = ValueRow.bodyFont(size, .regular), bold = ValueRow.bodyFont(size, .bold)
            XCTAssertEqual(ValueRow.bodyFont(size, nil).fontName, regular.fontName, "no setting measures regular")
            XCTAssertGreaterThan(ValueRow.longestWord("Triglycerides", font: bold), ValueRow.longestWord("Triglycerides", font: regular), "\(size)")
        }
        let font = ValueRow.bodyFont(.xxxLarge, .bold)
        XCTAssertEqual(ValueRow.longestWord("Apolipoprotein-B level", font: font),
                       ceil(("Apolipoprotein-" as NSString).size(withAttributes: [.font: font]).width), "a hyphen ends a word")
    }


    /// US-62 AC8, US-25 AC17: the lab tests beyond the core ones come from the engine as rows, with
    /// the web's label, "Ref" target, newest and previous value and unit.
    func testLabTestRowsComeFromTheEngine_US62() throws {
        let engine = try HealthEngine()
        var file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(try record(engine).utf8)) as? [String: Any])
        let lab = { (id: String, name: String, value: Double, unit: String, day: String, low: Double?, high: Double?) -> [String: Any] in
            ["id": id, "metricName": name, "value": value, "unit": unit,
             "referenceLow": low.map { $0 as Any } ?? NSNull(), "referenceHigh": high.map { $0 as Any } ?? NSNull(),
             "recordedAt": "\(day)T00:00:00.000Z", "createdAt": "\(day)T00:00:00.000Z", "source": "manual", "status": "active", "correctsId": NSNull()]
        }
        file["labValues"] = [lab("f1", "ferritin", 80, "µg/L", "2026-09-01", 30, 400), lab("f2", "ferritin", 112, "µg/L", "2026-10-01", 30, 500),
                             lab("s1", "sodium", 140, "mmol/L", "2026-10-01", nil, 145)]
        let text = String(decoding: try JSONSerialization.data(withJSONObject: file), as: UTF8.self)
        let decoded = try JSONDecoder().decode(MyData.self, from: JSONSerialization.data(withJSONObject: try screenMyData(engine, text)))
        let labs = try XCTUnwrap(decoded.labTests)
        XCTAssertEqual(labs.map(\.label), ["Sodium", "Ferritin"])
        XCTAssertEqual(labs[1].target, "Ref 30–500")
        XCTAssertEqual(labs[1].latest?.value, "112")
        XCTAssertEqual(labs[1].previous, "80")
        XCTAssertEqual(labs[1].unit, "µg/L")
        XCTAssertEqual(labs[0].target, "Ref <145")
        XCTAssertNil(labs[0].previous)
    }
}

extension UIColor {
    /// WCAG contrast ratio of two resolved colours, 1 to 21.
    static func contrast(_ one: UIColor, _ two: UIColor) -> CGFloat {
        func luminance(_ color: UIColor) -> CGFloat {
            var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
            color.getRed(&red, green: &green, blue: &blue, alpha: &alpha)
            let linear = { (c: CGFloat) in c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
            return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
        }
        let (a, b) = (luminance(one), luminance(two))
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }
}
