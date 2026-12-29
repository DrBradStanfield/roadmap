import XCTest
@testable import HealthRoadmap

final class LibraryFigureAnswerTests: XCTestCase {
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

    func testTheNamesAreTheEnginesAndAnOlderEngineNamesNothing_US77_AC43() throws {
        let bundled = try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.waistHeight) }, "the bundled engine serves the scene")
        XCTAssertEqual(bundled.label, "Illustration")
        let json = try XCTUnwrap(HealthEngine().blocking { try $0.doorLibraryFigureJson(id: "waistHeight") })
        XCTAssertEqual(try HealthEngine.readLibraryFigureJson(json)?.replayLabel, "Replay", "released builds still read this field")
        let older = try XCTUnwrap(art(), "an answer without the names still draws")
        XCTAssertNil(older.label, "an engine before AC43: no words of the app's own")
        let named = try XCTUnwrap(art(["figureLabel": "Drawing", "replayLabel": "Play again"]))
        XCTAssertEqual(named.label, "Drawing", "the stage keeps the figure label")
    }

    func testOnlyTheEnginesWordMarksSteps_US77_AC43() throws {
        let figure = try XCTUnwrap(art())
        XCTAssertTrue(ReadingPieceView.marksSteps(figure: figure, tied: true))
        XCTAssertFalse(ReadingPieceView.marksSteps(figure: figure, tied: false))
        XCTAssertFalse(ReadingPieceView.marksSteps(figure: figure, tied: nil), "an engine before AC43: no step marked")
        XCTAssertFalse(ReadingPieceView.marksSteps(figure: nil, tied: true), "no drawing, nothing to mark")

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
