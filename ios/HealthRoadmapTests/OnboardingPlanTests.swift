import XCTest
@testable import HealthRoadmap

/// US-54 AC14: the flow's plan is health-core's, asked of the engine through `onboardingPlanJson`; Swift holds no copy.
final class OnboardingPlanTests: XCTestCase {
    private let held = OnboardingPlan.Ask.Held(sex: true, birth: true, height: true)

    /// The phone's day, as the view sends it (`DayText.iso` in the phone's zone), decides a weight's year: at 13:00 UTC
    /// on 25 October 2026 it is already the 26th in Pacific/Auckland, so Apple Health's weight of 25 October 2025 is
    /// stale there and asked, while in UTC it is a year to the day, fresh and supplied, and the summary comes back.
    func testTheDayBoundaryInAucklandAndUTC_US54_AC14() throws {
        let moment = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-10-25T13:00:00Z"))
        var auckland = Calendar(identifier: .gregorian)
        auckland.timeZone = try XCTUnwrap(TimeZone(identifier: "Pacific/Auckland"))
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let ask = { (calendar: Calendar) in
            OnboardingPlan.Ask(profile: self.held, hasWeight: true, weightDay: "2025-10-25", today: DayText.iso(moment, calendar: calendar),
                               healthAsked: true, onlyMissing: false, fromHealth: [.sex, .weight])
        }
        XCTAssertEqual(ask(auckland).today, "2026-10-26")
        XCTAssertEqual(ask(utc).today, "2026-10-25")
        let inAuckland = try OnboardingPlanEngine.plan(ask(auckland)), inUTC = try OnboardingPlanEngine.plan(ask(utc))
        XCTAssertEqual(inAuckland.supplied, [.sex], "Auckland: a year and a day, not supplied")
        XCTAssertEqual(inAuckland.first, .weight, "Auckland: asked again")
        XCTAssertEqual(inUTC.supplied, [.sex, .weight], "UTC: a year to the day, supplied")
        XCTAssertEqual(inUTC.first, .review, "UTC: the summary")
    }

    /// US-25 AC74: an engine without the door gives the neutral plan, every page in order from Apple Health with nothing
    /// supplied or skipped and no summary; Swift works out no plan of its own. The bundled engine has the door.
    func testAnEngineWithoutTheDoorAsksEveryPage_US25_AC74() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let strip = "HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.onboardingPlanJson; return o; })(HealthEngine);"
        let broken = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + strip, sourceURL: nil)
        let ask = OnboardingPlan.Ask(profile: held, hasWeight: true, weightDay: "2026-10-01", today: "2026-10-26",
                                     healthAsked: true, onlyMissing: true, fromHealth: [.sex, .birth, .height, .weight])
        XCTAssertNil(try broken.blocking { try $0.doorOnboardingPlanJson(ask: "{}") })
        let plan = broken.blocking { $0.onboardingPlan(ask) }
        XCTAssertEqual(plan, .plain)
        XCTAssertEqual(plan.supplied, [], "nothing supplied, nothing skipped")
        XCTAssertFalse(plan.fromHealth.contains(.weight) && !plan.supplied.contains(.weight), "no weight taken as stale: an untouched Continue writes nothing")
        var step = plan.first
        var seen = [step]
        while let next = plan.next[step] { seen.append(next); step = next }
        XCTAssertEqual(seen, [.health, .sex, .birth, .height, .weight], "every page in order, no summary")
        XCTAssertNil(plan.previous[.health])
        XCTAssertEqual(plan.previous[.weight], .height)
        XCTAssertNotEqual(try OnboardingPlanEngine.plan(ask), .plain, "the bundled engine answers")
    }

    /// The ask carries names and yes or no only, `weightDay` null when there is none, as the door reads it.
    func testTheAskIsNamesAndFlags_US54_AC14() throws {
        let ask = OnboardingPlan.Ask(profile: held, hasWeight: false, weightDay: nil, today: "2026-10-26", healthAsked: false, onlyMissing: false, fromHealth: [.weight, .sex])
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(ask)) as? [String: Any])
        XCTAssertTrue(json["weightDay"] is NSNull)
        XCTAssertEqual(json["fromHealth"] as? [String], ["sex", "weight"])
        XCTAssertEqual(Set(json.keys), ["profile", "hasWeight", "weightDay", "today", "healthAsked", "onlyMissing", "fromHealth"])
    }
}
