import Observation
import XCTest
@testable import HealthRoadmap

/// US-80 on the iPhone: the suggested supplement list is the engine's (`myData.supplements.list`); Swift draws it and
/// saves ticks through the supplement save every sheet uses. health-core decides every row, tick, the Powder and
/// Capsules rule (`excludedKey`) and every word; these tests replay its cases table through the bundled engine and
/// check the saves a tick makes. The Node side: packages/health-core/test/supplement-list.test.ts, ios/engine/us-products.test.ts.
@MainActor
final class SuggestedSupplementsTests: XCTestCase {
    private let now = try! Date("2026-10-21T08:00:00.000Z", strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Suggested Supplements \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
    }

    /// One audience in health-core's cases table (packages/health-core/src/__fixtures__/supplement-list-cases.json).
    private struct Case: Decodable {
        struct Row: Decodable, Equatable {
            let key: String
            let title: String
            let ticked: Bool
            let savedKey: String?
            let link: String?
        }
        let name: String
        let market: String?
        let posture: String
        let medium: String
        let minor: Bool
        let ticked: [String]
        /// The names some ticked keys are saved under (a typed "Taurine"); the rest save their key with spaces.
        let named: [String: String]?
        let rows: [Row]
        let group: [Row]?
        let others: [String]
        let lines: [String]
        let fdaLine: String?
    }

    /// The record the table's cards come from (a woman, 165 cm), with each ticked key saved as an active row.
    private func record(_ engine: HealthEngine, minor: Bool, ticked: [String], named: [String: String] = [:]) throws -> String {
        var record = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        let edits: [RecordEdit] = [.profile(sex: "female", birthYear: minor ? 2015 : 1970, birthMonth: 1, height: 165)]
            + ticked.map { .form(.supplement(key: $0, name: named[$0] ?? $0.replacingOccurrences(of: "_", with: " "), dose: nil, unit: nil, stopped: false)) }
        for edit in edits {
            record = try XCTUnwrap(try engine.blocking { [now, record] in try $0.apply(edit, to: record, now: now, deviceId: "test") }.record)
        }
        return record
    }

    private func list(_ engine: HealthEngine, _ record: String, storefront: String?) throws -> SupplementList? {
        engine.blocking { $0.useStorefront(storefront) }
        return try engine.blocking { [now] in try $0.screen(recordJSON: record, now: now, deviceId: "test") }.myData.supplements.list?.value
    }

