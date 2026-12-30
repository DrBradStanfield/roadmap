import Observation
import XCTest
@testable import HealthRoadmap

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
        // Saved names by ticked key. Other keys use spaces in place of underscores.
        let named: [String: String]?
        let rows: [Row]
        let group: [Row]?
        let others: [String]
        let lines: [String]
        let fdaLine: String?
    }

    private func record(_ engine: HealthEngine, minor: Bool, ticked: [String], named: [String: String] = [:]) throws -> String {
        var record = try engine.blocking { [now] in try $0.newRecord(now: now, deviceId: "test", locale: Locale(identifier: "en-NZ"), timeZone: TimeZone(identifier: "Pacific/Auckland")!) }
        // Fixture height in cm.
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
            // Web links and the iPhone-only FDA line differ. Check them only for iPhone cases.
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
        let tick = try XCTUnwrap(SuggestedSupplementsSection.edit(capsules, ticked: true, supplements: supplements))
        XCTAssertEqual(tick, .supplement(key: "product_microvitamin_capsules", name: capsules.name, dose: nil, unit: nil, stopped: false), "a product saves its name and no dose")
        await XCTAssertSaved(await store.apply(.form(tick)))
        (supplements, list) = try shown()
        XCTAssertEqual(list.rows.map(\.key), ["product_microvitamin_capsules", "product_sleep", "product_omega3_whc", "product_potassium_fiber_drink"], "the Powder hides")
        XCTAssertEqual(list.rows.first?.ticked, true)
        XCTAssertEqual(list.group?.rows.map(\.key), ["creatine", "collagen", "fiber"])
        let untick = try XCTUnwrap(SuggestedSupplementsSection.edit(try XCTUnwrap(list.rows.first), ticked: false, supplements: supplements))
        XCTAssertEqual(untick, .supplement(key: "product_microvitamin_capsules", name: capsules.name, dose: nil, unit: nil, stopped: true))
        await XCTAssertSaved(await store.apply(.form(untick)))
        (supplements, list) = try shown()
        XCTAssertEqual(list.rows.first?.key, "product_microvitamin_plus", "the Powder is back")
        XCTAssertEqual(supplements.stopped.map(\.key), ["product_microvitamin_capsules"], "a soft stop: a history row")
    }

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

    func testOnlyTheDrinkConfirmsInItsCard_US80_AC24() throws {
        let engine = try HealthEngine()
        let us = try XCTUnwrap(try list(engine, try record(engine, minor: false, ticked: []), storefront: "USA"))
        XCTAssertEqual(us.rows.filter { $0.confirmInCard == true }.map(\.key), ["product_potassium_fiber_drink"])
        XCTAssertEqual(us.words.confirm, "Add to my supplements")
    }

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

    func testAStorefrontChangeRedrawsTheList_US80_AC2() async throws {
        let store = try RecordStore(folder: folder, engine: HealthEngine(), deviceId: "test")
        await XCTAssertSaved(await store.apply(.profile(sex: "male", birthYear: 1970, birthMonth: 6, height: 178)))
        func products() -> Int { store.myData?.supplements.list?.value?.rows.filter { $0.product != nil }.count ?? -1 }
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

    /// Reject look-alike hosts. Only HTTPS links to microvitamin.com or potassiumfiber.com
    /// and their www subdomains may open.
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

    func testAProductCardCarriesItsSafetyTextAndPhoto_US80_AC19_AC22() throws {
        let engine = try HealthEngine()
        let us = try XCTUnwrap(try list(engine, try record(engine, minor: false, ticked: []), storefront: "USA"))
        let powder = try XCTUnwrap(us.rows.first { $0.key == "product_microvitamin_plus" }?.product)
        XCTAssertEqual(powder.safety?.count, 1)
        XCTAssertTrue(powder.safety?.first?.contains("blood thinner such as warfarin") == true)
        let capsules = try XCTUnwrap(us.rows.first { $0.key == "product_microvitamin_capsules" }?.product)
        XCTAssertTrue(capsules.points.isEmpty)
        XCTAssertEqual(capsules.inside.compactMap { $0.sources?.first?.label },
                       ["Bjelakovic et al., Cochrane 2012", "Cholewa et al., J Int Soc Sports Nutr 2013", "Wallace & Fulgoni, Nutrients 2017"])
        let old = try JSONDecoder().decode(SupplementInsideRow.self, from: Data(#"{"title":"TMG, 500 mg"}"#.utf8))
        XCTAssertNil(old.sources)
        XCTAssertEqual(us.rows.first { $0.key == "product_omega3_whc" }?.name, "WHC UnoCardio X2")
        XCTAssertTrue(powder.points.isEmpty)
        XCTAssertTrue(powder.inside.first { $0.title.hasPrefix("Vitamin D3") }?.card?.description.contains("blood thinner such as warfarin") == true)
        XCTAssertTrue(powder.inside.first { $0.title == "Multivitamin-mineral core" }?.card?.description.contains("If you take Warfarin") == true)
        XCTAssertEqual(us.rows.first { $0.key == "product_sleep" }?.product?.safety, [])
        for row in us.rows { XCTAssertNotNil(ProductPhoto.image(row.product?.image), row.key) }
        XCTAssertNil(ProductPhoto.image("not-a-photo.png"))
        XCTAssertNil(ProductPhoto.image(nil))
    }
}

/// Set once from onChange, read afterwards on the main actor.
private final class Flag: @unchecked Sendable {
    private(set) var value = false
    func set() { value = true }
}
