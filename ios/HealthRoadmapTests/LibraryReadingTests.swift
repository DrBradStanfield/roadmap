import XCTest
@testable import HealthRoadmap

/// US-77 AC31: the library's reading template. Every page's words reach the template whole and in order (only the
/// presentation's lead section moves); a heading that no longer matches falls back to the plain template; the
/// drawings' geometry keeps the tape level and just above the belly button; a drawing's playback is one state.
final class LibraryReadingTests: XCTestCase {
    /// Every string a section carries, in order: its heading, then each block's text.
    private func texts(_ sections: [LibrarySection]) -> [String] {
        sections.flatMap { section in
            [section.heading] + section.blocks.flatMap { block -> [String] in
                switch block {
                case .paragraph(let text), .note(let text): [text]
                case .bullets(let items), .steps(let items): items
                case .view(let label, let paragraphs): [label] + paragraphs
                }
            }
        }
    }

    func testEveryPagesWordsReachTheTemplateWholeAndInOrder_US77_AC31() throws {
        let engine = try HealthEngine()
        let index = try engine.blocking { try $0.libraryIndex() }
        let ids = index.groups.flatMap(\.pages).map(\.id)
        XCTAssertEqual(ids.count, 15)
        for id in ids {
            let page = try XCTUnwrap(try engine.blocking { try $0.libraryPage(id: id) }, id)
            let presentation = LibraryPresentation.page(id)
            let drawn = presentation.arrange(page.sections).map(\.section)
            // The engine's sections, the lead one (if any) moved to the front, the rest in their own order.
            var expected = page.sections
            if let lead = presentation.leadSection, let at = expected.firstIndex(where: { $0.heading == lead }) {
                expected.insert(expected.remove(at: at), at: 0)
            }
            XCTAssertEqual(drawn, expected, "\(id): every section whole, in order")
            XCTAssertEqual(texts(drawn).sorted(), texts(page.sections).sorted(), "\(id): no string dropped, added or changed")
            if presentation == .plain { XCTAssertEqual(drawn, page.sections, "\(id): a page with no presentation keeps its order") }
        }
    }

    /// The presentation still matches the live page: if a heading changes, this fails before the drawing silently goes.
    func testWeightAndWaistGetsItsDrawingsAndMeasuringComesFirst_US77_AC31() throws {
        let engine = try HealthEngine()
        let page = try XCTUnwrap(try engine.blocking { try $0.libraryPage(id: "weight-waist") })
        let reading = LibraryPresentation.page(page.id).arrange(page.sections)
        XCTAssertEqual(reading.first?.section.heading, "Measuring your waist")
        XCTAssertEqual(reading.first?.figure, .waistMeasuring)
        XCTAssertEqual(reading.first { $0.section.heading == "What it is" }?.figure, .waistToHeight)
        XCTAssertEqual(reading.compactMap(\.figure).count, 2)
        // Each of the three steps has its still.
        guard case .steps(let steps) = reading.first?.section.blocks.first else { return XCTFail("the measuring steps") }
        XCTAssertEqual(LibraryFigure.waistMeasuring.stills(forSteps: steps.count)?.count, steps.count)
    }

    func testAHeadingThatNoLongerMatchesFallsBackToThePlainTemplate_US77_AC31() {
        let presentation = LibraryPresentation.page("weight-waist")
        let renamed = [LibrarySection(heading: "What waist is", blocks: [.paragraph("A")]),
                       LibrarySection(heading: "Measuring the waist", blocks: [.steps(["1", "2", "3"])])]
        let plain = presentation.arrange(renamed)
        XCTAssertEqual(plain.map(\.section), renamed, "no lead section to move: the page's own order")
        XCTAssertEqual(plain.compactMap(\.figure), [], "no heading matches: no drawing")

        let partly = [LibrarySection(heading: "What it is", blocks: [.paragraph("A")]),
                      LibrarySection(heading: "Measuring the waist", blocks: [.steps(["1", "2"])])]
        let arranged = presentation.arrange(partly)
        XCTAssertEqual(arranged.map(\.section), partly)
        XCTAssertEqual(arranged.map(\.figure), [.waistToHeight, nil])

        XCTAssertEqual(LibraryPresentation.page("no-such-page"), .plain)
        XCTAssertEqual(LibraryPresentation.page("blood-pressure"), .plain)
        // A steps list of another length gets no stills, so no step is paired with the wrong picture.
        XCTAssertNil(LibraryFigure.waistMeasuring.stills(forSteps: 2))
        XCTAssertNil(LibraryFigure.waistMeasuring.stills(forSteps: 4))
        XCTAssertNil(LibraryFigure.waistToHeight.stills(forSteps: 3))
    }

