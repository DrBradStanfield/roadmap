import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-25 AC2, US-77: the app lays the record plan out through health-core's `planSections`, as the web lays out
/// its plan, and every card keeps its evidence.
final class PlanLayoutTests: XCTestCase {
    // Pinned, like EngineParityTests: due dates and ages depend on the day.
    private let now = Date(timeIntervalSince1970: 1_792_585_800) // 2026-10-21T12:30:00Z

    private func sample() throws -> String {
        let fixtures = Bundle(for: Self.self)
        return try String(contentsOf: XCTUnwrap(fixtures.url(forResource: "sample.record", withExtension: "json")), encoding: .utf8)
    }

    /// The Plan tab's sections and tiles, through the door the app uses.
    private func view(units: String = "{}") throws -> (sections: [PlanSection], tiles: [StatTile]) {
        let record = try sample()
        return try HealthEngine(bundle: .main).blocking { [now] in try $0.planView(record: record, units: units, now: now, deviceId: "layout-test") }
    }

    /// US-25 AC30: the disclaimer's words, naming Dr Brad's views; the record's last sentences are a draft (2026-12-10). A
    /// LocalizedStringKey keeps its text in a `key` child.
    @MainActor
    func testTheDisclaimerIsTheApprovedSentence_US25_AC30() {
        let key = Mirror(reflecting: PlanText.disclaimer).children.first { $0.label == "key" }?.value as? String
        XCTAssertEqual(key, "**Disclaimer:** This tool is for educational purposes only and is not a substitute for professional medical advice. Always consult with your healthcare provider before making any health decisions. General information based on published guidelines and Dr Brad's views. It may not apply to your individual situation.")
    }

    /// US-77: the record plan's cards for the sample, in planSections' order: prompts and the screening cards the
    /// authority's rule gives, the always-shown lifestyle cards, skin and supplements; no medicine or result card.
    func testSampleRecordLaysOutTheRecordPlan() throws {
        let sections = try view().sections
        let layout = sections.map { section in (section.title, section.cards.map { $0.suggestions.map(\.id) }) }

        XCTAssertEqual(layout.map(\.0), ["Next Steps", "Foundation", "Skin Health", "Supplements"])
        XCTAssertEqual(layout[0].1, [["measure-waist"], ["screening-cervical"]])
        XCTAssertEqual(layout[1].1, [
            ["protein-target", "low-salt", "fiber", "lipid-diet", "reduce-alcohol"],
            ["exercise-cardio"], ["exercise-strength"], ["exercise-movement"],
            ["sleep-schedule"], ["sleep-cool-room"], ["sleep-dark-room"], ["sleep-light-evening"],
            ["screening-breast"],
        ])
        XCTAssertEqual(layout[2].1, [["skin-moisturizer"], ["skin-sunscreen"], ["skin-retinoid"], ["skin-advanced"]])
        let ids = layout.flatMap { $0.1.flatMap { $0 } }
        XCTAssertFalse(ids.contains { $0.hasPrefix("med-") || $0.hasPrefix("weight-med") || $0.hasPrefix("bp-") }, "no medicine or result card")
    }

