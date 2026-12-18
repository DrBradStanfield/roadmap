import CoreGraphics

/// One path step, in frame units.
enum PathElement: Equatable, Sendable {
    case move(CGPoint), line(CGPoint), quad(control: CGPoint, to: CGPoint), curve(CGPoint, CGPoint, to: CGPoint), close
}

/// What one layer paints at one moment, every value sampled and every rule applied, in frame units: health-core's
/// resolve.ts gives the same (`figure-command-cases.json`, US-77 AC38), and `SceneDrawing` only paints it.
struct DrawCommand: Equatable, Sendable {
    enum Drawn: Equatable, Sendable {
        case path([PathElement])
        case ellipse(center: CGPoint, rx: Double, ry: Double)
        case line(from: CGPoint, to: CGPoint)
        /// Its radius already clamped to half the shorter side.
        case rect(CGRect, radius: Double)
    }

    struct Stroke: Equatable, Sendable {
        let colour: String
        /// In frame units, the thinnest line and the weight applied.
        let width: Double
        let round: Bool
    }

    let name: String
    let opacity: Double
    /// The layer's transform: scaled, turned, then moved.
    let matrix: CGAffineTransform?
    let clip: [PathElement]?
    /// A rect with no width or height is left out.
    let shapes: [Drawn]
    let fill: FigureScene.Fill?
    /// None while the trim is 0.
    let stroke: Stroke?
    let trim: Double
}

enum SceneCommands {
    /// Every layer of `art` at progress `t`, drawn in `size` points, heavier under Increase Contrast.
    static func commands(_ art: SceneArt, t: Double, size: CGSize, contrast: Double) -> [DrawCommand] {
        let space = FrameSpace(size: size, aspect: art.scene.aspect)
        guard space.scale > 0 else { return [] } // a layout pass with no size draws nothing
        return art.scene.layers.map { resolve($0, t: t, floor: art.minimumStroke / space.scale, weight: contrast) }
    }

    /// One layer at progress `t`; `floor` is the thinnest line in frame units, `weight` multiplies every stroke.
    static func resolve(_ layer: FigureScene.Layer, t: Double, floor: Double, weight: Double) -> DrawCommand {
        let trim = layer.stroke?.trim?.at(t) ?? 1
        let matrix = layer.transform.map { move in
            let by = move.translate.at(t), turn = move.rotate.at(t) * .pi / 180, scale = move.scale?.at(t) ?? FigurePoint(x: 1, y: 1)
            return CGAffineTransform(a: scale.x * cos(turn), b: scale.x * sin(turn), c: -scale.y * sin(turn), d: scale.y * cos(turn),
                                     tx: by.x, ty: by.y)
        }
        let stroke = layer.stroke.flatMap { s in
            trim > 0 ? DrawCommand.Stroke(colour: s.colour, width: max(floor, s.width) * weight, round: s.round) : nil
        }
        return DrawCommand(name: layer.name, opacity: layer.opacity?.at(t) ?? 1, matrix: matrix,
                           clip: layer.clip.map { elements($0, at: t) }, shapes: layer.shapes.compactMap { drawn($0, at: t) },
                           fill: layer.fill, stroke: stroke, trim: trim)
    }

    static func drawn(_ shape: FigureScene.Shape, at t: Double) -> DrawCommand.Drawn? {
        switch shape {
        case .path(let outline): return .path(elements(outline, at: t))
        case .ellipse(let center, let rx, let ry): return .ellipse(center: center.at(t).cg, rx: rx, ry: ry)
        case .line(let from, let to): return .line(from: from.at(t).cg, to: to.at(t).cg)
        case .rect(let from, let to, let radius):
            let a = from.at(t), b = to.at(t)
            let rect = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y))
            guard rect.width > 0 && rect.height > 0 else { return nil }
            return .rect(rect, radius: min(radius, rect.width / 2, rect.height / 2))
        }
    }

    /// A path at progress `t`, an arc as a line to its start and its cubics.
    static func elements(_ outline: FigureScene.Outline, at t: Double) -> [PathElement] {
        var steps: [PathElement] = [.move(outline.start.at(t).cg)]
        for segment in outline.segments {
            switch segment {
            case .line(let to): steps.append(.line(to.at(t).cg))
            case .quad(let control, let to): steps.append(.quad(control: control.at(t).cg, to: to.at(t).cg))
            case .cubic(let first, let second, let to): steps.append(.curve(first.at(t).cg, second.at(t).cg, to: to.at(t).cg))
            case .arc(let center, let rx, let ry, let from, let to):
                let (start, cubics) = arcCubics(center.at(t), rx, ry, from.at(t), to.at(t))
                steps.append(.line(start))
                steps += cubics.map { .curve($0.0, $0.1, to: $0.2) }
            }
        }
        if outline.closed { steps.append(.close) }
        return steps
    }

    /// An arc as cubics by the format's one rule (health-core arc.ts): the sweep cut into the fewest equal pieces of at
    /// most 90 degrees (the sweep taken to a billionth of a degree), at least one and at most 16, each with handles
    /// 4/3 tan(piece / 4) of each radius.
    static func arcCubics(_ c: FigurePoint, _ rx: Double, _ ry: Double, _ from: Double, _ to: Double)
        -> (start: CGPoint, cubics: [(CGPoint, CGPoint, CGPoint)]) {
        let at = { (a: Double) in CGPoint(x: c.x + rx * cos(a), y: c.y + ry * sin(a)) }
        // The sweep to a billionth of a degree first, as arc.ts does, so a quarter turn that subtraction leaves a hair
        // over 90 stays one piece. validateScene keeps a sweep within 16 pieces; the cap keeps a reader given anything
        // else from trapping or allocating without bound.
        let sweep = (abs(to - from) * 1e9).rounded() / 1e9
        let pieces = max(1, Int(min(16, (sweep / 90).rounded(.up))))
        let step = (to - from) / Double(pieces) * .pi / 180, handle = 4 / 3 * tan(step / 4)
        let cubics = (0..<pieces).map { i in
            let a = from * .pi / 180 + Double(i) * step, b = a + step
            let p = at(a), q = at(b)
            return (CGPoint(x: p.x - handle * rx * sin(a), y: p.y + handle * ry * cos(a)),
                    CGPoint(x: q.x + handle * rx * sin(b), y: q.y - handle * ry * cos(b)), q)
        }
        return (at(from * .pi / 180), cubics)
    }
}

extension FigurePoint {
    var cg: CGPoint { CGPoint(x: x, y: y) }
}

/// Frame units to points: a scene is laid out in a box `aspect` wide and 1 tall (y down), scaled to fit the space it is
/// given and centred in it.
struct FrameSpace {
    let scale: CGFloat
    let origin: CGPoint

    init(size: CGSize, aspect: CGFloat) {
        scale = min(size.height, size.width / aspect)
        origin = CGPoint(x: (size.width - scale * aspect) / 2, y: (size.height - scale) / 2)
    }

    var transform: CGAffineTransform {
        CGAffineTransform(translationX: origin.x, y: origin.y).scaledBy(x: scale, y: scale)
    }

    /// Smooth 0-to-1 progress of `t` across `start...end`: 0 before, 1 after, eased between (sample.ts `ease`).
    static func ease(_ t: Double, _ start: Double, _ end: Double) -> Double {
        let x = min(max((t - start) / (end - start), 0), 1)
        return x * x * (3 - 2 * x)
    }
}
