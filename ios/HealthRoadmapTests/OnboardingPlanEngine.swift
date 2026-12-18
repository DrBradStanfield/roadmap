import Foundation
import XCTest
@testable import HealthRoadmap

/// The app's bundled engine, asked for onboarding plans through the door the view reaches (US-54 AC14). The door
/// must answer: a plan that falls back to `OnboardingPlan.plain` fails here, so no test passes on the neutral path.
enum OnboardingPlanEngine {
    static let engine: HealthEngine = {
        let url = Bundle.main.url(forResource: "health-engine", withExtension: "js")!
        return try! HealthEngine(source: try! String(contentsOf: url, encoding: .utf8), sourceURL: nil)
    }()

    /// The plan for `ask`, read as the app reads it.
    static func plan(_ ask: OnboardingPlan.Ask, file: StaticString = #filePath, line: UInt = #line) throws -> OnboardingPlan {
        let json = String(decoding: try JSONEncoder().encode(ask), as: UTF8.self)
        let text = try XCTUnwrap(try engine.blocking { try $0.doorOnboardingPlanJson(ask: json) }, "the bundled engine has the door", file: file, line: line)
        var plan = try XCTUnwrap(OnboardingPlan(try HealthEngine.readOnboardingPlanJson(text)), "the answer reads", file: file, line: line)
        plan.fromHealth = ask.fromHealth
        XCTAssertEqual(engine.blocking { $0.onboardingPlan(ask) }, plan, "the app's reader gives the same plan", file: file, line: line)
        return plan
    }

    /// The plan for a record, asked as the view asks it (`OnboardingView.planAsk`): each answer held or not, the
    /// birth as `birthKept` judges it on `now`, and the phone's day `today`.
    static func plan(_ profile: MyData.Profile, hasWeight: Bool = false, weightDay: String? = nil, today: String = "2026-10-26",
                     healthAsked: Bool = true, onlyMissing: Bool = false, fromHealth: Set<OnboardingStep> = [], now: Date = .now,
                     file: StaticString = #filePath, line: UInt = #line) throws -> OnboardingPlan {
        try plan(.init(profile: .init(sex: profile.sex != nil, birth: OnboardingSteps.birthKept(profile, now: now), height: profile.height != nil),
                       hasWeight: hasWeight, weightDay: weightDay, today: today, healthAsked: healthAsked, onlyMissing: onlyMissing, fromHealth: fromHealth),
                 file: file, line: line)
    }
}
