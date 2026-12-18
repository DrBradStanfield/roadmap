import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-54: the phone answers every `phone.*` row of the table health-core states the rule in
/// (packages/health-core/src/__fixtures__/onboarding-steps-cases.json, made by onboarding-steps-cases.test.ts from
/// onboarding-steps.ts and copied here by ios/scripts/build-engine.mjs). The plan's rows (start, first, next,
/// previous, fresh, supplied, plan) are asked of the app's bundled engine through `onboardingPlanJson`, as the view
/// asks it (US-54 AC14); the rest of the Swift `OnboardingSteps`. The `web.*` rows are the web's and are not read here. An unknown
/// rule or step fails, and so do a phone-row count and a table hash other than the ones checked here,
/// so a changed table never passes unread; onboarding-steps-cases.test.ts checks the same hash in CI.
/// The table counts a Gregorian year for a weight's freshness, so the replay pins a Gregorian calendar.
final class OnboardingStepsTableTests: XCTestCase {
    private typealias Row = [String: Any]
    /// `phone.*` rows this replay was checked against; a table with more or fewer fails.
    private let phoneRows = 85
    /// SHA-256 of the table file's bytes this replay was checked against. After a regenerated table,
    /// check the Swift against each changed row, then update this pin.
    static let tableSHA256 = "aa717c4130402ffe12ad8194c315806471722927f9cce0a94f191ae116495af5"

    private enum Unknown: Error { case name(String) }

