import XCTest
@testable import HealthRoadmap

/// US-77 AC43: what a drawing's answer carries beyond the scene, as the app uses it: the accessible names and which
/// steps go with the play. An engine before AC43 leaves each out, and the app then does what it always did.
final class LibraryFigureAnswerTests: XCTestCase {
    /// An answer as the door gives it, with one plain box and `extra` fields.
    private func art(_ extra: [String: Any] = [:], segmentEnds: [Double] = [1]) throws -> SceneArt? {
        let ink = ["light": "#000000", "dark": "#000000", "strongLight": "#000000", "strongDark": "#000000"]
        let scene: [String: Any] = ["version": 1, "aspect": 1.6, "duration": 1, "segmentEnds": segmentEnds, "layers": [
            ["name": "box", "shapes": [["kind": "rect", "from": [0.2, 0.2], "to": [0.8, 0.8], "radius": 0.01]], "fill": "tape"],
        ]]
        var answer: [String: Any] = ["scene": scene, "palette": ["tape": ink, "groundTop": ink, "groundBottom": ink],
                                     "contrastWeight": 1.4, "minimumStroke": 1]
        answer.merge(extra) { $1 }
        let text = String(decoding: try JSONSerialization.data(withJSONObject: answer), as: UTF8.self)
        return SceneArt(try HealthEngine.readLibraryFigureJson(text))
    }

    private func list(_ count: Int, layout: LibraryListLayout) -> ReadingList {
        ReadingList((0..<count).map { LibraryReadingItem(label: nil, text: "\($0)", whole: "\($0)") }, ordered: layout == .steps, layout: layout, labelColumn: nil)
    }

    /// VoiceOver names the drawing and Replay with the engine's words; an older engine's answer gets the words the
    /// app always said.
    func testTheNamesAreTheEnginesAndAnOlderEngineKeepsTheOldWords_US77_AC43() throws {
        let bundled = try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.waistHeight) }, "the bundled engine serves the scene")
        XCTAssertEqual([bundled.label, bundled.replayLabel], ["Illustration", "Replay"])
        let older = try XCTUnwrap(art())
        XCTAssertEqual([older.label, older.replayLabel], ["Illustration", "Replay"], "an engine before AC43")
        let named = try XCTUnwrap(art(["figureLabel": "Drawing", "replayLabel": "Play again"]))
        XCTAssertEqual([named.label, named.replayLabel], ["Drawing", "Play again"], "the engine's words, not the app's")
    }

    /// The engine's word on each list decides whether its steps are marked; without one (an older engine) the app's
    /// rule gives what it always gave: a step list of the play's length, in a play of more than one segment.
    func testTheEngineSaysWhichStepsGoWithThePlay_US77_AC43() throws {
        let three = try XCTUnwrap(art(segmentEnds: [0.3, 0.72, 1]))
        XCTAssertTrue(three.ties(list(3, layout: .steps), sent: nil), "an older engine: the steps of the play's length")
        XCTAssertFalse(three.ties(list(2, layout: .steps), sent: nil), "another length marks no step")
        XCTAssertFalse(three.ties(list(3, layout: .bullets), sent: nil), "bullets are never marked")
        XCTAssertFalse(try XCTUnwrap(art()).ties(list(1, layout: .steps), sent: nil), "a one-segment play marks no step")
        XCTAssertFalse(three.ties(list(3, layout: .steps), sent: false), "the engine's word, not the app's")
        XCTAssertTrue(three.ties(list(2, layout: .steps), sent: true))

        // Every list in a drawing's section, on every page: the bundled engine sends its word, and it is what the older
        // rule gives, so an older engine marks the same steps.
        let engine = try HealthEngine()
        let ids = try engine.blocking { try $0.libraryIndex() }.groups.flatMap(\.pages).map(\.id)
        var lists = 0, tied = 0
        for id in ids {
            let reading = try XCTUnwrap(engine.blocking { $0.libraryReading(id: id) }, id)
            for section in reading.sections {
                guard let key = section.figure, let figure = engine.blocking({ $0.libraryFigure(key) }) else { continue }
                for case .list(_, let ordered, let items, let layout, let column, let sent) in section.pieces {
                    let drawn = ReadingList(items, ordered: ordered, layout: layout, labelColumn: column)
                    let word = try XCTUnwrap(sent, "\(id) · \(section.heading): the engine says")
                    XCTAssertEqual(word, figure.ties(drawn, sent: nil), "\(id) · \(section.heading)")
                    lists += 1
                    tied += word ? 1 : 0
                }
            }
        }
        XCTAssertGreaterThan(lists, 0)
        XCTAssertEqual(tied, 1, "the waist measuring steps")
    }
}
