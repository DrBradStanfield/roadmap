import SwiftUI
import XCTest
@testable import HealthRoadmap

@MainActor
final class ChatFollowTests: XCTestCase {
    func testTheFollowTable_US52_AC29() {
        let rows: [(ChatFollow.Event, fromFollowing: ChatFollow, fromReading: ChatFollow)] = [
            (.toLatest, .following, .following),
            (.moved(.up, fromEnd: 400), .reading, .reading),
            (.moved(.up, fromEnd: 30), .reading, .reading),
            (.moved(.up, fromEnd: 1), .following, .following),
            (.moved(.up, fromEnd: -40), .following, .following),
            (.moved(.down, fromEnd: 400), .following, .reading),
            (.moved(.down, fromEnd: 100), .following, .reading),
            (.moved(.down, fromEnd: 99), .following, .following),
            (.moved(.down, fromEnd: 0), .following, .following),
            (.moved(.none, fromEnd: 400), .following, .reading),
            (.moved(.none, fromEnd: 99), .following, .reading),
            (.moved(.none, fromEnd: 2), .following, .reading),
            (.moved(.none, fromEnd: 1), .following, .following),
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
        var pending = false
        var empty = false
    }

    private struct Host: View {
        @Bindable var model: Model
        var body: some View {
            ChatScroll(follow: $model.follow, latest: model.lines, empty: model.empty) {
                ForEach(Array(model.lines.enumerated()), id: \.offset) { Text($0.element) }
                if model.pending { Color.clear.frame(height: 40) }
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

    private func following() async throws -> (model: Model, window: UIWindow, scroll: UIScrollView) {
        let model = Model()
        let (window, scroll) = try await shown(model)
        model.lines.append("Question")
        try await settle()
        XCTAssertLessThan(abs(fromEnd(scroll)), 2)
        return (model, window, scroll)
    }

    func testAReaderALittleWayUpKeepsTheirPlaceAsTheAnswerGrows_US52_AC29() async throws {
        let (model, window, scroll) = try await following()
        defer { window.isHidden = true }
        scroll.contentOffset.y -= 50
        try await settle()
        XCTAssertEqual(model.follow, .reading)
        let place = scroll.contentOffset.y
        try await stream(5, into: model)
        XCTAssertEqual(model.follow, .reading)
        XCTAssertEqual(scroll.contentOffset.y, place, accuracy: 1)
    }

    func testThePendingLineGoingDoesNotResumeFollowing_US52_AC29() async throws {
        let (model, window, scroll) = try await following()
        defer { window.isHidden = true }
        model.pending = true
        model.lines.append("Answer")
        try await settle()
        scroll.contentOffset.y -= 110
        try await settle()
        let place = scroll.contentOffset.y
        model.pending = false
        try await settle()
        XCTAssertLessThan(fromEnd(scroll), 100, "the end came within the band")
        XCTAssertEqual(model.follow, .reading)
        model.lines.append("An edit banner")
        try await settle()
        XCTAssertEqual(scroll.contentOffset.y, place, accuracy: 1)
    }

    func testAVerySlowDragStillCountsAsMovingUp_US52_AC29() async throws {
        let (model, window, scroll) = try await following()
        defer { window.isHidden = true }
        for _ in 0..<12 {
            scroll.contentOffset.y -= 1 / 3
            try await Task.sleep(for: .milliseconds(30))
        }
        XCTAssertEqual(model.follow, .reading)
    }

    func testABounceAtTheEndAndTheKeyboardOpeningKeepFollowing_US52_AC29() async throws {
        let (model, window, scroll) = try await following()
        defer { window.isHidden = true }
        let end = scroll.contentOffset.y
        for past in [20, 60, 90, 60, 20, 0] {
            scroll.contentOffset.y = end + CGFloat(past)
            try await Task.sleep(for: .milliseconds(30))
            XCTAssertEqual(model.follow, .following, "\(past) past the end")
        }
        let height = scroll.bounds.height - scroll.adjustedContentInset.bottom
        window.rootViewController?.additionalSafeAreaInsets.bottom = 300
        try await settle()
        XCTAssertLessThan(scroll.bounds.height - scroll.adjustedContentInset.bottom, height - 200, "the list lost the keyboard's height")
        XCTAssertEqual(model.follow, .following)
        try await stream(3, into: model)
        XCTAssertEqual(model.follow, .following)
        XCTAssertLessThan(abs(fromEnd(scroll)), 2)
    }

    /// The foot of the list, where the arrow sits, away from the scroll indicator.
    private func foot(_ window: UIWindow) throws -> Data {
        let box = CGRect(x: window.bounds.midX - 30, y: window.bounds.maxY - window.safeAreaInsets.bottom - 60, width: 60, height: 60)
        return try XCTUnwrap(UIGraphicsImageRenderer(bounds: box).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }.pngData())
    }

    func testTheArrowShowsWhileReadingButNeverOnAnEmptyChat_US52_AC29() async throws {
        let (model, window, scroll) = try await following()
        defer { window.isHidden = true }
        scroll.contentOffset.y -= 300
        try await settle()
        XCTAssertEqual(model.follow, .reading)
        let reading = try foot(window)
        model.follow = .following
        try await settle()
        let bare = try foot(window)
        XCTAssertNotEqual(reading, bare, "the arrow is drawn while reading")
        (model.follow, model.empty) = (.reading, true)
        try await settle()
        XCTAssertEqual(try foot(window), bare, "no arrow on an empty chat")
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
