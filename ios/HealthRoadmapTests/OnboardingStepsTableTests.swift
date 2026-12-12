import CryptoKit
import XCTest
@testable import HealthRoadmap

/// US-54: the phone's onboarding steps (`OnboardingSteps`) answer every `phone.*` row of the table
/// health-core states the rule in (packages/health-core/src/__fixtures__/onboarding-steps-cases.json,
/// made by onboarding-steps-cases.test.ts from onboarding-steps.ts and copied here by
/// ios/scripts/build-engine.mjs). The `web.*` rows are the web's and are not read here. An unknown
/// rule or step fails, and so do a phone-row count and a table hash other than the ones checked here,
/// so a changed table never passes unread; onboarding-steps-cases.test.ts checks the same hash in CI.
/// The table counts a Gregorian year for a weight's freshness, so the replay pins a Gregorian calendar.
final class OnboardingStepsTableTests: XCTestCase {
    private typealias Row = [String: Any]
    /// `phone.*` rows this replay was checked against; a table with more or fewer fails.
    private let phoneRows = 78
    /// SHA-256 of the table file's bytes this replay was checked against. After a regenerated table,
    /// check the Swift against each changed row, then update this pin.
    static let tableSHA256 = "06c8fe595aba5cd05eeb5543efc04ad10662cf38204a18a352b5c82edce97a52"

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
        case "phone.fresh":
            return OnboardingSteps.fresh(day(ask["weightDay"]), now: try now(ask["today"]), calendar: gregorian)
        case "phone.start":
            return OnboardingSteps.start(try profile(ask["profile"]), healthAsked: try bool(ask, "healthAsked"), skip: try steps(ask["skip"]),
                                         weightDay: day(ask["weightDay"]), now: try now(ask["today"]), calendar: gregorian)
        case "phone.first":
            // `first` reads the phone's own clock through `start`; a row whose answer turns on a weight's age would
            // need it to take the table's day. None does yet: such a row fails here, to be ported on purpose.
            let held = try profile(ask["profile"]), onlyMissing = try bool(ask, "onlyMissing"), healthAsked = try bool(ask, "healthAsked")
            let skip = try steps(ask["skip"])
            XCTAssertFalse(!onlyMissing && healthAsked && !OnboardingSteps.needsFlow(held) && !skip.isEmpty,
                           "a phone.first row that reads the clock: \(ask)")
            return OnboardingSteps.first(held, onlyMissing: onlyMissing, healthAsked: healthAsked, skip: skip,
                                         weightDay: day(ask["weightDay"]), hasWeight: try bool(ask, "hasWeight"))
        case "phone.next":
            return OnboardingSteps.next(after: try step(ask["after"]), profile: try profile(ask["profile"]), hasWeight: try bool(ask, "hasWeight"),
                                        onlyMissing: try bool(ask, "onlyMissing"), skip: try steps(ask["skip"]))
        case "phone.previous":
            return OnboardingSteps.previous(before: try step(ask["before"]), onlyMissing: try bool(ask, "onlyMissing"), skip: try steps(ask["skip"]))
        case "phone.supplied":
            return OnboardingSteps.supplied(fromHealth: try steps(ask["fromHealth"]), profile: try profile(ask["profile"]),
                                            weightDay: day(ask["weightDay"]), now: try now(ask["today"]), calendar: gregorian)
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
