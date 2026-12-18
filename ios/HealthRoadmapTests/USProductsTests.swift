import Observation
import XCTest
@testable import HealthRoadmap

/// US-61: Dr Brad's products on the plan's supplement cards, for a known adult on a US App
/// Store storefront only. The engine's us-products.ts decides every block, word and place
/// (ios/engine/us-products.test.ts holds the Node side); Swift draws the sections it returns.
@MainActor
final class USProductsTests: XCTestCase {
    private let now = try! Date("2026-10-21T08:00:00.000Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "US Products \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
    }

    /// A record with sex and height, and the birth year given (nil: an unknown age).
    private func record(_ engine: HealthEngine, birthYear: Int?) throws -> String {
        let empty = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        let outcome = try engine.blocking { [now] in try $0.apply(.profile(sex: "female", birthYear: birthYear, birthMonth: birthYear == nil ? nil : 1, height: 165), to: empty, now: now, deviceId: "test") }
        return try XCTUnwrap(outcome.record)
    }

    private func sections(_ engine: HealthEngine, _ record: String, isUS: Bool) throws -> [PlanSection] {
        engine.blocking { $0.useStorefront(isUS: isUS) }
        return try engine.blocking { [now] in try $0.planView(record: record, units: "{}", now: now, deviceId: "test") }.sections
    }

    private func suggestions(_ sections: [PlanSection]) -> [Suggestion] { sections.flatMap(\.cards).flatMap(\.suggestions) }

    func testAUSAdultSeesABlockOnEachMappedSupplementCardAndOneOwnershipLine_US61() throws {
        let engine = try HealthEngine()
        let adult = try record(engine, birthYear: 1970)
        let shown = try sections(engine, adult, isUS: true)
        let supplements = try XCTUnwrap(shown.first { $0.key == "supplements" })
        let products = supplements.cards.flatMap(\.suggestions).map { ($0.id, $0.usProduct?.name) }
        XCTAssertEqual(products.first { $0.0 == "supplement-micronutrient-base" }?.1, "MicroVitamin+")
        XCTAssertEqual(products.first { $0.0 == "supplement-sleep" }?.1, "Sleep")
        XCTAssertEqual(products.first { $0.0 == "supplement-omega3" }.map { $0.1 }, .some(nil), "omega-3 gets no product (AC6)")
        // AC8: the product page with the fixed iPhone UTM tag, nothing from the record.
        for product in suggestions(shown).compactMap(\.usProduct) {
            XCTAssertEqual(URLComponents(url: product.url, resolvingAgainstBaseURL: false)?.query, "utm_source=health-tool&utm_medium=ios")
            XCTAssertEqual(product.url.host(), "microvitamin.com")
        }
        // AC7: once, on the Supplements section only; no block anywhere else.
        XCTAssertEqual(shown.compactMap(\.ownershipLine), ["Brad Stanfield founded and owns the company that sells MicroVitamin+ and Sleep."])
        XCTAssertNotNil(supplements.ownershipLine)
        XCTAssertTrue(shown.filter { $0.key != "supplements" }.flatMap(\.cards).flatMap(\.suggestions).allSatisfy { $0.usProduct == nil })
    }

    func testTheUSCardTextAndReferencesReplaceTheCardsOwn_US61() throws {
        let engine = try HealthEngine()
        let adult = try record(engine, birthYear: 1970)
        let own = suggestions(try sections(engine, adult, isUS: false))
        let shownUS = suggestions(try sections(engine, adult, isUS: true))
        // Creatine has a US variant (AC2): the card's own text minus its memory sentence, and
        // only the strength reference. The engine's two answers are the expectations.
        let base = try XCTUnwrap(own.first { $0.id == "supplement-creatine" })
        let us = try XCTUnwrap(shownUS.first { $0.id == "supplement-creatine" })
        XCTAssertNotNil(us.usProduct)
        XCTAssertNotEqual(us.description, base.description, "the creatine card has its US text")
        XCTAssertTrue(base.description.hasPrefix(us.description), "the variant is the card's own text, cut short")
        XCTAssertTrue(base.description.contains("memory"))
        XCTAssertFalse(us.description.contains("memory"), "no memory outcome beside a product (AC2)")
        let usURLs = try XCTUnwrap(us.references).map(\.url)
        XCTAssertLessThan(usURLs.count, base.references?.count ?? 0, "the memory references go with their sentence")
        XCTAssertEqual(usURLs, Array(try XCTUnwrap(base.references).map(\.url).prefix(usURLs.count)), "the US references are the card's own")
        // Cards with no US variant keep their own text and references: the multivitamin
        // (one text in every market, AC2 amended 2026-12-18) and collagen.
        for id in ["supplement-micronutrient-base", "supplement-collagen"] {
            let card = try XCTUnwrap(shownUS.first { $0.id == id }, id)
            let ownCard = try XCTUnwrap(own.first { $0.id == id }, id)
            XCTAssertNotNil(card.usProduct, id)
            XCTAssertEqual(card.description, ownCard.description, id)
            XCTAssertEqual(card.references?.map(\.url), ownCard.references?.map(\.url), id)
        }
    }

