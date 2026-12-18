import XCTest
@testable import HealthRoadmap

/// US-77 AC33: the library's drawings beyond the waist page. Each plays through its segments to its finished frame;
/// the blood pressure cuff sits on the upper arm, clear of the elbow; every ApoB particle carries exactly one ApoB mark
/// and HDL none, and the count passes over each mark once.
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

    func testEachApoBParticleCarriesOneMarkAndEachIsCountedOnce_US77_AC33() {
        let g = ApoBGeometry.self
        let carriers = g.particles.filter(\.carriesApoB)
        XCTAssertEqual(carriers.count, 7)
        XCTAssertEqual(g.particles.count - carriers.count, 2, "two HDL particles, no mark")
        XCTAssertTrue(g.particles.allSatisfy { $0.lodges == nil || $0.carriesApoB }, "only ApoB particles enter the wall")
        let settled = ApoBFrame.at(1)
        for (i, particle) in g.particles.enumerated() {
            let at = settled.centre(i)
            if let lodges = particle.lodges {
                XCTAssertEqual(at, lodges)
                XCTAssertTrue(g.lowerWall.contains(at.y), "particle \(i) rests in the wall")
            } else {
                XCTAssertEqual(at, particle.centre)
                XCTAssertLessThan(g.upperWall.upperBound + particle.radius, at.y + 1e-9, "particle \(i) stays in the blood")
                XCTAssertLessThan(at.y + particle.radius, g.lowerWall.lowerBound + 1e-9)
            }
        }
        // The count passes over each mark once, one at a time, and is over in the finished frame.
        for n in carriers.indices { XCTAssertEqual(settled.counting(n), 0) }
        var peaks = Array(repeating: 0.0, count: carriers.count)
        for step in 0...1000 {
            let frame = ApoBFrame.at(Double(step) / 1000)
            let lit = carriers.indices.map(frame.counting)
            XCTAssertLessThanOrEqual(lit.filter { $0 > 0 }.count, 1, "one mark at a time")
            for n in carriers.indices { peaks[n] = max(peaks[n], lit[n]) }
        }
        XCTAssertTrue(peaks.allSatisfy { $0 > 0.9 }, "every mark is counted")
    }
}