    /// The table's days are local calendar days; one fixed zone keeps a day a day in either test zone.
    private let gregorian: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }()

    private func table() throws -> Row {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "onboarding-steps-cases", withExtension: "json"),
                                "the case table is missing; run ios/scripts/build-engine.mjs")
        let data = try Data(contentsOf: url)
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(hash, Self.tableSHA256, "the table changed: check the Swift against each changed row, then update tableSHA256")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Row)
    }

    private func step(_ name: Any?) throws -> OnboardingStep {
        switch name as? String {
        case "health": return .health
        case "sex": return .sex
        case "birth": return .birth
        case "height": return .height
        case "weight": return .weight
        case "review": return .review
        case let name: throw Unknown.name("step \(name ?? "nil")")
        }
    }

    private func steps(_ names: Any?) throws -> Set<OnboardingStep> {
        Set(try XCTUnwrap(names as? [Any], "a list of steps").map(step))
    }

    /// The table holds whether each answer is held; any value stands for "held". A birth may be stated
    /// instead (year, month and the day it is judged on, US-54 AC11), so the rule decides whether it is held.
    private func profile(_ row: Any?) throws -> MyData.Profile {
        let held = try XCTUnwrap(row as? Row, "a profile")
        let birth = held["birth"] as? Row
        return MyData.Profile(sex: held["sex"] as? Bool == true ? "female" : nil,
                              birthYear: birth.map { $0["year"] as? Int } ?? (held["birth"] as? Bool == true ? 1970 : nil),
                              birthMonth: birth?["month"] as? Int,
                              height: held["height"] as? Bool == true ? "170" : nil, heightUnit: "cm", feetInches: nil)
    }

    /// The start of a stated birth's day, the moment health-core reads it as; nil for a plain "held".
    private func birthDay(_ row: Any?) throws -> Date? {
        guard let birth = (row as? Row)?["birth"] as? Row else { return nil }
        return try now(birth["today"], hour: 0)
    }

    /// Noon on the table's `YYYY-MM-DD`, in the replay's Gregorian calendar; `hour` 0 for its start, the moment
    /// health-core reads a bare day as.
    private func now(_ day: Any?, hour: Int = 12) throws -> Date {
        let parts = try XCTUnwrap(day as? String, "a day").split(separator: "-").compactMap { Int($0) }
        XCTAssertEqual(parts.count, 3, "a day")
        return try XCTUnwrap(gregorian.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: hour)))
    }

    private func day(_ value: Any?) -> String? { value as? String }

    /// A table profile as the plan's ask holds it: each answer held or not (a stated birth is only in needsFlow rows).
    private func held(_ row: Any?) throws -> OnboardingPlan.Ask.Held {
        let held = try XCTUnwrap(row as? Row, "a profile")
        return .init(sex: held["sex"] as? Bool == true, birth: held["birth"] as? Bool == true, height: held["height"] as? Bool == true)
    }

    /// The engine's plan for a row's ask; what a rule's rows leave out takes a value that rule never reads. A row's
    /// `skip` (what Apple Health supplied) is sent as what Health filled in (`fromHealth`): the engine supplies a
    /// question only where the record holds it, and a weight only from the last year. `start` and `first` read the
    /// skip only once sex, birth and height are held, and then only whether it is empty, beside the weight's own
    /// freshness, so the row's own profile and weight answer the same. `next` and `previous` never read whether a
    /// skipped question is held, so `holdSkipped` marks each held, and a skipped weight as from the row's day.
    private func plan(_ ask: Row, onlyMissing: Bool? = nil, hasWeight: Bool? = nil, holdSkipped: Bool = false) throws -> OnboardingPlan {
        var profile = try ask["profile"].map(held) ?? .init(sex: false, birth: false, height: false)
        let skip = try ask["skip"].map(steps) ?? [], today = day(ask["today"]) ?? "2026-10-26"
        var weightDay = day(ask["weightDay"])
        if holdSkipped {
            profile = .init(sex: profile.sex || skip.contains(.sex), birth: profile.birth || skip.contains(.birth), height: profile.height || skip.contains(.height))
            if skip.contains(.weight) { weightDay = today }
        }
        let fromHealth = try ask["fromHealth"].map(steps) ?? skip
        return try OnboardingPlanEngine.plan(.init(
            profile: profile, hasWeight: hasWeight ?? (ask["hasWeight"] as? Bool) ?? (weightDay != nil), weightDay: weightDay,
            today: today, healthAsked: (ask["healthAsked"] as? Bool) ?? true,
            onlyMissing: try onlyMissing ?? (ask["onlyMissing"] as? Bool) ?? false, fromHealth: fromHealth))
    }

    /// The table's whole plan answer as the flow's plan.
    private func plan(answer value: Any?) throws -> OnboardingPlan {
        let answer = try XCTUnwrap(value as? Row, "a plan")
        var plan = OnboardingPlan(supplied: try steps(answer["supplied"]), first: try step(answer["first"]), next: [:], previous: [:])
        for row in try XCTUnwrap(answer["steps"] as? [Row], "the plan's steps") {
            let page = try step(row["step"])
            if !(row["next"] is NSNull) { plan.next[page] = try step(row["next"]) }
            if !(row["previous"] is NSNull) { plan.previous[page] = try step(row["previous"]) }
        }
        return plan
    }
    private func bool(_ ask: Row, _ key: String) throws -> Bool { try XCTUnwrap(ask[key] as? Bool, key) }

    /// The Swift's answer to one row's ask, in the table's terms: a step name, a step set, yes or no, or nil.
    private func answer(_ ask: Row) throws -> AnyHashable? {
        // A stated birth is judged on its own day: only needsFlow takes that day yet; another rule's row fails here.
        if ask["rule"] as? String != "phone.needsFlow", try birthDay(ask["profile"]) != nil { throw Unknown.name("a stated birth in \(ask)") }
        switch ask["rule"] as? String {
        case "phone.needsFlow":
            return OnboardingSteps.needsFlow(try profile(ask["profile"]), now: try birthDay(ask["profile"]) ?? .now)
        case "phone.erasedSince":
            return OnboardingSteps.erasedSince(try XCTUnwrap(ask["onboardedEpoch"] as? Int), epoch: ask["epoch"] as? Int, profile: try profile(ask["profile"]))
        // A weight is fresh where the plan supplies Apple Health's weight on a record that holds every answer.
        case "phone.fresh":
            var weight = ask
            (weight["profile"], weight["fromHealth"]) = (["sex": true, "birth": true, "height": true], ["weight"])
            return try plan(weight).supplied.contains(.weight)
        // `start` is the plan's first page off a cloud connect; its rows read no weight beyond the day's.
        case "phone.start":
            return try plan(ask, onlyMissing: false).first
        case "phone.first":
            return try plan(ask).first
        case "phone.next":
            return try plan(ask, holdSkipped: true).next[try step(ask["after"])]
        case "phone.previous":
            return try plan(ask, hasWeight: false, holdSkipped: true).previous[try step(ask["before"])]
        case "phone.plan":
            var asked = try plan(ask)
            asked.fromHealth = []  // the table's answer holds what the engine sends, not what it was asked
            return asked as AnyHashable
        case "phone.supplied":
            return try plan(ask).supplied
        case "phone.birthFault":
            let birth = MyData.Profile(sex: nil, birthYear: try XCTUnwrap(ask["birthYear"] as? Int), birthMonth: ask["birthMonth"] as? Int,
                                       height: nil, heightUnit: "cm", feetInches: nil)
            return OnboardingSteps.birthFault(birth, now: try now(ask["today"], hour: 0))
        case let rule: throw Unknown.name("rule \(rule ?? "nil")")
        }
    }

    /// The table's answer in the same terms: a step name becomes the step, a list the step set, and
    /// `phone.birthFault`'s words stay words.
    private func expected(_ value: Any?, rule: String?) throws -> AnyHashable? {
        switch value {
        case is NSNull, nil: return nil
        case let flag as Bool: return flag
        case let list as [Any]: return try steps(list)
        case let words as String where rule == "phone.birthFault": return words
        case let answer as Row where rule == "phone.plan": return try plan(answer: answer)
        case let name: return try step(name)
        }
    }

    func testEveryPhoneRow_US54() throws {
        let cases = try XCTUnwrap(try table()["cases"] as? [Row])
        let phone = cases.filter { (($0["ask"] as? Row)?["rule"] as? String)?.hasPrefix("phone.") == true }
        XCTAssertEqual(phone.count, phoneRows, "the table changed: check the Swift against it, then update phoneRows")
        for row in phone {
            let name = row["name"] as? String ?? "?"
            let ask = try XCTUnwrap(row["ask"] as? Row, name)
            XCTAssertEqual(try answer(ask), try expected(row["answer"], rule: ask["rule"] as? String), name)
        }
    }
}
