import Foundation

/// Where the new-user flow goes (US-54 AC14): what Apple Health supplied that still counts (AC3b: held by the
/// record, a weight only from the last year), the first page, and each page's next and previous. health-core
/// decides (`onboarding-steps.ts`, `phone.plan`) through the optional door `onboardingPlanJson`; Swift sends what it
/// holds and keeps no copy of the rule. A step missing from `next` or `previous` has none: the flow ends, or no Back.
struct OnboardingPlan: Hashable, Sendable {
    var supplied: Set<OnboardingStep> = []
    /// The questions Apple Health filled in, as this plan was asked them; none on the neutral plan.
    var fromHealth: Set<OnboardingStep> = []
    var first: OnboardingStep
    var next: [OnboardingStep: OnboardingStep]
    var previous: [OnboardingStep: OnboardingStep]

    /// What the plan is worked out from: whether the record holds each answer, whether it holds a weight and the
    /// newest weight's day, the phone's day (its local Gregorian day, `DayText.iso`, as the app passes days to the
    /// engine's other doors), whether Apple Health's page was answered, whether only the missing questions are asked
    /// (after a cloud connect), and the questions Apple Health filled in. Names and yes or no only, never a value.
    struct Ask: Equatable, Encodable, Sendable {
        struct Held: Hashable, Encodable, Sendable { var sex, birth, height: Bool }
        var profile: Held
        var hasWeight: Bool
        var weightDay: String?
        var today: String
        var healthAsked: Bool
        var onlyMissing: Bool
        var fromHealth: Set<OnboardingStep>

        private enum Keys: String, CodingKey { case profile, hasWeight, weightDay, today, healthAsked, onlyMissing, fromHealth }

        /// The door's ask: `weightDay` null when there is none, `fromHealth` by step name.
        func encode(to encoder: Encoder) throws {
            var json = encoder.container(keyedBy: Keys.self)
            try json.encode(profile, forKey: .profile)
            try json.encode(hasWeight, forKey: .hasWeight)
            try json.encode(weightDay, forKey: .weightDay)
            try json.encode(today, forKey: .today)
            try json.encode(healthAsked, forKey: .healthAsked)
            try json.encode(onlyMissing, forKey: .onlyMissing)
            try json.encode(fromHealth.sorted().map { "\($0)" }, forKey: .fromHealth)
        }
    }

    /// The neutral path (US-25 AC74), for an engine without the door or an answer that does not read: every page in
    /// order from Apple Health, nothing supplied, nothing skipped and no summary, and no Apple Health weight taken as
    /// stale. Nothing is left unasked; a held complete answer shows prefilled and its Continue saves nothing. It
    /// cannot occur with the bundled engine, which has the door, and the app runs no engine older than its bundled one.
    static let plain: OnboardingPlan = {
        let pages: [OnboardingStep] = [.health, .sex, .birth, .height, .weight]
        return OnboardingPlan(first: .health, next: Dictionary(uniqueKeysWithValues: zip(pages, pages.dropFirst())),
                              previous: Dictionary(uniqueKeysWithValues: zip(pages.dropFirst(), pages)))
    }()
}

extension OnboardingPlan {
    /// The engine's answer as the flow's steps; nil when it names a page twice or leaves one out.
    init?(_ answer: OnboardingPlanAnswer) {
        let steps = answer.steps.map(\.step)
        guard Set(steps).count == steps.count, steps.count == OnboardingStep.allCases.count else { return nil }
        supplied = Set(answer.supplied.map(OnboardingStep.init))
        first = OnboardingStep(answer.first)
        next = Dictionary(uniqueKeysWithValues: answer.steps.compactMap { s in s.next.map { (OnboardingStep(s.step), OnboardingStep($0)) } })
        previous = Dictionary(uniqueKeysWithValues: answer.steps.compactMap { s in s.previous.map { (OnboardingStep(s.step), OnboardingStep($0)) } })
    }
}

extension OnboardingPlan {
    /// The plan for the ask that is current when its answer lands: when what the plan is asked from moved while the
    /// engine answered, it is asked again, at most `tries` times in all, and the last answer is the one kept. So the
    /// page a caller shows and the plan Back reads come from one ask. Nil when there is no ask (an unreadable record).
    @MainActor
    static func settled(tries: Int = 3, current: () -> Ask?, answer: (Ask) async -> OnboardingPlan) async -> OnboardingPlan? {
        guard var ask = current() else { return nil }
        var plan = await answer(ask)
        for _ in 1..<max(tries, 1) {
            guard let now = current() else { return nil }
            if now == ask { return plan }
            ask = now
            plan = await answer(ask)
        }
        return plan
    }
}

extension OnboardingStep {
    init(_ page: OnboardingPlanPage) {
        switch page {
        case .health: self = .health
        case .sex: self = .sex
        case .birth: self = .birth
        case .height: self = .height
        case .weight: self = .weight
        case .review: self = .review
        }
    }
}

extension HealthEngine {
    /// The onboarding plan for `ask` (US-54 AC14); `OnboardingPlan.plain` from an engine without the door, a throw
    /// or an answer that does not read.
    func onboardingPlan(_ ask: OnboardingPlan.Ask) -> OnboardingPlan {
        guard let json = try? JSONEncoder().encode(ask), let text = try? doorOnboardingPlanJson(ask: String(decoding: json, as: UTF8.self)),
              let answer = try? Self.readOnboardingPlanJson(text) else { return .plain }
        guard var plan = OnboardingPlan(answer) else { return .plain }
        plan.fromHealth = ask.fromHealth
        return plan
    }
}
