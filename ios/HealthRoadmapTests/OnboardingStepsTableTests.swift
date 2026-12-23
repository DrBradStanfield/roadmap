import CryptoKit
import XCTest
@testable import HealthRoadmap

final class OnboardingStepsTableTests: XCTestCase {
    private typealias Row = [String: Any]
    private let phoneRows = 85
    static let tableSHA256 = "aa717c4130402ffe12ad8194c315806471722927f9cce0a94f191ae116495af5"

    private enum Unknown: Error { case name(String) }

    // The table uses local calendar days. A fixed zone keeps each day the same across test zones.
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

    // A true flag means the answer is held. A stated birth is judged on its own day.
    private func profile(_ row: Any?) throws -> MyData.Profile {
        let held = try XCTUnwrap(row as? Row, "a profile")
        let birth = held["birth"] as? Row
        return MyData.Profile(sex: held["sex"] as? Bool == true ? "female" : nil,
                              birthYear: birth.map { $0["year"] as? Int } ?? (held["birth"] as? Bool == true ? 1970 : nil),
                              birthMonth: birth?["month"] as? Int,
                              height: held["height"] as? Bool == true ? "170" : nil, heightUnit: "cm", feetInches: nil)
    }

    private func birthDay(_ row: Any?) throws -> Date? {
        guard let birth = (row as? Row)?["birth"] as? Row else { return nil }
        return try now(birth["today"], hour: 0)
    }

    // Health-core reads a bare YYYY-MM-DD at the start of the day.
    private func now(_ day: Any?, hour: Int = 12) throws -> Date {
        let parts = try XCTUnwrap(day as? String, "a day").split(separator: "-").compactMap { Int($0) }
        XCTAssertEqual(parts.count, 3, "a day")
        return try XCTUnwrap(gregorian.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: hour)))
    }

    private func day(_ value: Any?) -> String? { value as? String }

    private func held(_ row: Any?) throws -> OnboardingPlan.Ask.Held {
        let held = try XCTUnwrap(row as? Row, "a profile")
        return .init(sex: held["sex"] as? Bool == true, birth: held["birth"] as? Bool == true, height: held["height"] as? Bool == true)
    }

    // `skip` lists answers supplied by Apple Health. Only held answers count as supplied.
    // A supplied weight must be from the last year.
    private func plan(_ ask: Row, onlyMissing: Bool? = nil, hasWeight: Bool? = nil, holdSkipped: Bool = false) throws -> OnboardingPlan {
        var profile = try ask["profile"].map(held) ?? .init(sex: false, birth: false, height: false)
        let skip = try ask["skip"].map(steps) ?? [], today = day(ask["today"]) ?? "2026-10-26"
        var weightDay = day(ask["weightDay"])
        // For next and previous, skipped answers can be marked held without changing the route.
        if holdSkipped {
            profile = .init(sex: profile.sex || skip.contains(.sex), birth: profile.birth || skip.contains(.birth), height: profile.height || skip.contains(.height))
            if skip.contains(.weight) { weightDay = today }
        }
        let fromHealth = try ask["fromHealth"].map(steps) ?? skip
        return try OnboardingPlanEngine.plan(.init(
            profile: profile, hasWeight: hasWeight ?? (ask["hasWeight"] as? Bool) ?? (weightDay != nil), weightDay: weightDay,
            today: today, healthAsked: (ask["healthAsked"] as? Bool) ?? true,
            onlyMissing: onlyMissing ?? (ask["onlyMissing"] as? Bool) ?? false, fromHealth: fromHealth))
    }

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

    private func answer(_ ask: Row) throws -> AnyHashable? {
        if ask["rule"] as? String != "phone.needsFlow", try birthDay(ask["profile"]) != nil { throw Unknown.name("a stated birth in \(ask)") }
        switch ask["rule"] as? String {
        case "phone.needsFlow":
            return OnboardingSteps.needsFlow(try profile(ask["profile"]), now: try birthDay(ask["profile"]) ?? .now)
        case "phone.erasedSince":
            return OnboardingSteps.erasedSince(try XCTUnwrap(ask["onboardedEpoch"] as? Int), epoch: ask["epoch"] as? Int, profile: try profile(ask["profile"]))
        case "phone.fresh":
            var weight = ask
            (weight["profile"], weight["fromHealth"]) = (["sex": true, "birth": true, "height": true], ["weight"])
            return try plan(weight).supplied.contains(.weight)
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
            asked.fromHealth = []  // The table's answer omits the input fromHealth.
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
