import XCTest
@testable import HealthRoadmap

/// US-25 AC89.
@MainActor
final class PartsGateTests: XCTestCase {
    func testTheTransitionTable_US25_AC89() {
        for life in PartsLife.allCases {
            for event in PartsLife.Event.allCases {
                for idle in [true, false] {
                    let next: PartsLife = switch (life, event, idle) {
                    case (.open, .freeze, _): .frozen
                    case (.frozen, .lift, _): .open
                    case (.frozen, .retire, true): .retired
                    default: life
                    }
                    XCTAssertEqual(PartsLife.transition(life, event, idle: idle), next, "\(life) \(event), idle \(idle)")
                }
            }
        }
    }

    func testOpenLetsAnyCallIn_US25_AC89() throws {
        XCTAssertNoThrow(try PartsGate().check())
    }

    func testAFreezeRefusesNewWorkAndLetsAdmittedWorkFinish_US25_AC89() async throws {
        let gate = PartsGate()
        let hold = ClinicalHold()
        let work = Task {
            try await gate.run {
                await hold.pause()
                try gate.check()
                // Work it starts on the way is part of it.
                return try await gate.run { try gate.check(); return true }
            }
        }
        await hold.waitForPause()
        gate.freeze()
        XCTAssertThrowsError(try gate.check(), "a call from outside")
        XCTAssertNil(gate.admit())
        XCTAssertFalse(gate.retire(), "work still runs")
        let early = await gate.drained(by: .now + .milliseconds(60))
        XCTAssertFalse(early, "it gives up at the deadline")
        hold.release()
        let finished = try await work.value
        XCTAssertTrue(finished)
        let drained = await gate.drained(by: .now + .seconds(5))
        XCTAssertTrue(drained)
        XCTAssertTrue(gate.retire())
    }

    func testWorkThatOutlivesItsTicketIsRefused_US25_AC89() async throws {
        let gate = PartsGate()
        let hold = ClinicalHold()
        let stray = try await gate.run {
            Task { () -> Bool in
                await hold.pause()
                return (try? gate.check()) != nil
            }
        }
        await hold.waitForPause()
        gate.freeze()
        hold.release()
        let passed = await stray.value
        XCTAssertFalse(passed, "the ticket ended with the work that held it")
    }

    func testAnotherGatesTicketOpensNothing_US25_AC89() async throws {
        let (old, new) = (PartsGate(), PartsGate())
        new.freeze()
        let passed = try await old.run { (try? new.check()) != nil }
        XCTAssertFalse(passed)
    }

    func testServingWorkIsLetInWhileFrozenAndNeverOnceRetired_US25_AC89() async throws {
        let gate = PartsGate()
        gate.freeze()
        let passed = try await gate.run(.serving) { (try? gate.check()) != nil }
        XCTAssertTrue(passed)
        XCTAssertTrue(gate.retire())
        XCTAssertNil(gate.admit(.serving))
        gate.lift()
        XCTAssertTrue(gate.retired, "retired is final")
        XCTAssertThrowsError(try gate.check())
    }
}
