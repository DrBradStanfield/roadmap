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
            // The template's grouping gives back every block of every section exactly: no word moved or lost.
            for section in drawn {
                XCTAssertEqual(ReadingPiece.pieces(section.blocks).flatMap(\.blocks), section.blocks, "\(id) · \(section.heading)")
            }
            XCTAssertEqual(texts(drawn).sorted(), texts(page.sections).sorted(), "\(id): no string dropped, added or changed")
            if presentation == .plain { XCTAssertEqual(drawn, page.sections, "\(id): a page with no presentation keeps its order") }
            // Every heading the presentation names is still on the live page, so no drawing or ground silently goes.
            let headings = Set(page.sections.map(\.heading))
            for named in Set(presentation.figures.keys).union(presentation.urgent).union([presentation.leadSection].compactMap { $0 }) {
                XCTAssertTrue(headings.contains(named), "\(id): no section \"\(named)\"")
            }
        }
    }

    func testTheTemplateGroupsWordsWithoutChangingThem_US77_AC31() {
        // A long paragraph breaks only between whole sentences, never after a short word or an abbreviation.
        let long = "Guidelines set goals by heart risk. The U.S. guideline sets one goal for most people, class I. "
            + "35 to 39.9 is class II. Evidence suggests the best single marker is the one to go by, so the best one on "
            + "record is the one to use. A doctor can check for it, and can say what it means for you in particular. "
            + "Weight usually returns when they stop (in one trial, two-thirds within a year)."
        let runs = ReadingPiece.runs(of: long)
        XCTAssertGreaterThan(runs.count, 1)
        XCTAssertEqual(runs.joined(separator: " "), long)
        XCTAssertTrue(runs.allSatisfy { $0.hasSuffix(".") }, "each run ends a sentence")
        XCTAssertFalse(ReadingPiece.sentences(of: long).contains { $0.hasSuffix("U.S.") || $0.hasSuffix("class I.") })
        XCTAssertEqual(ReadingPiece.runs(of: "Short. Two sentences."), ["Short. Two sentences."], "a short paragraph stays whole")

        // A list whose every item opens with a short label reads as rows; one without, or a mixed one, stays a list.
        let lead = LibraryBlock.paragraph("The ranges:")
        let ranges = LibraryBlock.bullets(["Elevated: 120 to 129 / below 80.", "Stage 1: 130 to 139 / 80 to 89."])
        guard case .rows(let introduced, let rows) = ReadingPiece.pieces([lead, ranges]).first else { return XCTFail("rows") }
        XCTAssertEqual(introduced, "The ranges:")
        XCTAssertEqual(rows.map(\.label), ["Elevated:", "Stage 1:"])
        XCTAssertEqual(rows.map(\.text), ["Elevated: 120 to 129 / below 80.", "Stage 1: 130 to 139 / 80 to 89."])
        let mixed = LibraryBlock.bullets(["Legumes: beans and lentils.", "Tofu, tempeh and edamame."])
        XCTAssertEqual(ReadingPiece.pieces([mixed]), [.list(lead: nil, block: mixed)])
        XCTAssertNil(LabelledRow("A sentence. Then a colon: here."), "a label holds no sentence")
        XCTAssertEqual(ReadingPiece.pieces([.paragraph("Ends with a colon:"), .note("N")]).count, 2, "a lead needs a list after it")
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
        // The three steps go with the drawing, one play segment each.
        guard case .steps(let steps) = reading.first?.section.blocks.first else { return XCTFail("the measuring steps") }
        XCTAssertEqual(LibraryFigure.waistMeasuring.stills(forSteps: steps.count)?.count, steps.count)
        XCTAssertEqual(LibraryFigure.waistMeasuring.segmentEnds.count, steps.count)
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
        XCTAssertEqual(LibraryPresentation.page("kidney-function"), .plain)
        // A steps list of another length is not tied to the drawing, so no step marks the wrong moment.
        XCTAssertNil(LibraryFigure.waistMeasuring.stills(forSteps: 2))
        XCTAssertNil(LibraryFigure.waistMeasuring.stills(forSteps: 4))
        XCTAssertNil(LibraryFigure.waistToHeight.stills(forSteps: 3))
    }

    func testThePlaybackTable_US77_AC31() {
        typealias P = FigurePlayback
        let rows: [(P, P.Event, P, String)] = [
            (.ready, .appeared(reduceMotion: false), .playing(run: 1, segment: 0), "plays once when it first appears"),
            (.ready, .appeared(reduceMotion: true), .settled(run: 1), "Reduce Motion: the finished frame at once"),
            (.playing(run: 1, segment: 1), .appeared(reduceMotion: false), .playing(run: 1, segment: 1), "appearing again does not restart it"),
            (.settled(run: 1), .appeared(reduceMotion: false), .settled(run: 1), "nor play it again"),
            (.playing(run: 1, segment: 0), .finished(run: 1, segment: 0), .playing(run: 1, segment: 1), "a segment's end starts the next"),
            (.playing(run: 1, segment: 1), .finished(run: 1, segment: 1), .playing(run: 1, segment: 2), "step by step"),
            (.playing(run: 1, segment: 2), .finished(run: 1, segment: 2), .settled(run: 1), "the last segment settles it"),
            (.playing(run: 2, segment: 0), .finished(run: 1, segment: 2), .playing(run: 2, segment: 0), "an earlier play's end is stale"),
            (.playing(run: 1, segment: 1), .finished(run: 1, segment: 0), .playing(run: 1, segment: 1), "so is an earlier segment's"),
            (.ready, .finished(run: 1, segment: 0), .ready, "nothing played, nothing to finish"),
            (.settled(run: 1), .finished(run: 1, segment: 2), .settled(run: 1), "already settled"),
            (.settled(run: 1), .replay(reduceMotion: false), .playing(run: 2, segment: 0), "replay plays it again"),
            (.showing(step: 1, run: 1), .replay(reduceMotion: false), .playing(run: 2, segment: 0), "replay from a step's moment"),
            (.settled(run: 3), .replay(reduceMotion: true), .settled(run: 3), "no replay under Reduce Motion"),
            (.playing(run: 1, segment: 0), .replay(reduceMotion: false), .playing(run: 1, segment: 0), "no replay mid-play"),
            (.ready, .replay(reduceMotion: false), .ready, "no replay before the first play"),
            (.settled(run: 1), .tapped(step: 0), .showing(step: 0, run: 1), "once settled, a step's tap shows its moment"),
            (.showing(step: 0, run: 1), .tapped(step: 2), .showing(step: 2, run: 1), "another step switches the moment"),
            (.showing(step: 2, run: 1), .tapped(step: 2), .settled(run: 1), "the same step again returns to the finished frame"),
            (.playing(run: 1, segment: 1), .tapped(step: 0), .playing(run: 1, segment: 1), "a tap mid-play does not interrupt it"),
            (.ready, .tapped(step: 1), .showing(step: 1, run: 1), "a tap before the play shows that moment"),
            (.showing(step: 1, run: 1), .appeared(reduceMotion: false), .showing(step: 1, run: 1), "and it is not then played over"),
        ]
        for (state, event, expected, why) in rows {
            XCTAssertEqual(P.transition(state, event, segments: 3), expected, why)
        }
        // A one-segment drawing (diagram 2) settles at its only segment's end.
        XCTAssertEqual(P.transition(.playing(run: 1, segment: 0), .finished(run: 1, segment: 0), segments: 1), .settled(run: 1))

        // The step marked beside the drawing: the one being drawn, then the one tapped; none at rest.
        XCTAssertEqual(P.playing(run: 1, segment: 1).markedStep, 1)
        XCTAssertEqual(P.showing(step: 2, run: 1).markedStep, 2)
        XCTAssertNil(P.settled(run: 1).markedStep)
        XCTAssertNil(P.ready.markedStep)
        XCTAssertEqual(P.showing(step: 2, run: 1).shownStep, 2)
        XCTAssertNil(P.playing(run: 1, segment: 2).shownStep)

        // The drawing's progress: the opening frame before playing, each segment's end in turn, the finished frame
        // once settled, and a replay starting again from the opening frame.
        let ends = LibraryFigure.waistMeasuring.segmentEnds
        let progress = { (state: P) in P.progress(clock: state.clock(ends), run: state.run) }
        XCTAssertEqual(progress(.ready), 0)
        XCTAssertEqual(progress(.playing(run: 1, segment: 0)), ends[0])
        XCTAssertEqual(progress(.playing(run: 1, segment: 1)), ends[1])
        XCTAssertEqual(progress(.settled(run: 1)), 1)
        XCTAssertEqual(progress(.playing(run: 2, segment: 0)), ends[0], accuracy: 1e-9)
        XCTAssertEqual(P.progress(clock: P.settled(run: 1).clock(ends), run: P.playing(run: 2, segment: 0).run), 0, "a replay starts from the opening frame")
    }

    /// The approved step: "Wrap the tape midway between them, just above the belly button." The tape ring is level at
    /// the midpoint of the ribs and the hip crests, and its lowest edge stays above the belly button in every frame.
    func testTheTapeIsLevelAtTheMidpointJustAboveTheBellyButton_US77_AC31() {
        let g = WaistGeometry.self
        XCTAssertEqual(g.midpoint, (g.ribBottom + g.hipTop) / 2, accuracy: 1e-9)
        XCTAssertLessThan(g.ribBottom, g.midpoint)
        XCTAssertLessThan(g.midpoint, g.navel.y, "the tape is above the belly button")
        for step in 0...100 {
            let frame = WaistMeasureFrame.at(Double(step) / 100)
            XCTAssertLessThan(frame.tapeLowestEdge, g.navel.y - g.navelHalfHeight, "never across it, at \(step)%")
            XCTAssertGreaterThan(frame.tapeCentre, g.ribBottom)
            // Level: both sides of the ring at the same height, the front lower than the back by the same bow.
            XCTAssertEqual(frame.tapePoint(0).y, frame.tapePoint(.pi).y, accuracy: 1e-9)
            XCTAssertEqual(frame.tapePoint(.pi / 3).y, frame.tapePoint(2 * .pi / 3).y, accuracy: 1e-9)
        }
        let finished = WaistMeasureFrame.at(1)
        XCTAssertEqual(finished, WaistMeasureFrame(ribs: 1, hips: 1, markers: 1, guide: 1, tape: 1, markersOut: 1, breath: 0, read: 1),
                       "settled: breath out, markers gone")
        XCTAssertEqual(finished.tapeCentre, g.midpoint, "the tape settles back at the midpoint")
        XCTAssertEqual(finished.tapeSweep, 2 * .pi, accuracy: 1e-9, "all the way round")
        XCTAssertEqual(WaistMeasureFrame.at(0), WaistMeasureFrame(ribs: 0, hips: 0, markers: 0, guide: 0, tape: 0, markersOut: 0, breath: 0, read: 0))
        // Each step's moment: the landmarks found and marked; the tape round at the halfway guide; settled.
        let ends = LibraryFigure.waistMeasuring.segmentEnds
        let found = WaistMeasureFrame.at(ends[0])
        XCTAssertEqual([found.ribs, found.hips, found.markers, found.tape], [1, 1, 1, 0])
        let wrapped = WaistMeasureFrame.at(ends[1])
        XCTAssertEqual([wrapped.tape, wrapped.guide, wrapped.markersOut, wrapped.read], [1, 1, 0, 0])
        // While it travels, the tape is in front of the body only where the ring faces the viewer.
        let half = WaistMeasureDrawing.tapeRuns(WaistMeasureFrame.at(0.56))
        XCTAssertFalse(half.front.isEmpty)
        XCTAssertTrue(half.front.joined().allSatisfy { sin($0) >= -1e-9 })
        XCTAssertTrue(half.back.joined().allSatisfy { sin($0) <= 1e-9 })
    }

    /// The upright tape ends exactly at the halfway tick once settled, and holds there before the play ends.
    func testTheWaistTapeIsHalfTheFiguresHeight_US77_AC31() {
        let g = WaistHeightGeometry.self
        XCTAssertEqual(g.tapeLength, (g.ground - g.top) / 2, accuracy: 1e-9)
        XCTAssertEqual(WaistHeightFrame.at(1).tapeTop, g.half, accuracy: 1e-9, "settled, it ends at the halfway tick")
        XCTAssertEqual(WaistHeightFrame.at(0.9).tapeTop, g.half, accuracy: 1e-9, "up before the play ends, and holding")
        XCTAssertEqual(WaistHeightFrame.at(0).tapeTop, g.ground, "on the ground before the play")
    }
}