    /// AC1, AC3, AC6, AC7, AC11, AC15: each audience the iPhone can be (the doctor's posture) draws the table's rows,
    /// ticks, group, others and lines: the Powder and Capsules rule replayed, never re-implemented. The table's web
    /// cases differ from the iPhone only in their links (the medium in the UTM tag, Omega-3's Amazon link) and the FDA
    /// line (iPhone only, G1), which are checked on the iPhone case alone.
    func testTheEngineListMatchesHealthCoresCases_US80_AC15() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "supplement-list-cases", withExtension: "json"),
                                "copied by ios/scripts/build-engine.mjs")
        let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: url))
        let engine = try HealthEngine()
        var replayed = 0
        for one in cases where one.posture == "doctor" {
            let shown = try XCTUnwrap(try list(engine, try record(engine, minor: one.minor, ticked: one.ticked, named: one.named ?? [:]), storefront: one.market), one.name)
            let ios = one.medium == "ios"
            let row = { (r: SupplementListRow) in Case.Row(key: r.key, title: r.title, ticked: r.ticked, savedKey: r.savedKey, link: ios ? r.product?.link?.url.absoluteString : nil) }
            let expected = { (r: Case.Row) in Case.Row(key: r.key, title: r.title, ticked: r.ticked, savedKey: r.savedKey, link: ios ? r.link : nil) }
            XCTAssertEqual(shown.rows.map(row), one.rows.map(expected), one.name)
            XCTAssertEqual(shown.group?.rows.map(row), one.group?.map(expected), one.name)
            XCTAssertEqual(shown.others, one.others, one.name)
            XCTAssertEqual(shown.lines, one.lines, one.name)
            if ios { XCTAssertEqual(shown.fdaLine, one.fdaLine, one.name) }
            replayed += 1
        }
        XCTAssertEqual(replayed, cases.count - 1, "every case but the brand posture, which the iPhone never is")
    }

    /// AC5, AC6, AC7: a tick saves through the store, the list then shows it ticked and the Powder gone; an untick stops it.
    func testATickSavesAndTheEngineHidesTheOtherProduct_US80_AC5() async throws {
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        await store.follow(storefront: "USA")
        await XCTAssertSaved(await store.apply(.profile(sex: "female", birthYear: 1970, birthMonth: 1, height: 165)))
        func shown() throws -> (SupplementsView, SupplementList) {
            let supplements = try XCTUnwrap(store.myData?.supplements)
            return (supplements, try XCTUnwrap(supplements.list?.value))
        }
        var (supplements, list) = try shown()
        let capsules = try XCTUnwrap(list.rows.first { $0.key == "product_microvitamin_capsules" })
        XCTAssertFalse(capsules.ticked)
        let tick = SuggestedSupplementsSection.edit(capsules, ticked: true, supplements: supplements)
        XCTAssertEqual(tick, .supplement(key: "product_microvitamin_capsules", name: capsules.name, dose: nil, unit: nil, stopped: false), "a product saves its name and no dose")
        await XCTAssertSaved(await store.apply(.form(tick)))
        (supplements, list) = try shown()
        XCTAssertEqual(list.rows.map(\.key), ["product_microvitamin_capsules", "product_sleep", "product_omega3_whc", "product_potassium_fiber_drink"], "the Powder hides")
        XCTAssertEqual(list.rows.first?.ticked, true)
        XCTAssertEqual(list.group?.rows.map(\.key), ["creatine", "collagen", "fiber"])
        let untick = SuggestedSupplementsSection.edit(try XCTUnwrap(list.rows.first), ticked: false, supplements: supplements)
        XCTAssertEqual(untick, .supplement(key: "product_microvitamin_capsules", name: capsules.name, dose: nil, unit: nil, stopped: true))
        await XCTAssertSaved(await store.apply(.form(untick)))
        (supplements, list) = try shown()
        XCTAssertEqual(list.rows.first?.key, "product_microvitamin_plus", "the Powder is back")
        XCTAssertEqual(supplements.stopped.map(\.key), ["product_microvitamin_capsules"], "a soft stop: a history row")
    }

    /// AC5: a generic row starts with the add list's dose for its key; a row stopped before comes back as it was.
    func testAGenericTickTakesThePresetDoseAndAStoppedRowComesBackAsItWas_US80_AC5() throws {
        let engine = try HealthEngine()
        let generic = try XCTUnwrap(try list(engine, try record(engine, minor: false, ticked: []), storefront: "AUS"))
        let creatine = try XCTUnwrap(generic.rows.first { $0.key == "creatine" })
        XCTAssertTrue(creatine.dose)
        let none = SupplementsView(active: [], stopped: [], choices: [SupplementChoice(key: "creatine", name: "Creatine", featured: true, dose: 5, unit: "g")], units: ["g"])
        XCTAssertEqual(SuggestedSupplementsSection.edit(creatine, ticked: true, supplements: none),
                       .supplement(key: "creatine", name: creatine.name, dose: 5, unit: "g", stopped: false))
        let stopped = SupplementEntry(key: "creatine", name: "Brand X", dose: 3, unit: "g", startedDay: "2026-01-01", stoppedDay: "2026-02-01")
        let before = SupplementsView(active: [], stopped: [stopped], choices: none.choices, units: ["g"])
        XCTAssertEqual(SuggestedSupplementsSection.edit(creatine, ticked: true, supplements: before),
                       .supplement(key: "creatine", name: "Brand X", dose: 3, unit: "g", stopped: false))
    }

    /// AC25: a typed "Taurine" from before the list ticks the Taurine row; an untick stops that typed entry, not a new key.
    func testAnOlderTypedEntryTicksItsRowAndAnUntickStopsIt_US80_AC25() throws {
        let engine = try HealthEngine()
        let shown = try XCTUnwrap(try list(engine, try record(engine, minor: false, ticked: ["custom_taurine"], named: ["custom_taurine": "Taurine"]), storefront: "AUS"))
        let taurine = try XCTUnwrap(shown.rows.first { $0.key == "taurine" })
        XCTAssertEqual([taurine.ticked ? "ticked" : "", taurine.savedKey ?? ""], ["ticked", "custom_taurine"])
        XCTAssertEqual(shown.others, [], "drawn once, as the row")
        let typed = SupplementEntry(key: "custom_taurine", name: "Taurine", dose: 1, unit: "g", startedDay: "2026-01-01", stoppedDay: nil)
        let view = SupplementsView(active: [typed], stopped: [], choices: [], units: ["g"])
        XCTAssertEqual(SuggestedSupplementsSection.edit(taurine, ticked: false, supplements: view),
                       .supplement(key: "custom_taurine", name: "Taurine", dose: 1, unit: "g", stopped: true))
    }

    /// AC24: only the drink confirms in its card; the engine says so, and the words for its control come with the list.
    func testOnlyTheDrinkConfirmsInItsCard_US80_AC24() throws {
        let engine = try HealthEngine()
        let us = try XCTUnwrap(try list(engine, try record(engine, minor: false, ticked: []), storefront: "USA"))
        XCTAssertEqual(us.rows.filter { $0.confirmInCard == true }.map(\.key), ["product_potassium_fiber_drink"])
        XCTAssertEqual(us.words.confirm, "Add to my supplements")
    }

    /// AC5: "Which one?" saves the engine's typed name; an empty box gives the row's own name back; an engine without
    /// the search door saves nothing.
    func testWhichOneSavesTheEnginesTypedName_US80_AC5() throws {
        let engine = try HealthEngine()
        let generic = try XCTUnwrap(try list(engine, try record(engine, minor: false, ticked: []), storefront: nil))
        let row = try XCTUnwrap(generic.rows.first { $0.key == "magnesium" })
        let typed = try engine.blocking { try $0.supplementSearch(search: "  Brand Y  ", choices: [], taken: []) }
        XCTAssertEqual(SuggestedSupplementsSection.typedName(typed, row: row), "Brand Y")
        let empty = try engine.blocking { try $0.supplementSearch(search: "   ", choices: [], taken: []) }
        XCTAssertEqual(SuggestedSupplementsSection.typedName(empty, row: row), row.name)
        XCTAssertNil(SuggestedSupplementsSection.typedName(nil, row: row))
    }

    /// AC12, G1: on the iPhone Omega-3 carries no link, and the FDA line comes only with a US adult's list.
    func testOmega3HasNoLinkAndTheFDALineIsTheUSAdultsOnly_US80_AC12() throws {
        let engine = try HealthEngine()
        let adult = try record(engine, minor: false, ticked: [])
        let us = try XCTUnwrap(try list(engine, adult, storefront: "USA"))
        XCTAssertNil(try XCTUnwrap(us.rows.first { $0.key == "product_omega3_whc" }).product?.link)
        XCTAssertNotNil(us.fdaLine)
        for storefront in ["NZL", "AUS", nil] as [String?] {
            XCTAssertNil(try list(engine, adult, storefront: storefront)?.fdaLine, String(describing: storefront))
        }
        XCTAssertNil(try list(engine, try record(engine, minor: true, ticked: []), storefront: "USA")?.fdaLine, "a known minor")
    }

    /// AC15: an engine without the list (before US-80) leaves it nil, and My health draws today's section.
    func testAnEngineWithoutTheListLeavesItNil_US80_AC15() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let older = """
            HealthEngine = (function (e) {
              var o = Object.assign({}, e);
              o.screenJson = function (a, b, c, d, f, g) {
                var v = JSON.parse(e.screenJson(a, b, c, d, f, g).value);
                delete v.myData.supplements.list;
                return { ok: true, value: JSON.stringify(v) };
              };
              return o;
            })(HealthEngine);
            """
        let engine = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + older, sourceURL: nil, session: StubHTTP.session())
        XCTAssertNil(try list(engine, try record(engine, minor: false, ticked: []), storefront: "USA"))
    }

    /// The store draws the record again when the storefront changes, and not otherwise.
    func testAStorefrontChangeRedrawsTheList_US80_AC2() async throws {
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "male", birthYear: 1970, birthMonth: 6, height: 178)))
        func products() -> Int { store.myData?.supplements.list?.value?.rows.filter { $0.product != nil }.count ?? -1 }
        /// Whether `body` drew the record again (RecordStore.follow's guard skips a repeat).
        func redraws(_ body: () async -> Void) async -> Bool {
            let redrew = Flag()
            withObservationTracking { _ = store.draws } onChange: { redrew.set() }
            await body()
            return redrew.value
        }
        XCTAssertEqual(products(), 0, "no storefront until StoreKit gives one")
        let toUS = await redraws { await store.follow(storefront: "USA") }
        XCTAssertTrue(toUS)
        XCTAssertEqual(products(), 5)
        let repeatUS = await redraws { await store.follow(storefront: "USA") }
        XCTAssertFalse(repeatUS, "the same answer again draws nothing")
        await store.follow(storefront: "AUS")
        XCTAssertEqual(products(), 1, "the drink alone outside the US")
    }

    /// No storefront now (StoreKit cannot say) keeps the saved code and writes nothing; with nothing saved there is none.
    /// A phone that saved only whether it was the US (builds before US-80) reads as the US code.
    func testANilStorefrontKeepsTheSavedCode_US80_AC2() throws {
        let suite = "SuggestedSupplementsTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        XCTAssertNil(AppStoreCountry.remember(nil, in: defaults), "nothing saved")
        XCTAssertNil(defaults.object(forKey: AppStoreCountry.key), "a nil storefront writes nothing")
        defaults.set(true, forKey: AppStoreCountry.earlierKey)
        XCTAssertEqual(AppStoreCountry.remember(nil, in: defaults), "USA", "the earlier answer reads as the US")
        XCTAssertEqual(AppStoreCountry.remember("NZL", in: defaults), "NZL")
        XCTAssertEqual(AppStoreCountry.remember(nil, in: defaults), "NZL", "a nil storefront keeps the saved code")
        XCTAssertEqual(defaults.string(forKey: AppStoreCountry.key), "NZL")
    }

    /// AC21: a product link opens only on https microvitamin.com or potassiumfiber.com, or their www.; every look-alike
    /// fails. The cases are health-core's (packages/health-core/src/__fixtures__/product-link-cases.json): the iPhone must
    /// refuse exactly what the engine refuses for the iPhone. A text Foundation cannot read as a URL never reaches a link.
    func testAProductLinkOpensOnlyOnAListedHost_US80_AC21() throws {
        struct LinkCase: Decodable { let url: String; let ios: Bool }
        let file = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "product-link-cases", withExtension: "json"),
                                 "copied by ios/scripts/build-engine.mjs")
        let cases = try JSONDecoder().decode([LinkCase].self, from: Data(contentsOf: file))
        XCTAssertGreaterThan(cases.count, 20)
        for one in cases {
            guard let url = URL(string: one.url) else {
                XCTAssertFalse(one.ios, "\(one.url): the engine allows a link Foundation cannot read")
                continue
            }
            XCTAssertEqual(ProductLinks.allows(url), one.ios, one.url)
        }
    }

    /// AC19, AC22: the US Powder card carries its safety text and a photo the app holds; Sleep carries no safety text.
    func testAProductCardCarriesItsSafetyTextAndPhoto_US80_AC19_AC22() throws {
        let engine = try HealthEngine()
        let us = try XCTUnwrap(try list(engine, try record(engine, minor: false, ticked: []), storefront: "USA"))
        let powder = try XCTUnwrap(us.rows.first { $0.key == "product_microvitamin_plus" }?.product)
        XCTAssertEqual(powder.safety?.count, 1)
        XCTAssertTrue(powder.safety?.first?.hasPrefix("If you take Warfarin") == true)
        XCTAssertEqual(us.rows.first { $0.key == "product_sleep" }?.product?.safety, [])
        for row in us.rows { XCTAssertNotNil(ProductPhoto.image(row.product?.image), row.key) }
        XCTAssertNil(ProductPhoto.image("not-a-photo.png"))
        XCTAssertNil(ProductPhoto.image(nil))
    }
}

/// Set once from an observation's onChange, read after on the main actor.
private final class Flag: @unchecked Sendable {
    private(set) var value = false
    func set() { value = true }
}
