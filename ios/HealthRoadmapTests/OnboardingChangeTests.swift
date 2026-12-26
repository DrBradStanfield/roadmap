import XCTest
@testable import HealthRoadmap

/// US-54 AC3b, AC5, AC5d and AC6. Each answer either keeps the page, moves on or gives the view an edit.
final class OnboardingChangeTests: XCTestCase {
    @MainActor
    func testEachStepsEdit_US54_AC5() async throws {
        let engine = try HealthEngine()
        let profile = MyData.Profile(sex: "female", birthYear: 1980, birthMonth: 3, height: "165", heightUnit: "cm", feetInches: nil)
        var kept = OnboardingView.Answers(sex: "female", birthYear: 1980, birthMonth: 3)
        kept.height.text = "165"
        kept.weight.text = "70"
        var otherYear = kept
        otherYear.birthYear = 1981
        var yearOnly = OnboardingView.Answers()
        yearOnly.birthYear = 1981
        XCTAssertFalse(yearOnly.birthAnswered, "a blank month wheel is no answer (US-54 AC15)")
        var changed = kept
        changed.sex = "male"
        changed.birthMonth = 4
        changed.height.text = "170"
        changed.height.edited = true
        changed.weight.text = "72"
        changed.weight.edited = true
        var empty = changed
        empty.sex = nil
        empty.height.text = ""
        empty.weight.text = ""
        var rounded = changed
        rounded.weight.us = true
        rounded.weight.text = "154"
        let today = "2026-10-21"
        func unexpectedConfirmation() -> RecordEdit? {
            XCTFail("Only a stale Health weight needs the stored kilograms")
            return nil
        }
        let rows: [(OnboardingStep, OnboardingView.Answers, OnboardingSteps.Change)] = [
            (.health, kept, .stay),
            (.review, kept, .stay),
            (.sex, empty, .stay),
            (.sex, kept, .unchanged),
            (.sex, changed, .edit(.profile(sex: "male"))),
            (.birth, kept, .unchanged),
            (.birth, yearOnly, .stay),
            (.birth, otherYear, .edit(.profile(birthYear: 1981, birthMonth: 3))),
            (.birth, changed, .edit(.profile(birthYear: 1980, birthMonth: 4))),
            (.height, kept, .unchanged),
            (.height, empty, .stay),
            (.height, changed, .edit(.profile(height: 170))),
            (.weight, kept, .unchanged),
            (.weight, empty, .stay),
            (.weight, rounded, .unchanged),
            (.weight, changed, .edit(.add(metric: "weight", value: 72, day: today), typed: 72))
        ]
        for (step, answers, expected) in rows {
            let result = await OnboardingSteps.change(
                for: step, answers: answers, profile: profile, recordWeight: 70, recordUnits: "si",
                staleWeight: false, confirmedWeight: unexpectedConfirmation, today: today,
                convert: { try? await engine.convert($0, metric: $1, from: $2, to: $3) })
            XCTAssertEqual(result, expected, "\(step)")
        }
    }

    @MainActor
    func testOnlyAnUntouchedStaleWeightUsesTheHealthRow_US54_AC3b() async {
        let confirmed = OnboardingSteps.confirmedWeight(kilograms: 72.57, now: Date(timeIntervalSince1970: 1_792_972_800), timeZone: .gmt)
        var typed = OnboardingView.Answers()
        typed.weight.us = true
        typed.weight.text = "165"
        typed.weight.edited = true
        var unconvertible = typed
        unconvertible.weight.us = false
        let today = "2026-10-26"
        let rows: [(OnboardingView.Answers, RecordEdit?, OnboardingSteps.Change)] = [
            (.init(), confirmed, .edit(confirmed)),
            (.init(), nil, .stay),
            (unconvertible, confirmed, .stay),
            (typed, confirmed, .edit(.add(metric: "weight", value: 165, day: today), typed: 165))
        ]
        for (answers, row, expected) in rows {
            let result = await OnboardingSteps.change(
                for: .weight, answers: answers, profile: nil, recordWeight: 160, recordUnits: "conventional",
                staleWeight: true, confirmedWeight: { row }, today: today, convert: { _, _, _, _ in nil })
            XCTAssertEqual(result, expected)
        }
    }
}
