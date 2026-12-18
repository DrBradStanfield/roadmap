import XCTest
@testable import HealthRoadmap

/// US-77 AC31, AC33, AC37: the library's drawings. Their playback is one state (the table); each plays through its segments
/// to its finished frame; the waist tape stays level just above the belly button and the upright tape ends at the
/// halfway tick; the blood pressure cuff sits on the upper arm, clear of the elbow; every ApoB particle carries
/// exactly one ApoB mark and HDL none, and the count passes over each mark once.
final class LibraryFigureTests: XCTestCase {
    /// Waist to height as the bundled engine serves it (US-77 AC37).
    private func waistHeight() throws -> FigureArt {
        try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.waistHeight) }, "the bundled engine serves the scene")
    }

    func testEveryDrawingPlaysThroughItsSegmentsAndSettles_US77_AC33() throws {
        let figures: [StagedFigure] = [.scene(try waistHeight()), .waistMeasuring, .bloodPressureCuff, .apobParticles]
        for figure in figures {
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

    func testOnlyAStepListOfThePlaysLengthIsTiedToIt_US77_AC33() throws {
        XCTAssertTrue(StagedFigure.waistMeasuring.tiesSteps(3))
        XCTAssertFalse(StagedFigure.waistMeasuring.tiesSteps(2), "a list of another length marks no step")
        XCTAssertFalse(StagedFigure.waistMeasuring.tiesSteps(4))
        let scene = StagedFigure.scene(try waistHeight())
        XCTAssertFalse(scene.tiesSteps(1), "a one-segment play marks no step")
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
            (.settled(run: 1), .replay, .playing(run: 2, segment: 0), "replay plays it again"),
            (.showing(step: 1, run: 1), .replay, .playing(run: 2, segment: 0), "replay from a step's moment"),
            (.playing(run: 1, segment: 0), .replay, .playing(run: 1, segment: 0), "no replay mid-play"),
            (.ready, .replay, .ready, "no replay before the first play"),
            (.settled(run: 1), .tapped(step: 0), .showing(step: 0, run: 1), "once settled, a step's tap shows its moment"),
            (.showing(step: 0, run: 1), .tapped(step: 2), .showing(step: 2, run: 1), "another step switches the moment"),
            (.showing(step: 2, run: 1), .tapped(step: 2), .settled(run: 1), "the same step again returns to the finished frame"),
            (.playing(run: 1, segment: 1), .tapped(step: 0), .playing(run: 1, segment: 1), "a tap mid-play does not interrupt it"),
            (.ready, .tapped(step: 1), .ready, "nothing to show before the drawing has appeared"),
            (.showing(step: 1, run: 1), .appeared(reduceMotion: false), .showing(step: 1, run: 1), "a step's moment is not played over"),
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
        let ends = WaistMeasureFrame.segmentEnds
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
        let ends = WaistMeasureFrame.segmentEnds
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

    /// The upright tape, drawn from the shared scene, is half the figure's height: it rises from the ground, reaches the
    /// halfway tick at 0.9 and holds there, its top exactly on the tick's line.
    func testTheWaistTapeIsHalfTheFiguresHeight_US77_AC31() throws {
        let scene = try waistHeight().scene
        let layer = { (name: String) in try XCTUnwrap(scene.layers.first { $0.name == name }, name) }
        guard case .line(let groundFrom, _) = try layer("ground").shapes[0],
              case .ellipse(let head, _, let headRy) = try layer("outline").shapes[0],
              case .line(_, let tick) = try layer("half").shapes[0],
              case .path(let tape) = try layer("tape").shapes[0] else { return XCTFail("the scene's shapes") }
        let ground = groundFrom.at(0).y, top = head.at(0).y - headRy
        XCTAssertEqual(tape.start.at(0).y, ground, "on the ground before the play")
        for step in 90...100 {
            let t = Double(step) / 100
            XCTAssertEqual(tape.start.at(t).y, (top + ground) / 2, accuracy: 1e-9, "up by 0.9 and holding, at \(step)%")
            XCTAssertEqual(tape.start.at(t).y, tick.at(t).y, "its top on the halfway tick, at \(step)%")
            XCTAssertEqual(ground - tape.start.at(t).y, (ground - top) / 2, accuracy: 1e-9, "half the figure's height")
        }
        XCTAssertGreaterThan(tape.start.at(0.7).y, tape.start.at(0.9).y, "still rising before 0.9")
    }

    /// US-25 AC74: Swift keeps no copy of the drawing. Without the door's answer waist to height draws nothing, and the
    /// page keeps every word; a name this build does not know draws nothing too. The three Swift drawings stay.
    func testWithoutTheSceneWaistToHeightDrawsNothingAndEveryWordStays_US77_AC37() throws {
        let engine = try HealthEngine()
        let read = try XCTUnwrap(engine.blocking { $0.libraryRead(id: "weight-waist") })
        let section = try XCTUnwrap(read.reading.sections.first { $0.figure == .waistHeight })
        let art = try waistHeight()
        XCTAssertEqual(read.figure(for: section), .scene(art), "the bundled engine's scene is drawn")
        let bare = LibraryRead(page: read.page, reading: read.reading)
        XCTAssertNil(bare.figure(for: section), "no answer: no drawing")
        XCTAssertEqual(bare.reading, read.reading, "and the same sections, pieces and words")
        XCTAssertNil(LibraryFigureKey.waistHeight.staged(nil))
        XCTAssertNil(LibraryFigureKey.unknown("later").staged(nil))
        XCTAssertEqual(LibraryFigureKey.waistMeasuring.staged(nil), .waistMeasuring)
        XCTAssertNil(engine.blocking { $0.libraryFigure(.waistMeasuring) }, "no shared scene for it yet")
        XCTAssertNil(FigureArt(nil), "an engine before the door")
    }

    /// The renderer is as strict as validateScene: a later version, a field, kind or easing it does not know, a colour
    /// the palette lacks, or a trimmed layer of two shapes, and it reads no scene (so draws nothing).
    func testASceneThisBuildCannotReadDrawsNothing_US77_AC37() throws {
        let engine = try HealthEngine()
        let text = try XCTUnwrap(engine.blocking { try $0.doorLibraryFigureJson(id: "waistHeight") })
        let art = { (change: (inout [String: Any]) -> Void) throws -> FigureArt? in
            var answer = try JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
            change(&answer)
            let data = try JSONSerialization.data(withJSONObject: answer)
            return FigureArt(try HealthEngine.readLibraryFigureJson(String(decoding: data, as: UTF8.self)))
        }
        func layers(_ answer: inout [String: Any], _ edit: (inout [[String: Any]]) -> Void) {
            var scene = answer["scene"] as! [String: Any]
            var list = scene["layers"] as! [[String: Any]]
            edit(&list)
            scene["layers"] = list
            answer["scene"] = scene
        }
        XCTAssertNotNil(try art { _ in }, "the bundled answer reads")
        XCTAssertNil(try art { var s = $0["scene"] as! [String: Any]; s["version"] = 2; $0["scene"] = s })
        XCTAssertNil(try art { layers(&$0) { $0[0]["dash"] = 1 } }, "a field it does not know")
        XCTAssertNil(try art { layers(&$0) { $0[0]["shapes"] = [["kind": "arc", "center": [0, 0]]] } }, "a kind it does not know")
        XCTAssertNil(try art { layers(&$0) { $0[0]["opacity"] = ["easing": "bounce", "frames": [["at": 0, "value": 0], ["at": 1, "value": 1]]] } })
        XCTAssertNil(try art { layers(&$0) { $0[0]["stroke"] = ["colour": "nowhere", "width": 0.01, "round": true] } }, "a colour the palette lacks")
        XCTAssertNil(try art { layers(&$0) { $0[0]["stroke"] = ["colour": "rule", "width": 0.01, "round": true, "trim": 0.5]
            $0[0]["shapes"] = [$0[0]["shapes"] as! [Any], $0[0]["shapes"] as! [Any]].flatMap { $0 } } }, "a trimmed layer of two shapes")
        XCTAssertNil(try art { var p = $0["palette"] as! [String: Any]; p["rule"] = ["light": "grey", "dark": "#000000", "strongLight": "#000000", "strongDark": "#000000"]; $0["palette"] = p })
    }

    /// A keyframed value at progress p is the number health-core's sample.ts gives, for every easing and edge and every
    /// moving value in the waist-height scene (the shared table, `figure-sample-cases.json`).
    func testSamplingMatchesHealthCore_US77_AC37() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "figure-sample-cases", withExtension: "json"))
        let table = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let times = table["times"] as! [Double]
        let cases = table["cases"] as! [[String: Any]]
        XCTAssertGreaterThan(cases.count, 30)
        for (n, row) in cases.enumerated() {
            let track = try JSONSerialization.data(withJSONObject: row["track"]!, options: .fragmentsAllowed)
            let values = row["values"] as! [Any]
            if let numbers = values as? [Double], let fraction = try? JSONDecoder().decode(Track<Double>.self, from: track) {
                for (t, want) in zip(times, numbers) { XCTAssertEqual(fraction.at(t), want, accuracy: 1e-12, "case \(n) at \(t)") }
            } else {
                let point = try JSONDecoder().decode(Track<FigurePoint>.self, from: track)
                for (t, want) in zip(times, values as! [[Double]]) {
                    XCTAssertEqual(point.at(t).x, want[0], accuracy: 1e-12, "case \(n) at \(t)")
                    XCTAssertEqual(point.at(t).y, want[1], accuracy: 1e-12, "case \(n) at \(t)")
                }
            }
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
