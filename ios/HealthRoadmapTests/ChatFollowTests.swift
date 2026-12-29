import SwiftUI
import XCTest
@testable import HealthRoadmap

@MainActor
final class ChatFollowTests: XCTestCase {
    func testTheFollowTable_US52_AC29() {
        let rows: [(ChatFollow.Event, fromFollowing: ChatFollow, fromReading: ChatFollow)] = [
            (.toLatest, .following, .following),
            (.moved(up: true, fromEnd: 400), .reading, .reading),
            (.moved(up: true, fromEnd: 30), .reading, .reading),
            (.moved(up: true, fromEnd: 0), .following, .following),
            (.moved(up: true, fromEnd: -40), .following, .following),
            (.moved(up: false, fromEnd: 400), .following, .reading),
            (.moved(up: false, fromEnd: 100), .following, .reading),
            (.moved(up: false, fromEnd: 99), .following, .following),
            (.moved(up: false, fromEnd: 0), .following, .following),
        ]
        for (event, fromFollowing, fromReading) in rows {
            XCTAssertEqual(ChatFollow.transition(.following, event), fromFollowing, "following + \(event)")
            XCTAssertEqual(ChatFollow.transition(.reading, event), fromReading, "reading + \(event)")
        }
    }

    @Observable
    final class Model {
        var follow = ChatFollow.following
        var lines = (0..<40).map { "Line \($0). " + String(repeating: "Some words to read. ", count: $0 % 7 + 1) }
    }

    private struct Host: View {
        @Bindable var model: Model
        var body: some View {
            ChatScroll(follow: $model.follow, latest: model.lines) {
                ForEach(Array(model.lines.enumerated()), id: \.offset) { Text($0.element) }
            }
        }
    }

    private func shown(_ model: Model) async throws -> (window: UIWindow, scroll: UIScrollView) {
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene))
        window.rootViewController = UIHostingController(rootView: Host(model: model))
        window.makeKeyAndVisible()
        try await settle()
        func scroll(in view: UIView) -> UIScrollView? { view as? UIScrollView ?? view.subviews.lazy.compactMap(scroll).first }
        return (window, try XCTUnwrap(scroll(in: window)))
    }

    private func settle() async throws { try await Task.sleep(for: .milliseconds(150)) }

    private func fromEnd(_ scroll: UIScrollView) -> CGFloat {
        scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.maxY
    }

    private func stream(_ pieces: Int, into model: Model) async throws {
        for piece in 0..<pieces {
            model.lines[model.lines.count - 1] += " Piece \(piece) of the answer, long enough to wrap on to another line."
            try await settle()
        }
    }

    func testAStreamedAnswerIsFollowedUntilTheReaderMovesUp_US52_AC29() async throws {
        let model = Model()
        let (window, scroll) = try await shown(model)
        defer { window.isHidden = true }
        model.lines.append("Question")
        try await settle()
        try await stream(12, into: model)
        XCTAssertEqual(model.follow, .following)
        XCTAssertLessThan(abs(fromEnd(scroll)), 2, "the end stays in view")

        // A slow drag: 30 points between two pieces, less than the 100-point band.
        for piece in 0..<5 {
            for _ in 0..<3 {
                scroll.contentOffset.y -= 10
                try await Task.sleep(for: .milliseconds(20))
            }
            model.lines[model.lines.count - 1] += " Dragged piece \(piece)."
            try await Task.sleep(for: .milliseconds(20))
        }
        try await settle()
        XCTAssertEqual(model.follow, .reading)
        XCTAssertGreaterThan(fromEnd(scroll), 100, "the drag is not pulled back")

        scroll.contentOffset.y -= 400
        try await settle()
        let place = scroll.contentOffset.y
        try await stream(6, into: model)
        XCTAssertEqual(scroll.contentOffset.y, place, accuracy: 1, "the reader keeps their place")

        scroll.contentOffset.y += fromEnd(scroll) - 50
        try await settle()
        XCTAssertEqual(model.follow, .following, "near the end again")
        try await stream(3, into: model)
        XCTAssertLessThan(abs(fromEnd(scroll)), 2)
    }

    func testANewQuestionReturnsAReaderToTheEnd_US52_AC29() async throws {
        let model = Model()
        let (window, scroll) = try await shown(model)
        defer { window.isHidden = true }
        model.lines.append("Question")
        try await settle()
        scroll.contentOffset.y -= 600
        try await settle()
        XCTAssertEqual(model.follow, .reading)
        model.follow = ChatFollow.transition(model.follow, .toLatest)
        model.lines.append("Another question")
        try await settle()
        try await settle()
        XCTAssertEqual(model.follow, .following)
        XCTAssertLessThan(abs(fromEnd(scroll)), 2)
    }

    func testAQuestionAfterALongAnswerReadPartWayUpIsFollowed_US52_AC29() async throws {
        let model = Model()
        model.lines.append(String(repeating: "A long answer to read. ", count: 400))
        let (window, scroll) = try await shown(model)
        defer { window.isHidden = true }
        model.lines.append("Question")
        try await settle()
        scroll.contentOffset.y -= 900
        try await settle()
        XCTAssertEqual(model.follow, .reading)
        model.follow = ChatFollow.transition(model.follow, .toLatest)
        model.lines += ["Another question", ""]
        try await settle()
        try await stream(5, into: model)
        XCTAssertEqual(model.follow, .following)
        XCTAssertLessThan(abs(fromEnd(scroll)), 2)
    }

    func testAShorterAnswerKeepsFollowing_US52_AC29() async throws {
        let model = Model()
        let (window, scroll) = try await shown(model)
        defer { window.isHidden = true }
        model.lines.append("Question")
        try await settle()
        try await stream(10, into: model)
        model.lines[model.lines.count - 1] = "" // a status line clears the preamble
        try await settle()
        try await stream(10, into: model)
        XCTAssertEqual(model.follow, .following)
        XCTAssertLessThan(abs(fromEnd(scroll)), 2)
    }

    func testTheJumpButtonIsAFullTapTarget_US52_AC29() {
        let size = UIHostingController(rootView: JumpToLatest {}).sizeThatFits(in: CGSize(width: 400, height: 400))
        XCTAssertGreaterThanOrEqual(size.width, 44)
        XCTAssertGreaterThanOrEqual(size.height, 44)
    }
}
