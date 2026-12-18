import SwiftUI
import XCTest
@testable import HealthRoadmap

/// US-77 AC31, AC33, AC37, AC38, AC39: the library's drawings, all four health-core's scenes. Their playback is one state
/// (the table); each plays through its segments to its finished frame; the waist tape stays level just above the belly
/// button and the upright tape ends at the halfway tick; the blood pressure cuff sits on the upper arm, clear of the
/// elbow; every ApoB particle carries exactly one ApoB mark and HDL none, and the count passes over each mark once.
final class LibraryFigureTests: XCTestCase {
    /// A drawing as the bundled engine serves it (US-77 AC37).
    private func figure(_ key: LibraryFigureKey) throws -> SceneArt {
        try XCTUnwrap(HealthEngine().blocking { $0.libraryFigure(key) }, "the bundled engine serves \(key)")
    }
    private func waistHeight() throws -> SceneArt { try figure(.waistHeight) }
    private func bloodPressure() throws -> SceneArt { try figure(.bloodPressureCuff) }

    func testEveryDrawingPlaysThroughItsSegmentsAndSettles_US77_AC33() throws {
        for figure in try [LibraryFigureKey.waistMeasuring, .waistHeight, .bloodPressureCuff, .apobParticles].map(figure) {
            let ends = figure.scene.segmentEnds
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
            XCTAssertGreaterThan(figure.scene.duration, 2)
            XCTAssertLessThanOrEqual(figure.scene.duration, 5, "\(figure): plays once, briefly")
        }
    }

    func testOnlyAStepListOfThePlaysLengthIsTiedToIt_US77_AC33() throws {
        let measuring = try figure(.waistMeasuring)
        XCTAssertTrue(measuring.tiesSteps(3))
        XCTAssertFalse(measuring.tiesSteps(2), "a list of another length marks no step")
        XCTAssertFalse(measuring.tiesSteps(4))
        XCTAssertFalse(try waistHeight().tiesSteps(1), "a one-segment play marks no step")
    }

    func testThePlaybackTable_US77_AC31() throws {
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
        let ends = try figure(.waistMeasuring).scene.segmentEnds
        let progress = { (state: P) in P.progress(clock: state.clock(ends), run: state.run) }
        XCTAssertEqual(progress(.ready), 0)
        XCTAssertEqual(progress(.playing(run: 1, segment: 0)), ends[0])
        XCTAssertEqual(progress(.playing(run: 1, segment: 1)), ends[1])
        XCTAssertEqual(progress(.settled(run: 1)), 1)
        XCTAssertEqual(progress(.playing(run: 2, segment: 0)), ends[0], accuracy: 1e-9)
        XCTAssertEqual(P.progress(clock: P.settled(run: 1).clock(ends), run: P.playing(run: 2, segment: 0).run), 0, "a replay starts from the opening frame")
    }