    func testOutsideTheUSOrForAMinorOrAnUnknownAgeNothingShows_US61() throws {
        let engine = try HealthEngine()
        for (label, year, isUS) in [("non-US adult", 1970, false), ("US minor", 2012, true), ("US unknown age", nil, true)] as [(String, Int?, Bool)] {
            let shown = try sections(engine, try record(engine, birthYear: year), isUS: isUS)
            XCTAssertTrue(suggestions(shown).allSatisfy { $0.usProduct == nil }, label)
            XCTAssertTrue(shown.allSatisfy { $0.ownershipLine == nil }, label)
        }
    }

    /// The store draws the record again when the storefront changes, and not otherwise.
    func testAStorefrontChangeRedrawsThePlan_US61() async throws {
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "male", birthYear: 1970, birthMonth: 6, height: 178)))
        func shownProducts() -> Int {
            guard case .planned(_, let sections) = store.plan else { return -1 }
            return suggestions(sections).compactMap(\.usProduct).count
        }
        /// Whether `body` drew the record again (RecordStore.follow's guard skips a repeat).
        func redraws(_ body: () async -> Void) async -> Bool {
            let redrew = Flag()
            withObservationTracking { _ = store.draws } onChange: { redrew.set() }
            await body()
            return redrew.value
        }
        XCTAssertEqual(shownProducts(), 0, "not the US until StoreKit says so")
        let toUS = await redraws { await store.follow(storefrontIsUS: true) }
        XCTAssertTrue(toUS)
        XCTAssertGreaterThan(shownProducts(), 0)
        let repeatUS = await redraws { await store.follow(storefrontIsUS: true) }
        XCTAssertFalse(repeatUS, "the same answer again draws nothing")
        await store.follow(storefrontIsUS: false)
        XCTAssertEqual(shownProducts(), 0)
        let repeatNotUS = await redraws { await store.follow(storefrontIsUS: false) }
        XCTAssertFalse(repeatNotUS, "the same answer again draws nothing")
    }

    /// No storefront now (StoreKit cannot say) keeps the saved answer and writes nothing;
    /// with nothing saved, it is not the US.
    func testANilStorefrontKeepsTheSavedAnswer_US61() throws {
        let suite = "USProductsTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        XCTAssertFalse(AppStoreCountry.remember(nil, in: defaults), "nothing saved: not the US")
        XCTAssertNil(defaults.object(forKey: AppStoreCountry.key), "a nil storefront writes nothing")
        XCTAssertTrue(AppStoreCountry.remember("USA", in: defaults))
        XCTAssertTrue(AppStoreCountry.remember(nil, in: defaults), "a nil storefront keeps the saved US")
        XCTAssertEqual(defaults.object(forKey: AppStoreCountry.key) as? Bool, true)
        XCTAssertFalse(AppStoreCountry.remember("NZL", in: defaults))
        XCTAssertEqual(defaults.object(forKey: AppStoreCountry.key) as? Bool, false)
    }

    /// D14, a new app with an old engine (builds 3 and 4 carried bridge 2d467ff50c66c42d; the
    /// bridge moved on 2026-11-01, but the case stays covered): an engine built before US-61 ignores the fifth
    /// argument and sends no usProducts, and the app then draws the plan with no block.
    func testAnEngineBeforeUS61DrawsThePlanWithNoBlock_US61() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let older = """
            HealthEngine = (function (e) {
              var o = Object.assign({}, e);
              o.screenJson = function (a, b, c, d) {
                var v = JSON.parse(e.screenJson(a, b, c, d).value);
                if (v.plan) delete v.plan.usProducts;
                return { ok: true, value: JSON.stringify(v) };
              };
              return o;
            })(HealthEngine);
            """
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + older, sourceURL: nil, session: StubHTTP.session())
        XCTAssertEqual(try engine.blocking { try $0.evaluate("HealthEngine.screenJson.length").toInt32() }, 4, "the stand-in takes the old four arguments")
        let shown = try sections(engine, try record(engine, birthYear: 1970), isUS: true)
        XCTAssertNotNil(shown.first { $0.key == "supplements" })
        XCTAssertTrue(suggestions(shown).allSatisfy { $0.usProduct == nil })
        XCTAssertTrue(shown.allSatisfy { $0.ownershipLine == nil })
    }

    /// A signed engine cannot point a block anywhere but https on microvitamin.com; the host
    /// is compared without regard to case.
    func testABlockLinkingAnywhereButMicrovitaminIsRefused_US61() throws {
        func decodes(_ url: String) throws -> Bool {
            let json = try JSONSerialization.data(withJSONObject: ["product": "sleep", "name": "Sleep", "line": "A line.", "url": url])
            return (try? JSONDecoder().decode(USProduct.self, from: json)) != nil
        }
        XCTAssertTrue(try decodes("https://microvitamin.com/products/sleep?utm_source=health-tool&utm_medium=ios"))
        XCTAssertTrue(try decodes("https://MicroVitamin.COM/products/sleep"), "the host's case does not matter")
        for url in ["http://microvitamin.com/products/sleep", "https://example.com/products/sleep", "https://microvitamin.com.example.com/x",
                    "https://www.microvitamin.com/products/sleep", "https://microvitamin.com@example.com/x", "mailto:a@microvitamin.com"] {
            XCTAssertFalse(try decodes(url), url)
        }
    }

    /// An engine whose overlay holds a link anywhere else shows the plan as it is: no block,
    /// no US text, no line, never a broken plan.
    func testAnOverlayWithABadLinkDrawsThePlainPlan_US61() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let bad = """
            HealthEngine = (function (e) {
              var o = Object.assign({}, e);
              o.screenJson = function (a, b, c, d, f) {
                return { ok: true, value: e.screenJson(a, b, c, d, f).value.split("https://microvitamin.com/products/sleep").join("https://example.com/products/sleep") };
              };
              return o;
            })(HealthEngine);
            """
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + bad, sourceURL: nil, session: StubHTTP.session())
        let adult = try record(engine, birthYear: 1970)
        let shown = try sections(engine, adult, isUS: true)
        XCTAssertNotNil(shown.first { $0.key == "supplements" })
        XCTAssertTrue(suggestions(shown).allSatisfy { $0.usProduct == nil })
        XCTAssertTrue(shown.allSatisfy { $0.ownershipLine == nil })
        XCTAssertEqual(suggestions(shown).map(\.description), suggestions(try sections(engine, adult, isUS: false)).map(\.description))
    }

    /// Swift decides no place: a block and a line show wherever the engine's sections put
    /// them, even on a card and in a section us-products.ts would never choose.
    func testTheAppDrawsOnlyWhatTheEngineGave_US61() throws {
        let product: [String: Any] = ["product": "sleep", "name": "Sleep", "line": "A line.", "url": "https://microvitamin.com/products/sleep"]
        func card(_ id: String, _ usProduct: [String: Any]?) -> [String: Any] {
            var suggestion: [String: Any] = ["id": id, "category": "nutrition", "priority": "info", "title": "T", "description": "Own text."]
            suggestion["usProduct"] = usProduct
            return ["category": "nutrition", "priority": "info", "suggestions": [suggestion]]
        }
        let json = try JSONSerialization.data(withJSONObject: [
            ["key": "info", "title": "Foundation", "cards": [card("fiber", product)], "ownershipLine": "Owner line."],
            ["key": "supplements", "title": "Supplements", "cards": [card("supplement-sleep", nil)]],
        ])
        let shown = try JSONDecoder().decode([PlanSection].self, from: json)
        XCTAssertEqual(shown[0].cards[0].suggestions[0].usProduct?.name, "Sleep")
        XCTAssertEqual(shown[0].ownershipLine, "Owner line.")
        XCTAssertEqual(shown[0].cards[0].suggestions[0].description, "Own text.")
        XCTAssertNil(shown[1].cards[0].suggestions[0].usProduct, "no block the engine did not give")
        XCTAssertNil(shown[1].ownershipLine)
    }
}

/// Set once from an observation's onChange, read after on the main actor.
private final class Flag: @unchecked Sendable {
    private(set) var value = false
    func set() { value = true }
}
