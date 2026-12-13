import XCTest
@testable import HealthRoadmap

/// US-25 AC69: a failed launch builds again when the app next comes to the foreground, once per
/// return; a build that runs is never doubled, and built parts are never rebuilt.
final class LaunchStateTests: XCTestCase {
    private struct Failed: Error {}
    private typealias State = LaunchState<Int>

    private func name(_ state: State) -> String {
        switch state {
        case .building: "building"
        case .ready(let parts): "ready(\(parts))"
        case .failed: "failed"
        }
    }

    func testTheTransitionTable_US25_AC69() {
        let rows: [(State, State.Event, String, Bool, String)] = [
            (.building, .built(1), "ready(1)", false, "a build lands"),
            (.building, .failed(Failed()), "failed", false, "a build fails"),
            (.building, .foreground, "building", false, "no second build while one runs"),
            (.failed(Failed()), .foreground, "building", true, "a failure builds again at the foreground"),
            (.failed(Failed()), .built(2), "failed", false, "no stray landing"),
            (.failed(Failed()), .failed(Failed()), "failed", false, "no stray failure"),
            (.ready(1), .foreground, "ready(1)", false, "built parts are never rebuilt"),
            (.ready(1), .built(2), "ready(1)", false, "built parts are never replaced"),
            (.ready(1), .failed(Failed()), "ready(1)", false, "built parts never turn into a failure"),
        ]
        for (state, event, next, build, why) in rows {
            let (after, starts) = State.transition(state, event)
            XCTAssertEqual(name(after), next, why)
            XCTAssertEqual(starts, build, why)
        }
    }

    func testOneTryPerReturnToTheForeground_US25_AC69() {
        var (state, starts) = State.transition(.failed(Failed()), .foreground)
        XCTAssertTrue(starts)
        (state, starts) = State.transition(state, .foreground)
        XCTAssertFalse(starts, "a second foreground while the retry runs starts nothing")
        (state, starts) = State.transition(state, .failed(Failed()))
        XCTAssertEqual(name(state), "failed")
        XCTAssertFalse(starts, "a retry that fails waits for the next return, no loop")
        (state, starts) = State.transition(state, .foreground)
        XCTAssertTrue(starts)
        (state, _) = State.transition(state, .built(3))
        XCTAssertEqual(name(state), "ready(3)")
    }

    /// Launch's own wiring (`send`, `start`) over a build that always fails: one build at launch,
    /// one per return to the foreground, none while one runs, none while the app stays in front.
    /// A landing build is not driven here: it needs real AppParts.
    @MainActor
    func testLaunchBuildsAgainOncePerForeground_US25_AC69() async throws {
        var calls = 0
        let launch = Launch { calls += 1; throw Failed() }
        try await settle(launch)
        XCTAssertEqual(calls, 1)

        launch.foreground()
        launch.foreground()
        try await settle(launch)
        XCTAssertEqual(calls, 2, "a foreground while the retry runs starts nothing")

        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(calls, 2, "a failed retry waits for the next return, no loop")

        launch.foreground()
        try await settle(launch)
        XCTAssertEqual(calls, 3)
    }

    /// Waits, up to two seconds, for the running build to land as a failure.
    @MainActor
    private func settle(_ launch: Launch) async throws {
        for _ in 0..<200 {
            if case .failed = launch.state { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("the build never landed")
    }

    /// The cannot-start screen's one way to delete is the erase's existing sentence, word for word.
    func testTheCannotStartSentenceIsTheErasesOwn_US25_AC69() {
        XCTAssertEqual(EraseText.deleteTheApp, "Deleting the app removes everything it keeps on this iPhone.")
        XCTAssertEqual(EraseText.unreadable, "Your record on this iPhone could not be read, so nothing was deleted. Deleting the app removes everything it keeps on this iPhone.")
    }
}
