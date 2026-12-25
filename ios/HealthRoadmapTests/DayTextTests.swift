import SwiftUI
import XCTest
@testable import HealthRoadmap

final class DayTextTests: XCTestCase {
    func testTheDayIsThePhonesLocalDay() throws {
        let morningInAuckland = try Date("2026-10-20T20:30:00Z", strategy: .iso8601)
        var auckland = Calendar(identifier: .gregorian)
        auckland.timeZone = try XCTUnwrap(TimeZone(identifier: "Pacific/Auckland"))
        XCTAssertEqual(DayText.iso(morningInAuckland, calendar: auckland), "2026-10-21")
    }

    func testTheDayIsGregorianWhateverCalendarThePhoneUses() throws {
        let morningInAuckland = try Date("2026-10-20T20:30:00Z", strategy: .iso8601)
        for identifier in [Calendar.Identifier.japanese, .buddhist, .islamicUmmAlQura, .persian, .hebrew] {
            var phone = Calendar(identifier: identifier)
            phone.timeZone = try XCTUnwrap(TimeZone(identifier: "Pacific/Auckland"))
            XCTAssertEqual(DayText.iso(morningInAuckland, calendar: phone), "2026-10-21", "\(identifier)")
        }
    }

    func testAScreeningMonthAndAChartDayAreNotShifted() throws {
        XCTAssertTrue(DayText.month("2025-03").contains("2025"))
        XCTAssertEqual(DayText.month("not a month"), "not a month")
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let date = try XCTUnwrap(DayText.date("2026-10-01"))
        XCTAssertEqual(utc.dateComponents([.year, .month, .day], from: date), DateComponents(year: 2026, month: 10, day: 1))
        XCTAssertNil(DayText.date("2026-10"))
    }

    func testBirthYearsAreGregorian() throws {
        let now = try Date("2026-10-21T00:00:00Z", strategy: .iso8601)
        let years = DayText.birthYears(now: now)
        XCTAssertEqual(years.first, 2026)
        XCTAssertEqual(years.last, 1900)
    }

    func testBirthMonthsStopAtThisMonthThisYear_US54_AC5b() throws {
        let now = try Date("2026-10-21T00:00:00Z", strategy: .iso8601)
        XCTAssertEqual(DayText.birthMonths(year: 2026, now: now), Array(1...10))
        XCTAssertEqual(DayText.birthMonths(year: 2025, now: now), Array(1...12))
        XCTAssertEqual(DayText.latestBirthMonth(year: 2026, now: now), 10, "onboarding moves a later month back to this one")
        XCTAssertEqual(DayText.latestBirthMonth(year: 2025, now: now), 12)
    }

    func testAStoredFutureMonthStaysInTheMenu_US54_AC5b() throws {
        let now = try Date("2026-10-21T00:00:00Z", strategy: .iso8601)
        XCTAssertEqual(DayText.birthMonths(year: 2026, now: now, keeping: 12), Array(1...10) + [12])
        XCTAssertEqual(DayText.birthMonths(year: 2026, now: now, keeping: 3), Array(1...10))
        XCTAssertEqual(DayText.birthMonths(year: 2026, now: now, keeping: nil), Array(1...10))
    }

    func testANewBirthYearMovesAFutureMonthBack_US54_AC5b() throws {
        let now = try Date("2026-10-21T00:00:00Z", strategy: .iso8601)
        XCTAssertEqual(RecordEdit.birthYear(2026, storedMonth: 12, now: now), .profile(birthYear: 2026, birthMonth: 10))
        XCTAssertEqual(RecordEdit.birthYear(2026, storedMonth: 4, now: now), .profile(birthYear: 2026))
        XCTAssertEqual(RecordEdit.birthYear(2025, storedMonth: 12, now: now), .profile(birthYear: 2025))
        XCTAssertEqual(RecordEdit.birthYear(2026, storedMonth: nil, now: now), .profile(birthYear: 2026))
    }

