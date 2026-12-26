import Foundation

/// A step missing from `next` ends the flow; missing from `previous` has no Back.
struct OnboardingPlan: Hashable, Sendable {
    /// Apple Health answers still held by the record. Only a weight from the last year counts.
    var supplied: Set<OnboardingStep> = []
    /// Steps Apple Health filled in for this request. Empty on the neutral plan.
    var fromHealth: Set<OnboardingStep> = []
    var first: OnboardingStep
    var next: [OnboardingStep: OnboardingStep]
    var previous: [OnboardingStep: OnboardingStep]

    /// Step names, booleans and dates only. Never send the measurements.
    struct Ask: Equatable, Encodable, Sendable {
        struct Held: Hashable, Encodable, Sendable { var sex, birth, height: Bool }
        var profile: Held
        var hasWeight: Bool
        /// The newest weight's day, or null.
        var weightDay: String?
        /// The phone's local Gregorian day (`DayText.iso`).
        var today: String
        /// Whether the Apple Health page was answered.
        var healthAsked: Bool
        var onlyMissing: Bool
        var fromHealth: Set<OnboardingStep>

        private enum Keys: String, CodingKey { case profile, hasWeight, weightDay, today, healthAsked, onlyMissing, fromHealth }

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

    /// On fallback, skip nothing and treat no Apple Health weight as stale.
    /// Continue saves nothing for a complete prefilled answer.
    static let plain: OnboardingPlan = {
        let pages: [OnboardingStep] = [.health, .sex, .birth, .height, .weight]
        return OnboardingPlan(first: .health, next: Dictionary(uniqueKeysWithValues: zip(pages, pages.dropFirst())),
                              previous: Dictionary(uniqueKeysWithValues: zip(pages.dropFirst(), pages)))
    }()
}

extension OnboardingPlan {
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
    /// After an erase the questions never start Apple Health again (US-72 AC10a).
    func withoutHealthPage() -> OnboardingPlan {
        var plan = self
        if first == .health { plan.first = next[.health] ?? .sex }
        plan.previous = previous.filter { $0.value != .health }
        return plan
    }
}

extension OnboardingPlan {
    /// The page shown and the plan Back reads must come from one request.
    /// At the retry limit the last answer stands, even if the inputs changed again.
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
    func onboardingPlan(_ ask: OnboardingPlan.Ask) -> OnboardingPlan {
        guard let json = try? JSONEncoder().encode(ask), let text = try? doorOnboardingPlanJson(ask: String(decoding: json, as: UTF8.self)),
              let answer = try? Self.readOnboardingPlanJson(text) else { return .plain }
        guard var plan = OnboardingPlan(answer) else { return .plain }
        plan.fromHealth = ask.fromHealth
        return plan
    }
}