    func testEveryCardKeepsItsEvidenceAndIngredients() throws {
        let record = try sample()
        let planJSON = try HealthEngine(bundle: .main).blocking { [now] in try $0.plan(recordJSON: record, now: now, deviceId: "layout-test") }
        let raw = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(planJSON.utf8)) as? [String: Any])
        let rawSuggestions = try XCTUnwrap(raw["suggestions"] as? [[String: Any]], "the record plan's suggestions")

        let shown = try view().sections.flatMap(\.cards).flatMap(\.suggestions)

        for rawSuggestion in rawSuggestions {
            let id = try XCTUnwrap(rawSuggestion["id"] as? String)
            let suggestion = try XCTUnwrap(shown.first { $0.id == id }, "\(id) is not on screen")
            XCTAssertEqual(suggestion.reason, rawSuggestion["reason"] as? String, id)
            XCTAssertEqual(suggestion.link?.absoluteString, rawSuggestion["link"] as? String, id)
            XCTAssertEqual(suggestion.guidelines ?? [], rawSuggestion["guidelines"] as? [String] ?? [], id)
            XCTAssertEqual(suggestion.ingredients ?? [], rawSuggestion["ingredients"] as? [String] ?? [], id)
            let rawReferences = rawSuggestion["references"] as? [[String: String]] ?? []
            XCTAssertEqual(suggestion.references?.map(\.label) ?? [], rawReferences.compactMap { $0["label"] }, id)
            XCTAssertEqual(suggestion.references?.map(\.url.absoluteString) ?? [], rawReferences.compactMap { $0["url"] }, id)
        }
    }

    /// US-25 AC10b (App Review 1.4.1): a closed card marks "Sources" exactly when its suggestion
    /// has references; one with none or an empty list shows nothing new.
    func testACardMarksSourcesOnlyWhenItHasReferences_US25_AC10b() throws {
        let shown = try view().sections.flatMap(\.cards).flatMap(\.suggestions)
        XCTAssertTrue(shown.contains(where: \.hasSources), "the sample has cited cards")
        for suggestion in shown {
            XCTAssertEqual(suggestion.hasSources, !(suggestion.references ?? []).isEmpty, suggestion.id)
        }
        func decoded(_ references: String) throws -> Suggestion {
            let json = #"{"id":"x","category":"general","priority":"info","title":"T","description":"D"\#(references)}"#
            return try JSONDecoder().decode(Suggestion.self, from: Data(json.utf8))
        }
        XCTAssertFalse(try decoded("").hasSources)
        XCTAssertFalse(try decoded(#","references":[]"#).hasSources)
        XCTAssertTrue(try decoded(#","references":[{"label":"A guideline","url":"https://example.org/a"}]"#).hasSources)
    }

    /// US-25 AC10b: the education line is the welcome screen's sentence, byte for byte, in one place.
    func testTheEducationLineIsTheApprovedSentence_US25_AC10b() {
        XCTAssertEqual(EducationNote.text, "For education only, not medical advice. Talk to your doctor before you change anything about your health or medicines.")
    }

    /// US-52 AC6h (App Review 1.4.1): the chat consent's first paragraph, in one place. Shown on screen:
    /// ReviewPlacementUITests. My health's line under its title is gone (Brad 2026-12-09).
    func testTheDoctorLinesAreTheDecidedSentences_US73_AC13_US52_AC6h() {
        XCTAssertEqual(EducationNote.chatConsent, "This app is educational and is not medical advice. Always discuss your health with your doctor.")
    }

    /// US-77: the record's plain-number tiles reach the screen as the engine wrote them: no status, no evidence,
    /// each with its "what it is" line. Their wording is pinned in ios/engine/record-no-result-labels.test.ts.
    func testSampleSummaryTilesAreTheRecordsPlainNumbers() throws {
        let tiles = try view(units: #"{"hba1c":"conventional"}"#).tiles

        XCTAssertEqual(tiles.map(\.key), ["bmi", "ibw", "protein"])
        XCTAssertEqual(tiles.map(\.label), ["BMI", "Ideal body weight", "Daily protein"])
        XCTAssertNil(tiles[0].status)
        XCTAssertEqual(tiles[1].status?.label, "for 165 cm height", "ideal body weight names the height it is for")
        XCTAssertNil(tiles[1].status?.tone)
        XCTAssertNil(tiles[2].status)
        for tile in tiles { XCTAssertNil(tile.evidence, tile.key) }
        for tile in tiles { XCTAssertFalse(tile.about.isEmpty, tile.key) }
    }

    /// US-25 AC22 (Brad 2026-10-30): each status reads in the web's colour, normal in the
    /// brand teal-green, every word at WCAG AA (4.5:1) on its capsule, in light and dark.
    func testTileStatusColoursAreTheWebsAndReadable() throws {
        func rgb(_ color: Color, _ style: UIUserInterfaceStyle) -> [CGFloat] {
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
            UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: style)).getRed(&r, green: &g, blue: &b, alpha: &a)
            return [r, g, b]
        }
        func luminance(_ c: [CGFloat]) -> CGFloat {
            let l = c.map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
            return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]
        }
        let tones: [String?] = ["normal", "info", "attention", "urgent", nil]
        for style in [UIUserInterfaceStyle.light, .dark] {
            let card = rgb(Color(.secondarySystemGroupedBackground), style)
            // Color.accentColor is the AccentColor asset; the two paths differ only past 8 bits.
            XCTAssertEqual(rgb(.status("normal"), style).map { Int(($0 * 255).rounded()) },
                           rgb(Color("AccentColor"), style).map { Int(($0 * 255).rounded()) }, "normal is the brand colour")
            XCTAssertEqual(Set(tones.map { rgb(.status($0), style).map { Int($0 * 255) } }).count, tones.count, "five distinct colours")
            for tone in tones {
                let text = rgb(.status(tone), style)
                let capsule: [CGFloat] = zip(text, card).map { $0 * Color.statusFill + $1 * (1 - Color.statusFill) }
                let (a, b) = (luminance(text), luminance(capsule))
                let ratio = (max(a, b) + 0.05) / (min(a, b) + 0.05)
                XCTAssertGreaterThanOrEqual(ratio, 4.5, "\(tone ?? "none") in \(style == .dark ? "dark" : "light")")
            }
        }
    }

    /// Re-check F1: a tile Swift cannot decode leaves no tiles, never a blank plan.
    func testAMalformedTileStillGivesTheSections() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let source = try String(contentsOf: url, encoding: .utf8) + """

        const realScreen = HealthEngine.screenJson;
        HealthEngine = Object.assign({}, HealthEngine, { screenJson: function (r, n, d, u) {
          const screen = JSON.parse(realScreen(r, n, d, u).value); screen.plan.tiles = [{ key: 7 }]; return { ok: true, value: JSON.stringify(screen) };
        } });

        """
        let record = try sample()
        let broken = try HealthEngine(source: source, sourceURL: url).blocking { [now] in
            try $0.planView(record: record, units: "{}", now: now, deviceId: "layout-test")
        }
        XCTAssertEqual(broken.tiles.count, 0)
        XCTAssertEqual(broken.sections.map(\.key), try view().sections.map(\.key))
        XCTAssertFalse(broken.sections.isEmpty)
    }
}
