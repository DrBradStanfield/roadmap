import XCTest
@testable import HealthRoadmap

final class OnboardingPlanTests: XCTestCase {
    private let held = OnboardingPlan.Ask.Held(sex: true, birth: true, height: true)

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

    func testAfterAnEraseOnlyTheAppleHealthPageIsLeftOut_US72_AC10a() throws {
        let questions = OnboardingStep.questions
        let empty = OnboardingPlan.Ask.Held(sex: false, birth: false, height: false)
        let asks: [(OnboardingPlan.Ask.Held, OnboardingStep)] = [
            (empty, .sex), (.init(sex: true, birth: false, height: false), .birth), (.init(sex: true, birth: true, height: false), .height), (held, .weight),
        ]
        for (profile, first) in asks {
            let full = try OnboardingPlanEngine.plan(.init(profile: profile, hasWeight: false, weightDay: nil, today: "2026-10-26",
                                                           healthAsked: true, onlyMissing: false, fromHealth: []))
            XCTAssertEqual(full.previous[.sex], .health, "a first install goes Back to the page")
            let plan = full.withoutHealthPage()
            XCTAssertEqual(plan.first, first)
            XCTAssertNil(plan.previous[.sex])
            for (a, b) in zip(questions, questions.dropFirst()) {
                XCTAssertEqual(plan.next[a], b, "asked even when held")
                XCTAssertEqual(plan.previous[b], a)
            }
        }
        let neutral = OnboardingPlan.plain.withoutHealthPage()
        XCTAssertEqual(neutral.first, .sex, "an engine without the door")
        XCTAssertFalse(neutral.previous.values.contains(.health))
        let summary = try OnboardingPlanEngine.plan(.init(profile: held, hasWeight: true, weightDay: "2026-10-26", today: "2026-10-26",
                                                          healthAsked: true, onlyMissing: false, fromHealth: Set(questions)))
        XCTAssertEqual(summary.previous[.review], .health)
        XCTAssertNil(summary.withoutHealthPage().previous[.review], "a summary left by an older build")
    }

    /// The page shown and the plan Back reads must come from the same ask.
    @MainActor
    func testAnAskThatMovedWhileTheEngineAnsweredIsAskedAgain_US54_AC14() async {
        let old = OnboardingPlan.Ask(profile: held, hasWeight: false, weightDay: nil, today: "2026-10-26", healthAsked: true, onlyMissing: false, fromHealth: [])
        var moved = old
        moved.fromHealth = [.sex, .birth, .height, .weight]
        let forOld = OnboardingPlan(first: .weight, next: [:], previous: [.weight: .height])
        let forMoved = OnboardingPlan(supplied: [.sex, .birth, .height, .weight], first: .review, next: [:], previous: [.review: .health])
        var current: OnboardingPlan.Ask? = old
        var asked: [OnboardingPlan.Ask] = []
        let settled = await OnboardingPlan.settled(current: { current }, answer: { ask in
            asked.append(ask)
            if asked.count == 1 { current = moved }
            return ask == old ? forOld : forMoved
        })
        XCTAssertEqual(settled, forMoved, "the plan for the ask now current, never the late one")
        XCTAssertEqual(asked, [old, moved])

        var day = 20
        let restless = await OnboardingPlan.settled(current: { day += 1; var a = old; a.today = "2026-10-\(day)"; return a },
                                                    answer: { OnboardingPlan(first: $0.today == "2026-10-23" ? .review : .sex, next: [:], previous: [:]) })
        XCTAssertEqual(restless?.first, .review, "the third answer")

        let none = await OnboardingPlan.settled(current: { nil }, answer: { _ in XCTFail("no ask, no call"); return .plain })
        XCTAssertNil(none, "no record: no plan")
        current = old
        let gone = await OnboardingPlan.settled(current: { current }, answer: { _ in current = nil; return forOld })
        XCTAssertNil(gone, "the record became unreadable while the engine answered")
    }

    func testTheAskIsNamesAndFlags_US54_AC14() throws {
        let ask = OnboardingPlan.Ask(profile: held, hasWeight: false, weightDay: nil, today: "2026-10-26", healthAsked: false, onlyMissing: false, fromHealth: [.weight, .sex])
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(ask)) as? [String: Any])
        XCTAssertTrue(json["weightDay"] is NSNull)
        XCTAssertEqual(json["fromHealth"] as? [String], ["sex", "weight"])
        XCTAssertEqual(Set(json.keys), ["profile", "hasWeight", "weightDay", "today", "healthAsked", "onlyMissing", "fromHealth"])
    }
}
