import SwiftUI
import XCTest
@testable import HealthRoadmap

final class CardFigureTests: XCTestCase {
    func testReturnToVisibleDrawing_US77_AC53() {
        let appear = FigurePlayback.Event.appeared(reduceMotion: false)
        let playing = FigurePlayback.transition(.ready, appear, segments: 2)
        let away = FigurePlayback.transition(playing, .left, segments: 2)
        XCTAssertEqual(away, .away(run: 1))
        XCTAssertEqual(FigurePlayback.transition(away, appear, segments: 2), .playing(run: 2, segment: 0))
    }

    private func suggestion(_ figure: String) throws -> Suggestion {
        try JSONDecoder().decode(Suggestion.self, from: Data(#"{"id":"lipid-diet","category":"nutrition","priority":"info","title":"T","description":"All the advice."\#(figure)}"#.utf8))
    }

    private let sent = #","figure":{"figure":"solubleFibre","legendLabel":"Key","legend":[{"label":"Gel","shape":"block","fill":{"colour":"tapeLight","opacity":0.3},"edge":{"colour":"edge"}}],"steps":["One.","Two.","Three.","Four."]}"#

    func testACardReadsItsFigureAndAnUnreadableOneNeverFailsTheCard_US77_AC53() throws {
        let card = try XCTUnwrap(suggestion(sent).figure?.value)
        XCTAssertEqual(card.figure, .solubleFibre)
        XCTAssertEqual(card.steps, ["One.", "Two.", "Three.", "Four."])
        XCTAssertEqual(card.legend.first?.shape, .block)
        XCTAssertNil(try suggestion("").figure, "an engine before it")
        let later = try suggestion(#","figure":{"figure":7}"#)
        XCTAssertNil(later.figure?.value)
        XCTAssertEqual(later.description, "All the advice.")
        XCTAssertEqual(try suggestion(sent.replacingOccurrences(of: "\"block\"", with: "\"star\"")).figure?.value?.legend.first?.shape, .unknown("star"))
    }

    func testTheBundledSceneTiesFourStepsAndRestsOnTheLast_US77_AC53() throws {
        let art = try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.solubleFibre) })
        let ends = art.scene.segmentEnds
        XCTAssertEqual(ends.count, 4)
        var state = FigurePlayback.transition(.ready, .appeared(reduceMotion: false), segments: ends.count)
        for segment in ends.indices {
            XCTAssertEqual(state.markedStep, segment)
            state = FigurePlayback.transition(state, .finished(run: 1, segment: segment), segments: ends.count)
        }
        XCTAssertEqual(state, .resting(run: 1))
        XCTAssertEqual(FigurePlayback.transition(.ready, .appeared(reduceMotion: true), segments: ends.count), .paused(run: 1))
    }

    @MainActor func testTheOpenCardDrawsAfterItsAdviceAndKeepsItsStepsWithNoDrawing_US77_AC53() throws {
        let art = try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.solubleFibre) })
        func height(_ figure: String, _ art: SceneArt?) throws -> CGFloat {
            UIHostingController(rootView: SuggestionDetails(suggestion: try suggestion(figure), art: art).frame(width: 311))
                .sizeThatFits(in: CGSize(width: 311, height: 5000)).height
        }
        let words = try height("", nil), steps = try height(sent, nil), drawn = try height(sent, art)
        XCTAssertGreaterThan(steps, words + 4 * 28, "no drawing: the four steps still show")
        XCTAssertGreaterThan(drawn, steps + 311 / art.scene.aspect, "the drawing and its legend are added")
        XCTAssertEqual(try height("", art), words, "a card with no figure draws none")
    }

    @MainActor @Observable final class OpeningCard {
        var open = false
        @ObservationIgnored var send: ((FigurePlayback.Event) -> Void)?
        var moves: [(at: Date, to: FigurePlayback)] = []
    }

    /// Holds its playback as the real card does: in the view the open inserts.
    private struct Opened: View {
        let card: OpeningCard
        let art: SceneArt
        @State private var playback = FigurePlayback.ready

        var body: some View {
            FigureStage(figure: art, playback: playback, send: send).onAppear { card.send = send }
        }

        private func send(_ event: FigurePlayback.Event) {
            art.send(event, to: Binding(get: { playback }, set: { playback = $0; card.moves.append((.now, $0)) }))
        }
    }

    private struct Row: View {
        let card: OpeningCard
        let art: SceneArt

        var body: some View {
            List {
                VStack {
                    Text("Card")
                    if card.open { VStack { Opened(card: card, art: art) }.transition(.opacity) }
                }
                .clipped()
            }
        }
    }

    @MainActor func testAPlayThatStartsAsItsCardOpensKeepsEachStepsTime_US77_AC53() async throws {
        try XCTSkipIf(UIAccessibility.isReduceMotionEnabled, "Reduce Motion plays nothing")
        let art = try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.solubleFibre) })
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene), card = OpeningCard()
        window.rootViewController = UIHostingController(rootView: Row(card: card, art: art))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .seconds(1))
        withAnimation(.spring(duration: 0.35, bounce: 0.2)) { card.open = true }
        let deadline = Date.now + 15
        while card.moves.count < 2, .now < deadline { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(card.moves.prefix(2).map(\.to), [.playing(run: 1, segment: 0), .playing(run: 1, segment: 1)])
        guard card.moves.count >= 2 else { return }
        XCTAssertGreaterThan(card.moves[1].at.timeIntervalSince(card.moves[0].at), art.scene.duration * art.scene.segmentEnds[0] * 0.8)
    }

    func testASceneIsReadFromTheEngineOnce_US77_AC53() throws {
        let script = try String(contentsOf: XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js")), encoding: .utf8)
        let once = """
        ;(() => { const read = HealthEngine.libraryFigureJson, seen = {};
        HealthEngine = { ...HealthEngine, libraryFigureJson(id) { if (seen[id]) throw new Error("read twice"); seen[id] = true; return read(id); } }; })();
        """
        let engine = try HealthEngine(source: script + once, sourceURL: nil)
        let first = try XCTUnwrap(engine.blocking { $0.libraryFigure(.solubleFibre) })
        XCTAssertEqual(engine.blocking { $0.libraryFigure(.solubleFibre) }, first)
        XCTAssertNotNil(engine.blocking { $0.libraryFigure(.waistHeight) })
    }

    @MainActor func testAStepTappedMidPlayStopsItAndPressStartsAfresh_US77_AC53() async throws {
        try XCTSkipIf(UIAccessibility.isReduceMotionEnabled, "Reduce Motion plays nothing")
        let art = try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.solubleFibre) })
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene), card = OpeningCard()
        card.open = true
        window.rootViewController = UIHostingController(rootView: Row(card: card, art: art))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        let deadline = Date.now + 10
        while card.moves.isEmpty, .now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        let send = try XCTUnwrap(card.send)
        try await Task.sleep(for: .milliseconds(300))
        send(.tapped(step: 2, reduceMotion: false))
        try await Task.sleep(for: .seconds(2.5))
        XCTAssertEqual(card.moves.map(\.to), [.playing(run: 1, segment: 0), .showing(step: 2, run: 1)], "the play has ended")
        send(.pressed)
        while card.moves.count < 4, .now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(card.moves.last?.to, .playing(run: 2, segment: 1))
        guard card.moves.count == 4 else { return }
        XCTAssertGreaterThan(card.moves[3].at.timeIntervalSince(card.moves[2].at), art.scene.duration * art.scene.segmentEnds[0] * 0.8)
    }
}
