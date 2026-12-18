import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-77 AC31, AC33, AC37, AC38: the library's drawings. Their playback is one state (the table); each plays through its segments
/// to its finished frame; the waist tape stays level just above the belly button and the upright tape ends at the
/// halfway tick; the blood pressure cuff sits on the upper arm, clear of the elbow; every ApoB particle carries
/// exactly one ApoB mark and HDL none, and the count passes over each mark once.
final class LibraryFigureTests: XCTestCase {
    /// Waist to height as the bundled engine serves it (US-77 AC37).
    private func waistHeight() throws -> SceneArt {
        try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.waistHeight) }, "the bundled engine serves the scene")
    }

    /// Blood pressure as the bundled engine serves it (US-77 AC38).
    private func bloodPressure() throws -> SceneArt {
        try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(.bloodPressureCuff) }, "the bundled engine serves the scene")
    }

    func testEveryDrawingPlaysThroughItsSegmentsAndSettles_US77_AC33() throws {
        let figures: [StagedFigure] = [.scene(try waistHeight()), .waistMeasuring, .scene(try bloodPressure()), .apobParticles]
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
              case .line(_, let tick) = try layer("half").shapes[0], let split = try layer("half").stroke?.trim,
              case .path(let tape) = try layer("tape").shapes[0] else { return XCTFail("the scene's shapes") }
        let ground = groundFrom.at(0).y, top = head.at(0).y - headRy
        XCTAssertEqual(tape.start.at(0).y, ground, "on the ground before the play")
        for step in 90...100 {
            let t = Double(step) / 100
            XCTAssertEqual(tape.start.at(t).y, (top + ground) / 2, accuracy: 1e-9, "up by 0.9 and holding, at \(step)%")
            XCTAssertEqual(tape.start.at(t).y, tick.at(t).y, "its top on the halfway tick, at \(step)%")
            XCTAssertEqual(split.at(t), 1, "the tick drawn all the way across, at \(step)%")
            XCTAssertEqual(ground - tape.start.at(t).y, (ground - top) / 2, accuracy: 1e-9, "half the figure's height")
        }
        XCTAssertGreaterThan(tape.start.at(0.7).y, tape.start.at(0.9).y, "still rising before 0.9")
    }

    /// US-25 AC74: Swift keeps no copy of the drawing. An engine without the door gives the page with every heading and
    /// piece the bundled engine gives, and waist to height draws nothing; the drawings still in Swift still draw.
    func testWithoutTheDoorWaistToHeightDrawsNothingAndEveryWordStays_US77_AC37() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let older = """
            HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.libraryFigureJson; return o; })(HealthEngine);
            """
        let without = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + older, sourceURL: nil)
        let bundled = try HealthEngine()
        let bare = try XCTUnwrap(without.blocking { $0.libraryRead(id: "weight-waist") })
        let full = try XCTUnwrap(bundled.blocking { $0.libraryRead(id: "weight-waist") })
        XCTAssertTrue(bare.figures.isEmpty, "no door, no drawing as data")
        XCTAssertEqual(bare.reading.sections.map(\.heading), full.reading.sections.map(\.heading))
        XCTAssertEqual(bare.reading.sections.map(\.pieces), full.reading.sections.map(\.pieces), "every piece, every word")
        XCTAssertEqual(bare.page.sections.map(\.heading).sorted(), bare.reading.sections.map(\.heading).sorted(), "every heading of the page, the reading in its own order")
        let section = try XCTUnwrap(bare.reading.sections.first { $0.figure == .waistHeight })
        XCTAssertNil(bare.figure(for: section), "waist to height draws nothing")
        XCTAssertNotNil(full.figure(for: section), "the bundled engine's scene is drawn")
        let measuring = try XCTUnwrap(bare.reading.sections.first { $0.figure == .waistMeasuring })
        XCTAssertEqual(bare.figure(for: measuring), .waistMeasuring, "a Swift drawing still draws")
        XCTAssertNil(LibraryFigureKey.unknown("later").staged(nil))
    }

    /// US-25 AC74, US-77 AC38: blood pressure too. Without the door its page keeps every heading and piece, and
    /// "Measuring at home" draws nothing; with it, the scene is drawn there.
    func testWithoutTheDoorBloodPressureDrawsNothingAndEveryWordStays_US77_AC38() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "health-engine", withExtension: "js"))
        let older = """
            HealthEngine = (function (e) { var o = Object.assign({}, e); delete o.libraryFigureJson; return o; })(HealthEngine);
            """
        let without = try HealthEngine(source: try String(contentsOf: url, encoding: .utf8) + "\n" + older, sourceURL: nil)
        let bare = try XCTUnwrap(without.blocking { $0.libraryRead(id: "blood-pressure") })
        let full = try XCTUnwrap(try HealthEngine().blocking { $0.libraryRead(id: "blood-pressure") })
        XCTAssertTrue(bare.figures.isEmpty)
        XCTAssertEqual(bare.reading.sections.map(\.heading), full.reading.sections.map(\.heading))
        XCTAssertEqual(bare.reading.sections.map(\.pieces), full.reading.sections.map(\.pieces), "every piece, every word")
        let section = try XCTUnwrap(bare.reading.sections.first { $0.figure == .bloodPressureCuff })
        XCTAssertEqual(section.heading, "Measuring at home")
        XCTAssertNil(bare.figure(for: section), "blood pressure draws nothing")
        XCTAssertEqual(full.figure(for: section), .scene(try bloodPressure()), "the bundled engine's scene is drawn")
    }

    /// The shared table (`figure-scene-cases.json`, from scene.test.ts): each scene as the door would answer it reads
    /// on the iPhone exactly when it should, for structure and the value guards the reader keeps.
    func testTheSharedSceneTable_US77_AC37() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "figure-scene-cases", withExtension: "json"))
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let cases = try XCTUnwrap(table["cases"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 20)
        for row in cases {
            let answer: [String: Any] = ["scene": row["scene"]!, "palette": row["palette"] ?? table["palette"]!,
                                         "contrastWeight": row["contrastWeight"] ?? table["contrastWeight"]!,
                                         "minimumStroke": row["minimumStroke"] ?? table["minimumStroke"]!]
            let text = String(decoding: try JSONSerialization.data(withJSONObject: answer), as: UTF8.self)
            let art = SceneArt((try? HealthEngine.readLibraryFigureJson(text)) ?? nil)
            XCTAssertEqual(art != nil, row["reads"] as? Bool, row["name"] as? String ?? "")
        }
    }

    /// US-77 AC38: the iPhone's resolver gives what health-core's resolve.ts gives (`figure-command-cases.json`): both
    /// scenes at eight moments and under Increase Contrast, each layer's opacity, transform, clip, shapes, fill and
    /// gradient ends, stroke and trim, 343 points wide.
    func testTheResolverMatchesTheSharedCommandTable_US77_AC38() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "figure-command-cases", withExtension: "json"))
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let width = try XCTUnwrap(table["width"] as? Double)
        let cases = try XCTUnwrap(table["cases"] as? [[String: Any]])
        XCTAssertEqual(cases.count, 20)
        let arts = ["waistHeight": try waistHeight(), "bloodPressureCuff": try bloodPressure()]
        for row in cases {
            let art = try XCTUnwrap(arts[row["figure"] as! String]), t = row["t"] as! Double
            let ours = SceneCommands.commands(art, t: t, size: CGSize(width: width, height: width / art.scene.aspect),
                                              contrast: row["weight"] as! Double)
            let theirs = row["commands"] as! [[String: Any]]
            XCTAssertEqual(ours.count, theirs.count)
            for (command, expected) in zip(ours, theirs) {
                let a = Self.tokens(command), b = Self.tokens(expected), why = "\(row["figure"]!) \(command.name) at \(t)"
                XCTAssertEqual(a.count, b.count, why)
                for (x, y) in zip(a, b) {
                    switch (x, y) {
                    case (.number(let p), .number(let q)): XCTAssertEqual(p, q, accuracy: 1e-6, why)
                    default: XCTAssertEqual(x, y, why)
                    }
                }
            }
        }
    }

    /// US-77 AC38: the arc rule reads the sweep to a billionth of a degree, as arc.ts does (resolve.test.ts holds the
    /// same angles), caps a sweep at 16 pieces without trapping, and a canvas with no size gets no commands.
    func testArcPiecesAndAnEmptyCanvas_US77_AC38() throws {
        let rows: [(Double, Double, Int)] = [(40.0355, 130.0355, 1), (76.01169999999999, 256.0117, 2), (152.0193, 512.0193, 4),
                                             (0, 90, 1), (0, 90.001, 2), (0, 1e300, 16), (0, -.greatestFiniteMagnitude, 16)]
        for (from, to, pieces) in rows {
            XCTAssertEqual(SceneCommands.arcCubics(FigurePoint(x: 0, y: 0), 1, 1, from, to).cubics.count, pieces, "\(from) to \(to)")
        }
        let art = try bloodPressure()
        XCTAssertEqual(SceneCommands.commands(art, t: 1, size: .zero, contrast: 1), [])
        XCTAssertEqual(SceneCommands.commands(art, t: 1, size: CGSize(width: 343, height: 0), contrast: 1), [])
        XCTAssertEqual(SceneCommands.commands(art, t: 1, size: CGSize(width: 343, height: 214.375), contrast: 1).count, art.scene.layers.count)
    }

    private enum Token: Equatable { case word(String), number(Double) }

    private static func tokens(_ steps: [PathElement]) -> [Token] {
        steps.flatMap { step -> [Token] in
            switch step {
            case .move(let p): [.word("M"), .number(p.x), .number(p.y)]
            case .line(let p): [.word("L"), .number(p.x), .number(p.y)]
            case .quad(let c, let p): [.word("Q"), .number(c.x), .number(c.y), .number(p.x), .number(p.y)]
            case .curve(let a, let b, let p): [.word("C")] + [a.x, a.y, b.x, b.y, p.x, p.y].map(Token.number)
            case .close: [.word("Z")]
            }
        }
    }

    /// A resolved command as words and numbers, in the order resolve.ts writes its JSON.
    private static func tokens(_ c: DrawCommand) -> [Token] {
        var out: [Token] = [.word(c.name), .number(c.opacity)]
        if let m = c.matrix { out += [.word("matrix")] + [m.a, m.b, m.c, m.d, m.tx, m.ty].map(Token.number) }
        if let clip = c.clip { out += [.word("clip")] + tokens(clip) }
        for shape in c.shapes {
            switch shape {
            case .path(let steps): out += [.word("path")] + tokens(steps)
            case .ellipse(let p, let rx, let ry): out += [.word("ellipse")] + [p.x, p.y, rx, ry].map(Token.number)
            case .line(let a, let b): out += [.word("line")] + [a.x, a.y, b.x, b.y].map(Token.number)
            case .rect(let r, let radius): out += [.word("rect")] + [r.minX, r.minY, r.width, r.height, radius].map(Token.number)
            }
        }
        switch c.fill {
        case .colour(let name): out.append(.word(name))
        case .linear(let from, let to, let stops):
            out += [.word("linear")] + [from.x, from.y, to.x, to.y].map(Token.number) + stops.flatMap { [Token.number($0.at), .word($0.colour)] }
        case nil: break
        }
        if let s = c.stroke { out += [.word("stroke"), .word(s.colour), .number(s.width), .word("\(s.round)")] }
        return out + [.number(c.trim)]
    }

    private static func tokens(_ c: [String: Any]) -> [Token] {
        let numbers = { (value: Any?) in (value as? [Double] ?? []).map(Token.number) }
        let steps = { (value: Any?) -> [Token] in
            (value as? [[Any]] ?? []).flatMap { step in [Token.word(step[0] as! String)] + step.dropFirst().map { .number($0 as! Double) } }
        }
        var out: [Token] = [.word(c["name"] as! String), .number(c["opacity"] as! Double)]
        if c["matrix"] != nil { out += [.word("matrix")] + numbers(c["matrix"]) }
        if c["clip"] != nil { out += [.word("clip")] + steps(c["clip"]) }
        for shape in c["shapes"] as! [[String: Any]] {
            let kind = shape["kind"] as! String
            out.append(.word(kind))
            switch kind {
            case "path": out += steps(shape["elements"])
            case "ellipse": out += numbers(shape["center"]) + [.number(shape["rx"] as! Double), .number(shape["ry"] as! Double)]
            case "line": out += numbers(shape["from"]) + numbers(shape["to"])
            default: out += numbers(shape["origin"]) + numbers(shape["size"]) + [.number(shape["radius"] as! Double)]
            }
        }
        if let name = c["fill"] as? String { out.append(.word(name)) }
        if let g = c["fill"] as? [String: Any] {
            out += [.word("linear")] + numbers(g["from"]) + numbers(g["to"])
            out += (g["stops"] as! [[String: Any]]).flatMap { [Token.number($0["at"] as! Double), .word($0["colour"] as! String)] }
        }
        if let s = c["stroke"] as? [String: Any] {
            out += [.word("stroke"), .word(s["colour"] as! String), .number(s["width"] as! Double), .word("\(s["round"] as! Bool)")]
        }
        return out + [.number(c["trim"] as! Double)]
    }

    /// The paint rules' strokes: round caps and joins when round is set; otherwise butt caps and miter joins at limit 4.
    func testStrokesJoinByThePaintRules_US77_AC37() throws {
        let strokes = try waistHeight().scene.layers.compactMap(\.stroke)
        let round = try XCTUnwrap(strokes.first { $0.round }), square = try XCTUnwrap(strokes.first { !$0.round })
        let r = SceneDrawing.style(round: round.round, width: 2), s = SceneDrawing.style(round: square.round, width: 2)
        XCTAssertEqual([r.lineCap, s.lineCap], [.round, .butt])
        XCTAssertEqual([r.lineJoin, s.lineJoin], [.round, .miter])
        XCTAssertEqual(s.miterLimit, 4)
    }

    /// A keyframed value at progress p is the number health-core's sample.ts gives, for every easing and edge and every
    /// moving value in the waist-height scene (the shared table, `figure-sample-cases.json`).
    func testSamplingMatchesHealthCore_US77_AC37() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "figure-sample-cases", withExtension: "json"))
        let table = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let times = table["times"] as! [Double]
        let cases = table["cases"] as! [[String: Any]]
        XCTAssertGreaterThan(cases.count, 30)
        // Tracks on a phase read their window as a scene's reader hands it over (`FigureScene.read`).
        let phases = ScenePhases()
        phases.windows = try JSONDecoder().decode([String: FigurePhase].self,
                                                  from: JSONSerialization.data(withJSONObject: table["phases"]!))
        let decoder = JSONDecoder()
        decoder.userInfo[.scenePhases] = phases
        for (n, row) in cases.enumerated() {
            let track = try JSONSerialization.data(withJSONObject: row["track"]!, options: .fragmentsAllowed)
            let values = row["values"] as! [Any]
            if let numbers = values as? [Double], let fraction = try? decoder.decode(Track<Double>.self, from: track) {
                for (t, want) in zip(times, numbers) { XCTAssertEqual(fraction.at(t), want, accuracy: 1e-12, "case \(n) at \(t)") }
            } else {
                let point = try decoder.decode(Track<FigurePoint>.self, from: track)
                for (t, want) in zip(times, values as! [[Double]]) {
                    XCTAssertEqual(point.at(t).x, want[0], accuracy: 1e-12, "case \(n) at \(t)")
                    XCTAssertEqual(point.at(t).y, want[1], accuracy: 1e-12, "case \(n) at \(t)")
                }
            }
        }
    }

    /// The cuff, read from the shared scene: its middle line runs along the upper arm, inside it and clear of the
    /// forearm and elbow; it goes on only after the person has sat down, and the hand has gone round once by then.
    func testTheCuffWrapsTheUpperArmClearOfTheElbow_US77_AC33() throws {
        let scene = try bloodPressure().scene
        let layer = { (name: String) in try XCTUnwrap(scene.layers.first { $0.name == name }, name) }
        let cuff = try layer("cuff"), arm = try layer("arm"), body = try layer("body"), hand = try layer("hand")
        guard case .rect(_, let to, _) = cuff.shapes[0], let move = cuff.transform, let settle = body.transform,
              case .path(let upper) = arm.shapes[0], case .path(let fore) = arm.shapes[1] else { return XCTFail("the scene's shapes") }
        let outline = { (o: FigureScene.Outline) in SceneDrawing.path(SceneCommands.elements(o, at: 1)) }
        let end = to.at(1), turn = move.rotate.at(1) * .pi / 180, start = move.translate.at(1)
        let reach = end.x - end.y
        XCTAssertGreaterThan(turn, 0, "the upper arm runs down from the shoulder")
        XCTAssertLessThan(turn, .pi / 2)
        for step in 0...20 {
            let along = reach * Double(step) / 20
            let point = CGPoint(x: start.x + along * cos(turn), y: start.y + along * sin(turn))
            XCTAssertTrue(outline(upper).contains(point), "on the upper arm at \(step)")
            XCTAssertFalse(outline(fore).contains(point), "clear of the elbow at \(step)")
        }
        XCTAssertEqual(settle.translate.at(0).y, -0.03, accuracy: 1e-12, "sitting down at the start")
        XCTAssertEqual(settle.translate.at(0.45).y, 0, "sitting quietly first")
        XCTAssertEqual(cuff.opacity?.at(0.449), 0, "before the cuff goes on")
        XCTAssertEqual(cuff.opacity?.at(0.45), 1, "it appears as the cuff's phase begins")
        XCTAssertEqual(hand.transform?.rotate.at(0.45), 360, "the few minutes have passed")
        XCTAssertEqual(try layer("tube").stroke?.trim?.at(0.64), 0, "the tube follows the cuff")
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
