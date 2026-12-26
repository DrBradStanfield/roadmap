import Foundation

enum OnboardingStep: Int, CaseIterable, Comparable {
    case health, sex, birth, height, weight, review

    static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }

    static let questions: [Self] = [.sex, .birth, .height, .weight]

    var name: String {
        switch self {
        case .sex: "Sex"
        case .birth: "Birth month and year"
        case .height: "Height"
        case .weight: "Weight"
        case .health, .review: ""
        }
    }
}

enum OnboardingSteps {
    static func needsFlow(_ profile: MyData.Profile, now: Date = .now) -> Bool {
        profile.sex == nil || !birthKept(profile, now: now) || profile.height == nil
    }

    /// Use the zone furthest ahead. A year alone counts as January.
    static func birthFault(_ profile: MyData.Profile, now: Date = .now) -> String? {
        guard let year = profile.birthYear else { return nil }
        if year < DayText.earliestBirthYear { return "Birth year must be after \(DayText.earliestBirthYear)." }
        if year > DayText.latestBirthYear(now: now) { return "Birth year cannot be in the future." }
        return (profile.birthMonth ?? 1) > DayText.latestBirthMonth(year: year, now: now) ? "Your birth month cannot be in the future." : nil
    }

    static func birthKept(_ profile: MyData.Profile, now: Date = .now) -> Bool {
        profile.birthYear != nil && birthFault(profile, now: now) == nil
    }

    /// A higher erase count can arrive through the cloud from another phone.
    static func erasedSince(_ onboardedEpoch: Int, epoch: Int?, profile: MyData.Profile) -> Bool {
        (epoch ?? 0) > onboardedEpoch && needsFlow(profile)
    }

    /// Encodes which steps Apple Health filled in as step IDs only, never health values.
    static func encode(_ steps: Set<OnboardingStep>) -> String { steps.map { String($0.rawValue) }.sorted().joined(separator: ",") }
    static func decode(_ text: String) -> Set<OnboardingStep> {
        Set(text.split(separator: ",").compactMap { Int($0).flatMap(OnboardingStep.init(rawValue:)) }.filter(OnboardingStep.questions.contains))
    }

    /// Apple Health must fill only what the record lacks.
    static func healthEdit(_ given: HealthCharacteristics, profile: MyData.Profile) -> RecordEdit? {
        let sex = profile.sex == nil ? given.sex : nil
        let birth = profile.birthYear == nil ? given.birthYear : nil
        guard sex != nil || birth != nil else { return nil }
        return .profile(sex: sex, birthYear: birth, birthMonth: birth == nil ? nil : given.birthMonth)
    }

    /// `typed` is the exact weight “Replace it” would write, in the record's units.
    enum Change: Equatable { case stay, unchanged, edit(RecordEdit, typed: Double? = nil) }

    /// Read the answer, units and day at the point of use, including after conversion.
    @MainActor
    static func change(
        for step: OnboardingStep, answers: @autoclosure () -> OnboardingView.Answers, profile: MyData.Profile?,
        recordWeight: Double?, recordUnits: @autoclosure () -> String, staleWeight: Bool,
        confirmedWeight: @MainActor () async -> RecordEdit?, today: @autoclosure () -> String,
        convert: @Sendable (Double, String, String, String) async -> UnitConversion?
    ) async -> Change {
        let answer = answers()
        switch step {
        case .health, .review:
            return .stay
        case .sex:
            guard let sex = answer.sex else { return .stay }
            return profile?.sex == sex ? .unchanged : .edit(.profile(sex: sex))
        case .birth:
            guard answer.birthAnswered else { return .stay }
            return profile?.birthYear == answer.birthYear && profile?.birthMonth == answer.birthMonth
                ? .unchanged : .edit(.profile(birthYear: answer.birthYear, birthMonth: answer.birthMonth))
        case .height:
            // An untouched height saves nothing in either unit.
            guard answer.height.edited else { return .unchanged }
            return await answer.height.edit(recordUnits: recordUnits(), convert: convert).map { Change.edit($0) } ?? .stay
        case .weight:
            guard answer.weight.edited else {
                guard staleWeight else { return .unchanged }
                return await confirmedWeight().map { Change.edit($0) } ?? .stay
            }
            if await answer.weight.repeats(recordWeight, recordUnits: recordUnits(), convert: convert) { return .unchanged }
            let typed = await answers().weight.saved(recordUnits: recordUnits(), convert: convert)
            return typed.map { Change.edit(.add(metric: "weight", value: $0, day: today()), typed: $0) } ?? .stay
        }
    }

    /// Save a confirmed stale weight as today's Apple Health reading so it is never written back.
    static func confirmedWeight(kilograms: Double, now: Date, timeZone: TimeZone = .current) -> RecordEdit {
        .appleHealth([HealthSample(id: UUID(), metric: "weight", value: kilograms, at: now, timeZone: timeZone)])
    }

    /// In SI history, `number` holds the unrounded stored weight.
    static func storedKilograms(rowId: String, recordJSON: String, engine: HealthEngine, deviceId: String) async -> Double? {
        let history = try? await engine.history(recordJSON: recordJSON, metric: "weight", now: .now, deviceId: deviceId, units: #"{"weight":"si"}"#)
        return history?.rows.first { $0.id == rowId }?.number
    }

    static func spoken(_ step: OnboardingStep, text: String, profile: MyData.Profile) -> String {
        let words = step == .height ? profile.feetInches.map { "\($0.feet) feet \($0.inches) inches" } : nil
        return "\(step.name), \(words ?? text)"
    }

    static func summary(_ step: OnboardingStep, profile: MyData.Profile, weight: (value: String, unit: String)?) -> String? {
        switch step {
        case .sex: profile.sex.map(MyData.sexLabel)
        case .birth: profile.birthYear.map { year in profile.birthMonth.map { "Born \(DayText.monthName($0)) \(year)" } ?? "Born \(year)" }
        case .height: profile.feetInches.map { profile.heightText ?? $0.text } ?? profile.height.map { "\($0) \(profile.heightUnit)" }
        case .weight: weight.map { "\($0.value) \($0.unit)" }
        case .health, .review: nil
        }
    }

    /// Never apply the phone's regional units to a record with values or one from the cloud (`onlyMissing`).
    static func regionUnits(hasValues: Bool, onlyMissing: Bool, current: String, engine: String?) -> String? {
        guard !hasValues, !onlyMissing, let engine, engine != current else { return nil }
        return engine
    }
}

/// The day of birth is never kept.
struct HealthCharacteristics: Equatable {
    var sex: String?
    var birthYear: Int?
    var birthMonth: Int?

    static let none = HealthCharacteristics()

    /// `sex` is HealthKit's biological sex as text.
    init(sex: String? = nil, birth: DateComponents? = nil) {
        self.sex = (sex == "female" || sex == "male") ? sex : nil
        if let year = birth?.year, let month = birth?.month, (1...12).contains(month) {
            birthYear = year
            birthMonth = month
        }
    }
}