    /// Out of range on both sides of 1 to 12, with 1 and 12 themselves as controls.
    func testAStoredMonthOutside1To12ShowsAsItsNumber_US54_AC5e() throws {
        let now = try Date("2026-10-21T00:00:00Z", strategy: .iso8601)
        for month in [Int.min, -1, 0, 13, 99, Int.max] {
            XCTAssertEqual(DayText.monthName(month), String(month))
            XCTAssertEqual(DayText.birthMonths(year: 1980, now: now, keeping: month), Array(1...12) + [month], "never a blank menu")
            XCTAssertEqual(RecordEdit.birthYear(2026, storedMonth: month, now: now), .profile(birthYear: 2026), "a new year writes no month in its place")
        }
        XCTAssertEqual([1, 12].map(DayText.monthName), [DayText.gregorian.monthSymbols.first, DayText.gregorian.monthSymbols.last])
        for month in [1, 12] { XCTAssertEqual(DayText.birthMonths(year: 1980, now: now, keeping: month), Array(1...12)) }
    }

    @MainActor
    func testSettingsOpensForABirthMonthOutside1To12_US54_AC5e() async throws {
        let engine = try HealthEngine()
        for month in [13, 0, -1] {
            let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: folder) }
            let store = try RecordStore(folder: folder, engine: engine, deviceId: "ios-test")
            await XCTAssertSaved(await store.apply(.profile(sex: "male", birthYear: 1980, birthMonth: 5, height: 178)))
            let record = store.recordJSON.replacing("\"birthMonth\":5", with: "\"birthMonth\":\(month)")
            XCTAssertNotEqual(record, store.recordJSON)
            await store.showCloud(HealthEngine.CloudView(record: record, erase: "e-1", session: 7)).value
            XCTAssertEqual(store.myData?.profile.birthMonth, month)

            let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
            let window = UIWindow(windowScene: scene)
            let reminders = ReminderScheduler(center: FakeNotificationCenter(), folder: folder, erasures: { 0 }) { _ in throw CancellationError() }
            window.rootViewController = UIHostingController(rootView: MyHealthHost.view(store: store, engine: engine, layout: .settings).environment(reminders))
            window.makeKeyAndVisible()
            try await Task.sleep(for: .milliseconds(500))
            window.isHidden = true
            XCTAssertEqual(store.recordJSON, record, "opening Settings changes nothing")
        }
    }

    /// The engine judges “this month” at UTC+14 in any phone zone.
    func testTheLatestBirthMonthIsJudgedWhereTheDayBeginsFirst_US54_AC5b() throws {
        let october = try Date("2026-09-30T10:30:00Z", strategy: .iso8601)
        XCTAssertEqual(DayText.latestBirthMonth(year: 2026, now: october), 10)
        XCTAssertEqual(RecordEdit.birthYear(2026, storedMonth: 10, now: october), .profile(birthYear: 2026))
        let newYear = try Date("2026-12-31T10:30:00Z", strategy: .iso8601)
        XCTAssertEqual(DayText.latestBirthMonth(year: 2026, now: newYear), 12)
        XCTAssertEqual(DayText.latestBirthMonth(year: 2027, now: newYear), 1)
        XCTAssertEqual(RecordEdit.birthYear(2026, storedMonth: 12, now: newYear), .profile(birthYear: 2026))
    }

    func testAStoredDayPrintsAsItself() {
        XCTAssertTrue(DayText.short("2026-10-20").contains("20"), DayText.short("2026-10-20"))
        XCTAssertEqual(DayText.short("not a day"), "not a day")
    }

    func testARowsDateIsMonthAndYear_US62() {
        let shown = DayText.monthYear("2026-10-01")
        XCTAssertTrue(shown.contains("2026"), shown)
        XCTAssertFalse(shown.contains("1 ") || shown.contains(" 1,") || shown.contains("Sep"), shown)
        XCTAssertEqual(DayText.monthYear("not a day"), "not a day")
    }

    /// Use local noon for the date picker and values sent to Apple Health so the day never shifts.
    func testNoonIsTwelveOnThatDayInTheZone() throws {
        let auckland = try XCTUnwrap(TimeZone(identifier: "Pacific/Auckland"))
        XCTAssertEqual(DayText.noon("2026-10-21", timeZone: auckland), try Date("2026-10-20T23:00:00Z", strategy: .iso8601))
        XCTAssertEqual(DayText.noon("2026-10-21", timeZone: .gmt), try Date("2026-10-21T12:00:00Z", strategy: .iso8601))
        XCTAssertNil(DayText.noon("not a day"))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = auckland
        XCTAssertEqual(DayText.iso(try XCTUnwrap(DayText.noon("2026-04-05", timeZone: auckland)), calendar: calendar), "2026-04-05", "the day the clocks go back")
    }
}
