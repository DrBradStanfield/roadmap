import XCTest
@testable import HealthRoadmap

final class LiveAccessTests: XCTestCase {
    private let a: [LiveMetric: LiveCard] = [.steps: LiveCard(value: 9000, date: Date(timeIntervalSince1970: 1_792_900_000), trend: [])]
    private let b: [LiveMetric: LiveCard] = [.sleep: LiveCard(value: 27000, date: Date(timeIntervalSince1970: 1_792_900_000), trend: [])]
    private let fitness = HealthTopic.fitness.liveMetrics, sleep = HealthTopic.sleep.liveMetrics

    func testEveryStateMeetsEveryEvent_US56_AC5d() {
        typealias Row = (from: LiveAccess, event: LiveAccess.Event, to: LiveAccess, why: String)
        let rows: [Row] = [
            (.unknown, .checked(nil), .unknown, "a failed check keeps unknown"),
            (.needsAccess, .checked(nil), .needsAccess, "a failed check keeps the Turn On row"),
            (.granted, .checked(nil), .granted, "a failed check keeps granted"),
            (.read(a), .checked(nil), .read(a), "a failed check keeps the cards"),
            (.read([:]), .checked(nil), .read([:]), "a failed check keeps the Open Settings row"),
            (.unknown, .checked(true), .needsAccess, "the sheet is due"),
            (.needsAccess, .checked(true), .needsAccess, "still due"),
            (.granted, .checked(true), .needsAccess, "reset before the first read"),
            (.read(a), .checked(true), .needsAccess, "reset: the cards go"),
            (.read([:]), .checked(true), .needsAccess, "reset after an empty read"),
            (.unknown, .checked(false), .granted, "answered: granted, nothing read yet"),
            (.needsAccess, .checked(false), .granted, "the sheet answered: granted, not read"),
            (.granted, .checked(false), .granted, "still granted"),
            (.read(a), .checked(false), .read(a), "the cards stay until the next read"),
            (.read([:]), .checked(false), .read([:]), "the empty read stays"),
            // A stale read must never draw cards after access was withdrawn.
            (.unknown, .cardsRead(b), .unknown, "no answer yet: a read draws nothing"),
            (.needsAccess, .cardsRead(b), .needsAccess, "access withdrawn: a read draws nothing"),
            (.granted, .cardsRead(b), .read(b), "the first read draws"),
            (.granted, .cardsRead([:]), .read([:]), "a first read with none: Open Settings may show"),
            (.read(a), .cardsRead(b), .read(b), "a new read replaces the cards"),
            (.read(a), .cardsRead([:]), .read([:]), "a read with none empties them"),
            (.read([:]), .cardsRead(b), .read(b), "data after Open Settings: the cards draw"),
            // A locked phone or cancellation can cause readFailed. Only an empty read warrants Open Settings.
            (.unknown, .readFailed, .unknown, "nothing known"),
            (.needsAccess, .readFailed, .needsAccess, "the Turn On row stays"),
            (.granted, .readFailed, .granted, "not read: no Open Settings row (AC5d)"),
            (.read(a), .readFailed, .read(a), "a locked phone keeps what was drawn (AC13)"),
            (.read([:]), .readFailed, .read([:]), "the empty read stays"),
            // An erase clears the cards until the next read.
            (.unknown, .forgot, .unknown, "nothing to forget"),
            (.needsAccess, .forgot, .needsAccess, "the Turn On row stays"),
            (.granted, .forgot, .granted, "nothing drawn"),
            (.read(a), .forgot, .granted, "the cards go, access stays"),
            (.read([:]), .forgot, .granted, "no Open Settings row until the next read"),
        ]
        for row in rows {
            XCTAssertEqual(LiveAccess.transition(row.from, row.event), row.to, "\(row.from) + \(row.event): \(row.why)")
        }
        let states: [LiveAccess] = [.unknown, .needsAccess, .granted, .read(a), .read([:])]
        let events: [LiveAccess.Event] = [.checked(nil), .checked(true), .checked(false), .cardsRead(b), .readFailed, .forgot]
        for state in states {
            for event in events {
                XCTAssertTrue(rows.contains { $0.from == state && $0.event == event }, "no row for \(state) + \(event)")
            }
        }
    }

    func testTheLaunchState_US56_AC15() {
        XCTAssertEqual(LiveAccess.launch(a), .read(a))
        XCTAssertEqual(LiveAccess.launch([:]), .unknown)
        XCTAssertEqual(LiveAccess.read(a).cards, a)
        XCTAssertEqual(LiveAccess.granted.cards, [:])
        XCTAssertEqual(LiveAccess.needsAccess.cards, [:])
    }

    func testEachPlaceShowsFromTheState_US56_AC5b_AC5d() {
        let both = a.merging(b) { $1 }
        XCTAssertEqual(LiveShown.shown(fitness, connected: true, access: .needsAccess, keepsReconnect: true), .turnOn)
        XCTAssertEqual(LiveShown.shown(fitness, connected: false, access: .needsAccess, keepsReconnect: true), .nothing, "not connected: the settings row is the way in")
        XCTAssertEqual(LiveShown.shown(sleep, connected: true, access: .needsAccess, keepsReconnect: false), .nothing, "Turn On is said once, in Fitness")
        XCTAssertEqual(LiveShown.shown(fitness, connected: true, access: .unknown, keepsReconnect: true), .nothing, "unknown: nothing flashes")
        XCTAssertEqual(LiveShown.shown(fitness, connected: true, access: .granted, keepsReconnect: true), .nothing, "granted, not read: no Open Settings row (AC5d)")
        XCTAssertEqual(LiveShown.shown(fitness, connected: true, access: .read([:]), keepsReconnect: true), .reconnect, "read, none: Open Settings (AC5b)")
        XCTAssertEqual(LiveShown.shown(sleep, connected: true, access: .read([:]), keepsReconnect: false), .nothing)
        XCTAssertEqual(LiveShown.shown(fitness, connected: true, access: .read(both), keepsReconnect: true), .cards([.steps]))
        XCTAssertEqual(LiveShown.shown(fitness, connected: true, access: .read(b), keepsReconnect: true), .nothing, "only sleep: Fitness hides (US-73 AC2)")
        XCTAssertEqual(LiveShown.shown(sleep, connected: true, access: .read(both), keepsReconnect: false), .cards([.sleep]))
    }
}