    func testThePlaybackTable_US77_AC31() {
        typealias P = FigurePlayback
        let rows: [(P, P.Event, P, String)] = [
            (.ready, .appeared(reduceMotion: false), .playing(run: 1), "plays once when it first appears"),
            (.ready, .appeared(reduceMotion: true), .settled(run: 1), "Reduce Motion: the finished frame at once"),
            (.playing(run: 1), .appeared(reduceMotion: false), .playing(run: 1), "appearing again does not restart it"),
            (.settled(run: 1), .appeared(reduceMotion: false), .settled(run: 1), "nor play it again"),
            (.playing(run: 1), .finished(run: 1), .settled(run: 1), "a play settles when it finishes"),
            (.playing(run: 2), .finished(run: 1), .playing(run: 2), "an earlier play's finish is stale"),
            (.ready, .finished(run: 1), .ready, "nothing played, nothing to finish"),
            (.settled(run: 1), .finished(run: 1), .settled(run: 1), "already settled"),
            (.settled(run: 1), .replay(reduceMotion: false), .playing(run: 2), "replay plays it again"),
            (.settled(run: 3), .replay(reduceMotion: true), .settled(run: 3), "no replay under Reduce Motion"),
            (.playing(run: 1), .replay(reduceMotion: false), .playing(run: 1), "no replay mid-play"),
            (.ready, .replay(reduceMotion: false), .ready, "no replay before the first play"),
        ]
        for (state, event, expected, why) in rows {
            XCTAssertEqual(P.transition(state, event), expected, why)
        }
        // The drawing's progress: the opening frame before playing, the finished frame once settled, and a replay
        // starting again from the opening frame.
        XCTAssertEqual(P.progress(clock: P.ready.clock, run: P.ready.run), 0)
        XCTAssertEqual(P.progress(clock: P.settled(run: 1).clock, run: P.settled(run: 1).run), 1)
        XCTAssertEqual(P.progress(clock: P.settled(run: 1).clock, run: P.playing(run: 2).run), 0)
        XCTAssertEqual(P.progress(clock: 1.5, run: 2), 0.5)
    }

    /// The approved step: "Wrap the tape midway between them, just above the belly button." The tape stays level at
    /// the midpoint of the ribs and the hip bone, and its lower edge stays above the belly button in every frame.
    func testTheTapeIsLevelAtTheMidpointJustAboveTheBellyButton_US77_AC31() {
        let g = WaistGeometry.self
        XCTAssertEqual(g.midpoint, (g.ribBottom + g.hipTop) / 2, accuracy: 1e-9)
        XCTAssertLessThan(g.ribBottom, g.midpoint)
        XCTAssertLessThan(g.midpoint, g.navel.y, "the tape is above the belly button")
        for step in 0...100 {
            let frame = WaistMeasureFrame.at(Double(step) / 100)
            XCTAssertLessThan(frame.tapeCentre + g.tapeHalfHeight, g.navel.y - g.navelHalfHeight, "never across it, at \(step)%")
            XCTAssertGreaterThan(frame.tapeCentre, g.ribBottom)
        }
        let finished = WaistMeasureFrame.at(1)
        XCTAssertEqual(finished, WaistMeasureFrame(ribs: 1, hips: 1, midpoint: 1, tape: 1, breath: 0, read: 1), "settled, breath out")
        XCTAssertEqual(finished.tapeCentre, g.midpoint, "the tape settles back at the midpoint")
        XCTAssertEqual(WaistMeasureFrame.at(0), WaistMeasureFrame(ribs: 0, hips: 0, midpoint: 0, tape: 0, breath: 0, read: 0))
        // The steps' stills: the landmarks found before the tape; the tape on before the read.
        let found = WaistMeasureFrame.at(WaistMeasureFrame.landmarksShown)
        XCTAssertEqual(found.ribs, 1); XCTAssertEqual(found.hips, 1); XCTAssertEqual(found.tape, 0)
        let on = WaistMeasureFrame.at(WaistMeasureFrame.tapeOn)
        XCTAssertEqual(on.tape, 1); XCTAssertEqual(on.read, 0)
    }

    func testTheWaistTapeIsHalfTheFiguresHeight_US77_AC31() {
        let g = WaistHeightGeometry.self
        XCTAssertEqual(g.tapeLength, (g.ground - g.top) / 2, accuracy: 1e-9)
        XCTAssertEqual(WaistHeightFrame.at(1).tapeTop, g.half, accuracy: 1e-9, "unrolled, it reaches the split exactly")
        XCTAssertEqual(WaistHeightFrame.at(0).tapeTop, g.ground, "rolled up before the play")
    }
}
