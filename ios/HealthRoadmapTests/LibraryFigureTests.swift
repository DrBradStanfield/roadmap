import XCTest
@testable import HealthRoadmap

/// US-77 AC33: the library's drawings beyond the waist page. Each plays through its segments to its finished frame;
/// the blood pressure cuff sits on the upper arm, clear of the elbow.
final class LibraryFigureTests: XCTestCase {
    func testEveryDrawingPlaysThroughItsSegmentsAndSettles_US77_AC33() {
        for figure in LibraryFigure.allCases {
            let ends = figure.segmentEnds
            XCTAssertEqual(ends.last, 1, "\(figure) ends at its finished frame")
            XCTAssertEqual(ends, ends.sorted(), "\(figure) segments run forward")
            var state = FigurePlayback.transition(.ready, .appeared(reduceMotion: false), segments: ends.count)
            for segment in ends.indices {
                XCTAssertEqual(state, .playing(run: 1, segment: segment), "\(figure)")
                XCTAssertEqual(FigurePlayback.progress(clock: state.clock(ends), run: state.run), ends[segment], accuracy: 1e-9)
                state = FigurePlayback.transition(state, .finished(run: 1, segment: segment), segments: ends.count)
            }
            XCTAssertEqual(state, .settled(run: 1), "\(figure) settles after its last segment")
            XCTAssertEqual(FigurePlayback.transition(.ready, .appeared(reduceMotion: true), segments: ends.count), .settled(run: 1),
                           "\(figure): Reduce Motion shows the finished frame at once")
            XCTAssertGreaterThan(figure.duration, 2)
            XCTAssertLessThanOrEqual(figure.duration, 5, "\(figure): plays once, briefly")
        }
    }

    func testTheCuffWrapsTheUpperArmClearOfTheElbow_US77_AC33() {
        let g = BloodPressureGeometry.self
        XCTAssertGreaterThan(g.cuffFrom, 0, "below the shoulder")
        XCTAssertLessThan(g.cuffTo, 0.8, "clear of the elbow")
        XCTAssertLessThan(g.shoulder.y, g.elbow.y, "the upper arm runs down from the shoulder")
        XCTAssertEqual(BloodPressureFrame.at(0), BloodPressureFrame(settle: 0, minutes: 0, cuff: 0, tube: 0, screen: 0))
        XCTAssertEqual(BloodPressureFrame.at(1), BloodPressureFrame(settle: 1, minutes: 1, cuff: 1, tube: 1, screen: 1))
        let seated = BloodPressureFrame.at(0.45)
        XCTAssertEqual(seated.settle, 1, "sitting quietly first")
        XCTAssertEqual(seated.cuff, 0, "before the cuff goes on")
    }
}
