import XCTest
@testable import HealthRoadmap

/// US-56 AC2, AC7a, AC9 (survey row 6): Sleep's page and the other live pages hold their read in
/// one `LiveRead`, changed only by `transition`. A removal clears what was drawn, a refresh lands
/// as read, a day read marks that day only, and the card's reading stays to be reached until the
/// first values land.
final class LiveReadTests: XCTestCase {
    typealias Read = LiveRead

    static let first = ReadFor(wakes: 0, shows: 1)
    static let again = ReadFor(wakes: 0, shows: 2)
    static let removed = ReadFor(wakes: 0, shows: 2, removals: 1)
    static let monday = Date(timeIntervalSince1970: 1_796_000_000)
    static let tuesday = monday.addingTimeInterval(86_400)

    func testTransitionTable_US56_AC9() {
        let (first, again, removed, monday, tuesday) = (Self.first, Self.again, Self.removed, Self.monday, Self.tuesday)
        let drawing = Read.reading(asked: again, done: first, drawn: .shown, hours: [monday])
        let table: [(String, Read, Read.Event, Read)] = [
            ("the first ask: nothing drawn yet", .unasked, .asked(first, clears: false),
             .reading(asked: first, done: nil, drawn: .never, hours: [])),
            ("nothing lands before an ask", .unasked, .landed, .unasked),
            ("no day is read before an ask", .unasked, .dayRead(monday), .unasked),
            ("the first landing ends the opening", .reading(asked: first, done: nil, drawn: .never, hours: []), .landed,
             .reading(asked: first, done: nil, drawn: .shown, hours: [])),
            ("a refresh lands as read", drawing, .refreshed(again), .read(again, hours: [monday])),
            ("a read finished before lands as read too", .unasked, .refreshed(first), .read(first, hours: [])),
            ("a day read marks that day", drawing, .dayRead(tuesday),
             .reading(asked: again, done: first, drawn: .shown, hours: [monday, tuesday])),
            ("a day read after the read marks that day", .read(again, hours: []), .dayRead(monday), .read(again, hours: [monday])),
            ("a late landing keeps the read", .read(again, hours: [monday]), .landed, .read(again, hours: [monday])),
            ("a new ask after a read keeps it as done, forgets the days", .read(first, hours: [monday]), .asked(again, clears: false),
             .reading(asked: again, done: first, drawn: .shown, hours: [])),
            ("a removal clears what was drawn", .read(first, hours: [monday]), .asked(removed, clears: true),
             .reading(asked: removed, done: first, drawn: .cleared, hours: [])),
            ("a cleared page stays cleared on the next ask", .reading(asked: removed, done: first, drawn: .cleared, hours: []),
             .asked(removed, clears: false), .reading(asked: removed, done: first, drawn: .cleared, hours: [])),
            ("a removal before the first landing still clears", .reading(asked: first, done: nil, drawn: .never, hours: []),
             .asked(removed, clears: true), .reading(asked: removed, done: nil, drawn: .cleared, hours: [])),
            ("a landing after a removal shows again", .reading(asked: removed, done: first, drawn: .cleared, hours: []), .landed,
             .reading(asked: removed, done: first, drawn: .shown, hours: [])),
        ]
        for (name, state, event, expected) in table {
            XCTAssertEqual(LiveRead.transition(state, event), expected, name)
        }
    }

    /// What the pages read off the state: Sleep's removal check uses the last finished read, the
    /// other pages the read under way (US-56 AC2, Codex R2).
    func testWhatThePagesReadOffTheState_US56_AC7a() {
        let state = Read.reading(asked: Self.removed, done: Self.first, drawn: .cleared, hours: [Self.monday])
        XCTAssertEqual(state.asked, Self.removed)
        XCTAssertEqual(state.done, Self.first)
        XCTAssertEqual(state.hours, [Self.monday])
        XCTAssertFalse(state.isRead)
        XCTAssertTrue(Read.read(Self.again, hours: []).isRead)
        XCTAssertEqual(Read.read(Self.again, hours: []).drawn, .shown)
        XCTAssertEqual(Read.unasked.drawn, .never)
        XCTAssertNil(Read.unasked.asked)
        XCTAssertNil(Read.unasked.done)
        XCTAssertTrue(LiveRead.removed(since: Self.first, Self.removed))
        XCTAssertFalse(LiveRead.removed(since: Self.first, Self.again))
        XCTAssertFalse(LiveRead.removed(since: nil, Self.removed))
    }
}
