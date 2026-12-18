import XCTest
@testable import HealthRoadmap

/// US-77 AC43: what a drawing's answer carries beyond the scene, as the app uses it: the accessible names and which
/// steps go with the play. An engine before AC43 leaves each out, and the app takes the neutral path (US-25 AC74): no
/// words of its own and no step marked.
final class LibraryFigureAnswerTests: XCTestCase {
    /// An answer as the door gives it, with one plain box and `extra` fields.
    private func art(_ extra: [String: Any] = [:]) throws -> SceneArt? {
        let ink = ["light": "#000000", "dark": "#000000", "strongLight": "#000000", "strongDark": "#000000"]
        let scene: [String: Any] = ["version": 1, "aspect": 1.6, "duration": 1, "segmentEnds": [0.3, 0.72, 1], "layers": [
            ["name": "box", "shapes": [["kind": "rect", "from": [0.2, 0.2], "to": [0.8, 0.8], "radius": 0.01]], "fill": "tape"],
        ]]
        var answer: [String: Any] = ["scene": scene, "palette": ["tape": ink, "groundTop": ink, "groundBottom": ink],
                                     "contrastWeight": 1.4, "minimumStroke": 1]
        answer.merge(extra) { $1 }
        let text = String(decoding: try JSONSerialization.data(withJSONObject: answer), as: UTF8.self)
        return SceneArt(try HealthEngine.readLibraryFigureJson(text))
    }

    /// VoiceOver names the drawing and Replay with the engine's words; an older engine's answer has none, and the app
    /// supplies none of its own: the drawing is hidden from VoiceOver instead (`spoken`).
    func testTheNamesAreTheEnginesAndAnOlderEngineNamesNothing_US77_AC43() throws {
        let bundled = try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.waistHeight) }, "the bundled engine serves the scene")
        XCTAssertEqual([bundled.label, bundled.replayLabel], ["Illustration", "Replay"])
        let older = try XCTUnwrap(art(), "an answer without the names still draws")
        XCTAssertNil(older.label, "an engine before AC43: no words of the app's own")
        XCTAssertNil(older.replayLabel)
        let named = try XCTUnwrap(art(["figureLabel": "Drawing", "replayLabel": "Play again"]))
        XCTAssertEqual([named.label, named.replayLabel], ["Drawing", "Play again"], "the engine's words, not the app's")
    }

    /// A list's steps are marked only when the engine says so; without its word (an older engine) no step is marked.
    func testOnlyTheEnginesWordMarksSteps_US77_AC43() throws {
        let figure = try XCTUnwrap(art())
        XCTAssertTrue(ReadingPieceView.marksSteps(figure: figure, tied: true))
        XCTAssertFalse(ReadingPieceView.marksSteps(figure: figure, tied: false))
        XCTAssertFalse(ReadingPieceView.marksSteps(figure: figure, tied: nil), "an engine before AC43: no step marked")
        XCTAssertFalse(ReadingPieceView.marksSteps(figure: nil, tied: true), "no drawing, nothing to mark")

        // The bundled engine says so on every list in a drawing's section, and ties only the waist measuring steps.
        let engine = try HealthEngine()
        let ids = try engine.blocking { try $0.libraryIndex() }.groups.flatMap(\.pages).map(\.id)
        var lists = 0, tied: [String] = []
        for id in ids {
            let reading = try XCTUnwrap(engine.blocking { $0.libraryReading(id: id) }, id)
            for section in reading.sections where section.figure != nil {
                for case .list(_, _, _, _, _, let sent) in section.pieces {
                    let word = try XCTUnwrap(sent, "\(id) · \(section.heading): the engine says")
                    lists += 1
                    if word { tied.append("\(id) · \(section.heading)") }
                }
            }
        }
        XCTAssertGreaterThan(lists, 1)
        XCTAssertEqual(tied, ["weight-waist · Measuring your waist"])
    }
}