    /// The approved step: "Wrap the tape midway between them, just above the belly button." Read from the shared scene:
    /// the tape ring is level, centred at the midpoint of the ribs and the hip crests, its front's lowest edge above the
    /// belly button in every frame, and it settles at the midpoint all the way round (health-core measure-apob.test.ts
    /// holds the same, in more detail).
    func testTheTapeIsLevelAtTheMidpointJustAboveTheBellyButton_US77_AC31() throws {
        let scene = try figure(.waistMeasuring).scene
        let layer = { (name: String) in try XCTUnwrap(scene.layers.first { $0.name == name }, name) }
        guard case .ellipse(let navel, _, let navelRy) = try layer("navel").shapes[0],
              case .path(let rib) = try layer("rib-margin").shapes[0], case .path(let hip) = try layer("hip-left").shapes[0],
              case .path(let right) = try layer("tape-front").shapes[0], case .path(let left) = try layer("tape-front").shapes[1],
              case .arc(let top, _, let bow, _, let rightEnd) = right.segments[0], case .arc(_, _, _, _, let leftEnd) = left.segments[0],
              let ring = try layer("tape-front").transform else { return XCTFail("the scene's shapes") }
        guard case .quad(let control, let end) = hip.segments[0] else { return XCTFail("the hip crest") }
        // A quadratic's middle is a quarter of each end plus half its control: the crest's top.
        let ribBottom = rib.start.at(0).y, hipTop = (hip.start.at(0).y + end.at(0).y) / 4 + control.at(0).y / 2
        let midpoint = (ribBottom + hipTop) / 2
        XCTAssertEqual(hipTop, 0.62, accuracy: 1e-9)
        for step in 0...100 {
            let t = Double(step) / 100, at = ring.translate.at(t)
            XCTAssertEqual(ring.rotate.at(t), 0, "level, at \(step)%")
            XCTAssertGreaterThan(at.y, ribBottom)
            XCTAssertLessThan(at.y + bow - top.at(t).y, navel.at(t).y - navelRy, "never across the belly button, at \(step)%")
        }
        XCTAssertEqual(ring.translate.at(1).y, midpoint, accuracy: 1e-9, "the tape settles back at the midpoint")
        XCTAssertEqual(rightEnd.at(1), 0, "round the right side")
        XCTAssertEqual(leftEnd.at(1), -270, "and back to the front centre: all the way round")
        XCTAssertEqual(rightEnd.at(scene.segmentEnds[0]), 90, "the tape is not on while the landmarks are found")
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

    /// US-25 AC74: Swift keeps no copy of any drawing. An engine without the door gives the page with every heading and
    /// piece the bundled engine gives, and neither of its drawings is drawn; a name this build does not know draws nothing.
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
        XCTAssertNil(bare.figure(for: measuring), "measuring draws nothing")
        XCTAssertEqual(full.figure(for: measuring), try figure(.waistMeasuring), "the bundled engine's scene is drawn")
        let later = LibraryReadingSection(heading: "H", pieces: [], figure: .unknown("later"), figurePlace: nil, urgent: nil)
        XCTAssertNil(full.figure(for: later))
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
        XCTAssertEqual(full.figure(for: section), try bloodPressure(), "the bundled engine's scene is drawn")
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

    /// US-77 AC38, AC39: the iPhone's resolver gives what health-core's resolve.ts gives (`figure-command-cases.json`): all four
    /// scenes at eight moments and under Increase Contrast, each layer's opacity, transform, clip, shapes, fill and
    /// gradient ends, stroke and trim, 343 points wide.
    func testTheResolverMatchesTheSharedCommandTable_US77_AC38() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "figure-command-cases", withExtension: "json"))
        let table = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let width = try XCTUnwrap(table["width"] as? Double)
        let cases = try XCTUnwrap(table["cases"] as? [[String: Any]])
        XCTAssertEqual(cases.count, 40)
        let arts = ["waistMeasuring": try figure(.waistMeasuring), "waistHeight": try waistHeight(), "bloodPressureCuff": try bloodPressure(),
                    "apobParticles": try figure(.apobParticles)]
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
        let stops = { (stops: [FigureScene.Fill.Stop]) in stops.flatMap { [Token.number($0.at), .word($0.colour), .number($0.opacity ?? 1)] } }
        switch c.fill {
        case .colour(let name): out.append(.word(name))
        case .linear(let from, let to, let s): out += [.word("linear")] + [from.x, from.y, to.x, to.y].map(Token.number) + stops(s)
        case .radial(let center, let radius, let s): out += [.word("radial")] + [center.x, center.y, radius].map(Token.number) + stops(s)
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
            let kind = g["kind"] as! String
            out += [.word(kind)] + (kind == "linear" ? numbers(g["from"]) + numbers(g["to"]) : numbers(g["center"]) + [.number(g["radius"] as! Double)])
            out += (g["stops"] as! [[String: Any]]).flatMap {
                [Token.number($0["at"] as! Double), .word($0["colour"] as! String), .number($0["opacity"] as? Double ?? 1)]
            }
        }
        if let s = c["stroke"] as? [String: Any] {
            out += [.word("stroke"), .word(s["colour"] as! String), .number(s["width"] as! Double), .word("\(s["round"] as! Bool)")]
        }
        return out + [.number(c["trim"] as! Double)]
    }

    /// The paint rules' strokes: round caps and joins when round is set; otherwise butt caps and miter joins at the
    /// miter limit the engine sends (US-77 AC43).
    func testStrokesJoinByThePaintRules_US77_AC37_AC43() throws {
        let art = try waistHeight()
        let strokes = art.scene.layers.compactMap(\.stroke)
        let round = try XCTUnwrap(strokes.first { $0.round }), square = try XCTUnwrap(strokes.first { !$0.round })
        let r = SceneDrawing.style(round: round.round, width: 2, miterLimit: art.miterLimit)
        let s = SceneDrawing.style(round: square.round, width: 2, miterLimit: art.miterLimit)
        XCTAssertEqual([r.lineCap, s.lineCap], [.round, .butt])
        XCTAssertEqual([r.lineJoin, s.lineJoin], [.round, .miter])
        XCTAssertEqual(art.miterLimit, 4, "the bundled engine sends health-core's limit")
        XCTAssertEqual(s.miterLimit, 4)
    }

    /// US-77 AC43: the miter limit is the engine's. An engine before it leaves the field out and the app strokes at 4, as
    /// it did; a limit of 0 or less is an answer that does not read, so no drawing is drawn.
    func testTheMiterLimitIsTheEnginesWithFourFromAnOlderEngine_US77_AC43() throws {
        let ink = ["light": "#000000", "dark": "#000000", "strongLight": "#000000", "strongDark": "#000000"]
        let scene: [String: Any] = ["version": 1, "aspect": 1.6, "duration": 1, "segmentEnds": [1], "layers": [
            ["name": "box", "shapes": [["kind": "rect", "from": [0.2, 0.2], "to": [0.8, 0.8], "radius": 0.01]], "fill": "tape"],
        ]]
        func art(_ miterLimit: Double?) throws -> SceneArt? {
            var answer: [String: Any] = ["scene": scene, "palette": ["tape": ink, "groundTop": ink, "groundBottom": ink],
                                         "contrastWeight": 1.4, "minimumStroke": 1]
            if let miterLimit { answer["miterLimit"] = miterLimit }
            let text = String(decoding: try JSONSerialization.data(withJSONObject: answer), as: UTF8.self)
            return SceneArt(try HealthEngine.readLibraryFigureJson(text))
        }
        XCTAssertEqual(try XCTUnwrap(art(nil)).miterLimit, 4, "an older engine: the limit the app always used")
        XCTAssertEqual(try XCTUnwrap(art(6)).miterLimit, 6, "the engine's limit, not the app's")
        XCTAssertNil(try art(0))
        XCTAssertNil(try art(-1))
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

    /// Read from the shared scene: every ApoB particle has one mark and HDL none, the drifting and lodging copies of a
    /// particle hand over at one moment, and the count passes over each mark once, one at a time.
    func testEachApoBParticleCarriesOneMarkAndEachIsCountedOnce_US77_AC33() throws {
        let scene = try figure(.apobParticles).scene
        let named = { (prefix: String) in scene.layers.filter { $0.name.hasPrefix(prefix) } }
        let particles = Set(named("particle-").map { $0.name.split(separator: "-")[1] })
        let marks = Set(named("mark-").map { $0.name.split(separator: "-")[1] })
        XCTAssertEqual(particles.count, 9)
        XCTAssertEqual(marks.count, 7, "seven ApoB particles, one mark each; two HDL, none")
        for step in 60...100 {
            let t = Double(step) / 100
            XCTAssertEqual(named("mark-").filter { ($0.opacity?.at(t) ?? 1) > 0 }.count, 7, "one mark per particle at \(step)%")
            XCTAssertEqual(named("particle-").filter { ($0.opacity?.at(t) ?? 1) > 0 }.count, 9, "each particle once at \(step)%")
        }
        // A lodging particle, its ring and its mark hand over from the drifting copy to the lodging one at one moment.
        for t in [0.549999, 0.55, 0.550001] {
            let shown = { (prefix: String) in named(prefix).filter { ($0.opacity?.at(t) ?? 1) > 0 }.map(\.name) }
            XCTAssertEqual(shown("particle-").count, 9, "at \(t)")
            XCTAssertEqual(shown("mark-").count, 7, "at \(t)")
            for name in ["particle-5", "particle-8", "mark-4", "mark-6"] {
                XCTAssertEqual(shown(name + "-").count, 1, "\(name) at \(t): never both copies, never neither")
            }
        }
        let rings = (0..<7).compactMap { n in scene.layers.first { $0.name == "count-\(n)" }?.opacity }
        XCTAssertEqual(rings.count, 7)
        var peaks = Array(repeating: 0.0, count: 7)
        for step in 0...1000 {
            let lit = rings.map { $0.at(Double(step) / 1000) }
            XCTAssertLessThanOrEqual(lit.filter { $0 > 0 }.count, 1, "one mark at a time")
            for n in lit.indices { peaks[n] = max(peaks[n], lit[n]) }
        }
        XCTAssertTrue(peaks.allSatisfy { $0 > 0.99 }, "every mark is counted")
        XCTAssertTrue(rings.allSatisfy { $0.at(1) == 0 }, "and the count is over in the finished frame")
    }

    /// The paint rule: a layer is one group under its opacity, so two of its shapes that overlap, or a fill and its
    /// stroke, composite once (as an SVG group's opacity does), and the overlap is no darker than either shape alone.
    @MainActor func testALayersOpacityIsAGroups_US77_AC39() throws {
        let rect = { (x: Double) in ["kind": "rect", "from": [x, 0.2], "to": [x + 0.6, 0.8], "radius": 0.01] as [String: Any] }
        let scene: [String: Any] = ["version": 1, "aspect": 1.6, "duration": 1, "segmentEnds": [1], "layers": [
            ["name": "pair", "shapes": [rect(0.2), rect(0.6)], "fill": "tape", "opacity": 0.5],
        ]]
        let answer: [String: Any] = ["scene": scene, "palette": ["tape": ["light": "#000000", "dark": "#000000", "strongLight": "#000000", "strongDark": "#000000"],
                                                              "groundTop": ["light": "#FFFFFF", "dark": "#FFFFFF", "strongLight": "#FFFFFF", "strongDark": "#FFFFFF"],
                                                              "groundBottom": ["light": "#FFFFFF", "dark": "#FFFFFF", "strongLight": "#FFFFFF", "strongDark": "#FFFFFF"]],
                                     "contrastWeight": 1.4, "minimumStroke": 1]
        let text = String(decoding: try JSONSerialization.data(withJSONObject: answer), as: UTF8.self)
        let art = try XCTUnwrap(SceneArt(try HealthEngine.readLibraryFigureJson(text)))
        let renderer = ImageRenderer(content: SceneDrawing(art: art, t: 1).frame(width: 160, height: 100))
        renderer.scale = 1
        let image = try XCTUnwrap(renderer.cgImage)
        // Read back as premultiplied RGBA so the alpha byte's place is known.
        var bytes = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let drawn = CGContext(data: &bytes, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4,
                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        drawn?.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let alpha = { (x: Double, y: Double) in Int(bytes[(Int(y * 100) * image.width + Int(x * 100)) * 4 + 3]) }
        let alone = alpha(0.4, 0.5), overlap = alpha(0.7, 0.5)
        XCTAssertEqual(alone, 128, accuracy: 2, "one shape at half opacity")
        XCTAssertEqual(overlap, alone, accuracy: 2, "the overlap composites once")
    }

    /// US-77 AC39: the painter draws something of every scene at its finished frame and part-way, light and dark: a
    /// renderer that painted nothing would leave the canvas clear and fail here.
    @MainActor func testThePainterDrawsEveryScene_US77_AC39() throws {
        for key in [LibraryFigureKey.waistMeasuring, .waistHeight, .bloodPressureCuff, .apobParticles] {
            let art = try figure(key)
            for (t, scheme) in [(1.0, ColorScheme.light), (0.5, .dark)] {
                let renderer = ImageRenderer(content: SceneDrawing(art: art, t: t).frame(width: 160, height: 100).environment(\.colorScheme, scheme))
                renderer.scale = 1
                let image = try XCTUnwrap(renderer.cgImage, "\(key)")
                let data = try XCTUnwrap(image.dataProvider?.data as Data?)
                let alpha = image.alphaInfo == .premultipliedFirst || image.alphaInfo == .first ? 0 : 3
                let step = image.bitsPerPixel / 8
                let painted = stride(from: 0, to: data.count - step, by: step).filter { data[$0 + alpha] > 0 }.count
                XCTAssertGreaterThan(painted, image.width * image.height / 10, "\(key) at \(t): drew something")
            }
        }
    }
}
