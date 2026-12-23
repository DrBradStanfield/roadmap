import UIKit
import XCTest
@testable import HealthRoadmap

@MainActor
final class DayCalendarTests: XCTestCase {
    func testTheCalendarOpensWithNoDaySelectedAndOneTapOnTodayPicksIt() throws {
        var picked: [String] = []
        let coordinator = DayCalendar.Coordinator(picked: { picked.append($0) })
        let now = try XCTUnwrap(Calendar(identifier: .gregorian).date(from: DateComponents(year: 2026, month: 11, day: 20, hour: 12)))
        let view = DayCalendar.calendar(delegate: coordinator, now: now, calendar: Calendar(identifier: .gregorian))
        let selection = try XCTUnwrap(view.selectionBehavior as? UICalendarSelectionSingleDate)
        XCTAssertNil(selection.selectedDate, "no day is assumed")
        XCTAssertEqual(view.availableDateRange.end, now, "no day after today")
        coordinator.dateSelection(selection, didSelectDate: DateComponents(year: 2026, month: 11, day: 20))
        XCTAssertEqual(picked, ["2026-11-20"], "one tap on today picks today")
        coordinator.dateSelection(selection, didSelectDate: nil)
        XCTAssertEqual(picked, ["2026-11-20"], "clearing picks nothing")
    }

    func testTheDaySentIsTheGregorianDayInAnyPhoneCalendarAndZone() throws {
        XCTAssertEqual(DayCalendar.calendar(delegate: .init(picked: { _ in })).calendar.identifier, .gregorian)
        for zone in ["Pacific/Auckland", "America/Los_Angeles"] {
            for identifier in [Calendar.Identifier.japanese, .buddhist] {
                var phone = Calendar(identifier: identifier)
                phone.timeZone = try XCTUnwrap(TimeZone(identifier: zone))
                var gregorian = Calendar(identifier: .gregorian)
                gregorian.timeZone = phone.timeZone
                let tapped = try XCTUnwrap(gregorian.date(from: DateComponents(year: 2026, month: 11, day: 20, hour: 12)))
                var withCalendar = phone.dateComponents([.era, .year, .month, .day], from: tapped)
                withCalendar.calendar = phone
                var bare = withCalendar
                bare.calendar = nil
                for components in [withCalendar, bare] {
                    var picked: [String] = []
                    let coordinator = DayCalendar.Coordinator(picked: { picked.append($0) })
                    let view = DayCalendar.calendar(delegate: coordinator, calendar: phone)
                    let selection = try XCTUnwrap(view.selectionBehavior as? UICalendarSelectionSingleDate)
                    coordinator.dateSelection(selection, didSelectDate: components)
                    XCTAssertEqual(picked, ["2026-11-20"], "\(identifier) \(zone) calendar attached: \(components.calendar != nil)")
                }
            }
        }
    }
}
