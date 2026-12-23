import XCTest
@testable import HealthRoadmap

/// US-56 AC8, AC16: the VO2 max fitness bands. The engine serves the person's bands on My data
/// (`vo2Bands`: health-core vo2max-bands.ts, its table, labels, note, ages and sexes tested in
/// vo2max-bands.test.ts and packages/health-core/test/vo2-bands.test.ts); the app places a value in the bands it
/// is sent and draws their words as sent.
final class Vo2MaxBandsTests: XCTestCase {
    private let now = try! Date("2026-10-21T08:00:00.000Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))

    /// A row as the engine sends it.
    private static func row(_ json: String) -> Vo2MaxBands {
        try! JSONDecoder().decode(Vo2MaxBands.self, from: Data(json.utf8))
    }

    /// A man aged 40 to 49.
    private let men40 = row(#"{"sex":"male","fromAge":40,"toAge":49,"p20":26.7,"p50":35.3,"p80":45.2,"note":"N","bands":[{"band":"low","label":"Low","from":null,"below":26.7},{"band":"belowAverage","label":"Below Average","from":26.7,"below":35.3},{"band":"aboveAverage","label":"Above Average","from":35.3,"below":45.2},{"band":"high","label":"High","from":45.2,"below":null}]}"#)
    /// A woman aged 40 to 49.
    private let women40 = row(#"{"sex":"female","fromAge":40,"toAge":49,"p20":19.7,"p50":25.7,"p80":33,"note":"N","bands":[{"band":"low","label":"Low","from":null,"below":19.7},{"band":"belowAverage","label":"Below Average","from":19.7,"below":25.7},{"band":"aboveAverage","label":"Above Average","from":25.7,"below":33},{"band":"high","label":"High","from":33,"below":null}]}"#)
    /// A man aged 80 to 89: Apple's 18 sits above FRIEND's median of 17.6, so no Below Average.
    private let men80 = row(#"{"sex":"male","fromAge":80,"toAge":89,"p20":18,"p50":17.6,"p80":21.4,"note":"N","bands":[{"band":"low","label":"Low","from":null,"below":18},{"band":"aboveAverage","label":"Above Average","from":18,"below":21.4},{"band":"high","label":"High","from":21.4,"below":null}]}"#)

    /// US-56 AC16: the bands, their labels and the note under the legend come from the engine
    /// (health-core), byte for byte as the app showed them before the move; the app has no copy.
    func testTheBandsLabelsAndNoteComeFromTheEngine_US56_AC16() throws {
        let engine = try HealthEngine()
        let now = self.now
        var record = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        let outcome = try engine.blocking { [now, record] in try $0.apply(.profile(sex: "female", birthYear: 1984, birthMonth: 6), to: record, now: now, deviceId: "test") }
        record = try XCTUnwrap(outcome.record)
        let bands = try XCTUnwrap(engine.blocking { [now, record] in try $0.myData(recordJSON: record, now: now, deviceId: "test") }.vo2Bands?.value)
        XCTAssertEqual(bands.title, "women aged 40 to 49")
        XCTAssertEqual(bands.present.map(\.label), ["Low", "Below Average", "Above Average", "High"])
        XCTAssertEqual(bands.present.map { bands.range($0) }, ["Below 19.7", "19.7 to 25.6", "25.7 to 32.9", "33.0 and above"])
        XCTAssertEqual(bands.note, "These bands compare your VO2 max with people of your age and sex in the FRIEND registry, cut at its 20th, 50th and 80th percentiles (Kaminsky 2022). From age 60, Low uses Apple's Low Cardio Fitness alert line (below 18 for men, 15 for women), which Apple ties to the fitness independent living may need. Apple Watch estimates VO2 max; FRIEND's values come from lab treadmill tests.")
        XCTAssertEqual(bands.band(25.7)?.band, .aboveAverage)
    }

    /// US-56 AC16: an engine before the move sends the cut-points only; the app shows no bands
    /// rather than guessing at them.
    func testAnEngineBeforeTheMoveShowsNoBands_US56_AC16() throws {
        let old = #"{"sex":"female","fromAge":40,"toAge":49,"p20":19.7,"p50":25.7,"p80":33}"#
        XCTAssertNil(try JSONDecoder().decode(Lenient<Vo2MaxBands>.self, from: Data(old.utf8)).value)
    }

    func testTheEnginesRowIsReadLeniently_AC8() throws {
        let sent = #"{"sex":"female","fromAge":40,"toAge":49,"p20":19.7,"p50":25.7,"p80":33,"note":"N","bands":[{"band":"low","label":"Low","from":null,"below":19.7},{"band":"belowAverage","label":"Below Average","from":19.7,"below":25.7},{"band":"aboveAverage","label":"Above Average","from":25.7,"below":33},{"band":"high","label":"High","from":33,"below":null}]}"#
        XCTAssertEqual(try JSONDecoder().decode(Lenient<Vo2MaxBands>.self, from: Data(sent.utf8)).value, women40)
        XCTAssertNil(try JSONDecoder().decode(Lenient<Vo2MaxBands>.self, from: Data(#"{"sex":"female"}"#.utf8)).value, "a malformed row shows no bands")
        XCTAssertNil(try JSONDecoder().decode(Lenient<Vo2MaxBands>.self, from: Data(#""bands""#.utf8)).value)
    }

    func testNoMatchingBandHasNoPosition_AC8a() {
        func holding(_ bands: [Vo2MaxBand]) -> Vo2MaxBands {
            Vo2MaxBands(sex: "male", fromAge: 40, toAge: 49, bands: bands, note: "N")
        }
        XCTAssertNil(holding([]).position(30))
        XCTAssertNil(holding(Array(men40.bands.prefix(3))).position(50))
        XCTAssertNotNil(men40.position(50))
    }

    func testEachBandIncludesItsLowerBound_AC8() {
        XCTAssertEqual(men40.band(26.6)?.band, .low)
        XCTAssertEqual(men40.band(26.7)?.band, .belowAverage)
        XCTAssertEqual(men40.band(35.2)?.band, .belowAverage)
        XCTAssertEqual(men40.band(35.3)?.band, .aboveAverage)
        XCTAssertEqual(men40.band(45.1)?.band, .aboveAverage)
        XCTAssertEqual(men40.band(45.2)?.band, .high)
    }

    func testAValueIsPlacedShownAndPlottedAtOneRoundedValue_AC8() {
        // 35.27 shows as 35.3: Above Average. 26.64 shows as 26.6: Low. At a tie the value
        // rounds to even: 35.25 is 35.2 (Below Average), 26.65 is 26.6 (Low), 45.15 is 45.2 (High).
        XCTAssertEqual(Vo2MaxBands.shown(35.27), 35.3)
        XCTAssertEqual(men40.band(35.27)?.band, .aboveAverage)
        XCTAssertEqual(men40.band(26.64)?.band, .low)
        XCTAssertEqual(men40.band(35.25)?.band, .belowAverage)
        XCTAssertEqual(men40.band(26.65)?.band, .low)
        XCTAssertEqual(men40.band(45.15)?.band, .high)
        for value in [35.25, 26.65, 45.15, 35.27, 26.64, 33.05, 19.65] {
            XCTAssertEqual(LiveMetric.vo2Max.text(value), Vo2MaxBands.shown(value).formatted(.number.precision(.fractionLength(1))), "\(value) shows as it is placed")
        }
    }

    func testTheLegendGivesEachBandsRangeAsShown_AC8() throws {
        XCTAssertEqual(women40.title, "women aged 40 to 49")
        XCTAssertEqual(women40.present.map { women40.range($0) }, ["Below 19.7", "19.7 to 25.6", "25.7 to 32.9", "33.0 and above"])
        XCTAssertEqual(women40.spoken(women40.present[2]), "Above Average, 25.7 to 32.9 millilitres per kilogram per minute")
        XCTAssertEqual(women40.spoken(women40.present[0]), "Low, below 19.7 millilitres per kilogram per minute", "lower case mid-sentence")
    }

    func testTheChartShowsEveryBandAndEveryValue_AC8() {
        let domain = men40.yDomain(values: [38, 41])
        XCTAssertLessThan(domain.lowerBound, 26.7)
        XCTAssertGreaterThan(domain.upperBound, 45.2)
        let wide = men40.yDomain(values: [12, 60])
        XCTAssertLessThan(wide.lowerBound, 12)
        XCTAssertGreaterThan(wide.upperBound, 60)
        // Each band's shading runs from its lower bound to the next one's, the outer two to the axis.
        XCTAssertEqual(men40.shade(men40.present[0], in: domain), domain.lowerBound...26.7)
        XCTAssertEqual(men40.shade(men40.present[1], in: domain), 26.7...35.3)
        XCTAssertEqual(men40.shade(men40.present[3], in: domain), 45.2...domain.upperBound)
        XCTAssertEqual(men40.cuts, [26.7, 35.3, 45.2])
    }

    func testVoiceOverHearsTheBandsInTheAudioGraph_AC8() throws {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let now = try Date("2026-10-26T12:00:00Z", strategy: .iso8601)
        let geometry = LiveChartGeometry(range: .sixMonths, now: now, calendar: utc, first: nil)
        let described = LiveChartDescriptor(metric: .vo2Max, points: [], geometry: geometry, from: geometry.windowStart, bands: women40)
        XCTAssertEqual(described.summary, "Fitness bands for women aged 40 to 49: High, 33.0 and above millilitres per kilogram per minute; Above Average, 25.7 to 32.9 millilitres per kilogram per minute; Below Average, 19.7 to 25.6 millilitres per kilogram per minute; Low, below 19.7 millilitres per kilogram per minute.")
        XCTAssertNil(LiveChartDescriptor(metric: .vo2Max, points: [], geometry: geometry, from: geometry.windowStart).summary)
    }

    /// Brad 2026-10-27: from 60 the Low line is Apple's. For men 80 to 89, 18 sits above FRIEND's
    /// median of 17.6, so the engine sends no Below Average: the legend and the shading leave it out.
    func testAnEmptyBandIsLeftOut_AC8() {
        XCTAssertEqual(men80.present.map(\.band), [.low, .aboveAverage, .high])
        XCTAssertEqual(men80.band(17.9)?.band, .low)
        XCTAssertEqual(men80.band(18)?.band, .aboveAverage)
        XCTAssertEqual(men80.band(21.3)?.band, .aboveAverage)
        XCTAssertEqual(men80.band(21.4)?.band, .high)
        XCTAssertEqual(men80.present.map { men80.range($0) }, ["Below 18.0", "18.0 to 21.3", "21.4 and above"])
        let domain = men80.yDomain(values: [19])
        XCTAssertEqual(men80.shade(men80.present[0], in: domain), domain.lowerBound...18)
        XCTAssertEqual(men80.shade(men80.present[1], in: domain), 18...21.4)
        XCTAssertEqual(men80.cuts, [18, 21.4], "no rule at the hidden median")
        let geometry = LiveChartGeometry(range: .sixMonths, now: .now, calendar: .current, first: nil)
        XCTAssertFalse(LiveChartDescriptor(metric: .vo2Max, points: [], geometry: geometry, from: geometry.windowStart, bands: men80).summary?.contains("Below Average") ?? true)
    }

    func testTheCardSaysTheBand_AC8() throws {
        let card = LiveCard(value: 38.4, date: try Date("2026-10-20T12:00:00Z", strategy: .iso8601), trend: [])
        XCTAssertEqual(LiveCardView.spoken(.vo2Max, card: card, when: "Tuesday", band: men40.band(38.4)),
                       "VO2 max, \(LiveMetric.vo2Max.text(38.4)) millilitres per kilogram per minute, Tuesday, Above Average")
        XCTAssertEqual(LiveCardView.spoken(.vo2Max, card: card, when: "Tuesday", band: men40.position(card.value)?.band),
                       "VO2 max, \(LiveMetric.vo2Max.text(38.4)) millilitres per kilogram per minute, Tuesday, Above Average")
        XCTAssertEqual(LiveCardView.spoken(.vo2Max, card: card, when: "Tuesday", band: nil),
                       "VO2 max, \(LiveMetric.vo2Max.text(38.4)) millilitres per kilogram per minute, Tuesday")
    }
}
