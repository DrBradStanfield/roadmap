import SwiftUI

/// A drawing health-core serves as data (`libraryFigureJson`, US-77 AC37): its scene and the colours the scene names,
/// in light, dark and Increase Contrast, with the line weight and the thinnest line. Nil when the answer does not read,
/// names a colour the palette lacks, or sends a weight of 0 or less or a negative thinnest line: the app then draws no
/// drawing, and every word stays.
struct SceneArt: Equatable, Sendable {
    let scene: FigureScene
    let contrastWeight: Double
    let minimumStroke: Double
    private let colours: [String: Shades]

    /// A colour in light, dark, increased light and increased dark.
    struct Shades: Equatable, Sendable {
        let light, dark, strongLight, strongDark: Color
    }

    init?(_ answer: LibraryFigureArt?) {
        guard let answer, answer.contrastWeight > 0, answer.minimumStroke >= 0,
              let data = try? JSONEncoder().encode(answer.scene),
              let scene = try? FigureScene.read(data) else { return nil }
        var colours: [String: Shades] = [:]
        for (name, ink) in answer.palette {
            guard let light = Self.hex(ink.light), let dark = Self.hex(ink.dark),
                  let strongLight = Self.hex(ink.strongLight), let strongDark = Self.hex(ink.strongDark) else { return nil }
            colours[name] = Shades(light: light, dark: dark, strongLight: strongLight, strongDark: strongDark)
        }
        guard scene.colourNames.union(["groundTop", "groundBottom"]).isSubset(of: colours.keys) else { return nil }
        self.scene = scene
        self.colours = colours
        contrastWeight = answer.contrastWeight
        minimumStroke = answer.minimumStroke
    }

    /// The named colour for this appearance; clear for a name the palette lacks (never, once read).
    func colour(_ name: String, _ scheme: ColorScheme, _ contrast: ColorSchemeContrast) -> Color {
        guard let shades = colours[name] else { return .clear }
        switch (scheme, contrast) {
        case (.dark, .increased): return shades.strongDark
        case (.dark, _): return shades.dark
        case (_, .increased): return shades.strongLight
        default: return shades.light
        }
    }

    /// "#RRGGBB" as a colour.
    private static func hex(_ text: String) -> Color? {
        guard text.count == 7, text.first == "#", let value = UInt32(text.dropFirst(), radix: 16) else { return nil }
        return FigureInk.rgb(value)
    }
}

/// A scene drawn at progress `t`, 0 to 1, by the format's paint rules (scene.ts), as the web's FigureFrame draws it:
/// layers in order, each one group under its opacity and its own clip, each shape filled then stroked; a round stroke
/// has round caps and joins, any other butt caps and miter joins at limit 4; a trim draws that much of the shape; a
/// transform turns and moves a layer's shapes, clip and gradient alike.
struct SceneDrawing: View {
    let art: SceneArt
    let t: Double
    /// The format's miter limit for a stroke without round set (health-core palette.ts `miterLimit`).
    static let miterLimit: CGFloat = 4
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let space = FrameSpace(size: size, aspect: art.scene.aspect)
            for layer in art.scene.layers { draw(layer, in: &context, space) }
        }
        .accessibilityHidden(true)
    }

    /// A stroke's style: its width in points, its caps and joins by the paint rules.
    static func style(_ stroke: FigureScene.Stroke, width: CGFloat) -> StrokeStyle {
        StrokeStyle(lineWidth: width, lineCap: stroke.round ? .round : .butt, lineJoin: stroke.round ? .round : .miter, miterLimit: miterLimit)
    }

    private func colour(_ name: String) -> Color { art.colour(name, scheme, contrast) }

    private func draw(_ layer: FigureScene.Layer, in context: inout GraphicsContext, _ space: FrameSpace) {
        let opacity = layer.opacity?.at(t) ?? 1
        guard opacity > 0 else { return }
        let place = layer.transform.map { move in
            let by = move.translate.at(t)
            return CGAffineTransform(translationX: by.x, y: by.y).rotated(by: move.rotate.at(t) * .pi / 180)
        }
        let toPoints = (place ?? .identity).concatenating(space.transform)
        let paint = { (context: inout GraphicsContext) in
            if let clip = layer.clip { context.clip(to: Self.path(clip, at: t).applying(toPoints)) }
            let trim = layer.stroke?.trim?.at(t) ?? 1
            for shape in layer.shapes {
                let outline = Self.path(shape, at: t).applying(toPoints)
                if let fill = layer.fill, !shape.isLine { context.fill(outline, with: shading(fill, toPoints)) }
                if let stroke = layer.stroke, trim > 0 {
                    let width = space.line(stroke.width, minimum: art.minimumStroke, weight: contrast == .increased ? art.contrastWeight : 1)
                    context.stroke(trim < 1 ? outline.trimmedPath(from: 0, to: trim) : outline, with: .color(colour(stroke.colour)),
                                   style: Self.style(stroke, width: width))
                }
            }
        }
        if opacity < 1 {
            context.drawLayer { group in
                group.opacity = opacity
                paint(&group)
            }
        } else {
            var group = context
            paint(&group)
        }
    }

    private func shading(_ fill: FigureScene.Fill, _ toPoints: CGAffineTransform) -> GraphicsContext.Shading {
        switch fill {
        case .colour(let name): .color(colour(name))
        case .linear(let from, let to, let stops):
            .linearGradient(Gradient(stops: stops.map { .init(color: colour($0.colour), location: $0.at) }),
                            startPoint: from.cg.applying(toPoints), endPoint: to.cg.applying(toPoints))
        }
    }

    /// A shape at progress `t`, in frame units.
    static func path(_ shape: FigureScene.Shape, at t: Double) -> Path {
        switch shape {
        case .path(let outline): return path(outline, at: t)
        case .ellipse(let center, let rx, let ry):
            let c = center.at(t)
            return Path(ellipseIn: CGRect(x: c.x - rx, y: c.y - ry, width: 2 * rx, height: 2 * ry))
        case .line(let from, let to):
            var p = Path()
            p.move(to: from.at(t).cg)
            p.addLine(to: to.at(t).cg)
            return p
        case .rect(let from, let to, let radius):
            let a = from.at(t), b = to.at(t)
            let rect = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y))
            guard rect.width > 0 && rect.height > 0 else { return Path() }
            return Path(roundedRect: rect, cornerRadius: min(radius, rect.width / 2, rect.height / 2), style: .circular)
        }
    }

    /// A path at progress `t`, in frame units.
    static func path(_ outline: FigureScene.Outline, at t: Double) -> Path {
        var p = Path()
        p.move(to: outline.start.at(t).cg)
        for segment in outline.segments {
            switch segment {
            case .line(let to): p.addLine(to: to.at(t).cg)
            case .quad(let control, let to): p.addQuadCurve(to: to.at(t).cg, control: control.at(t).cg)
            case .cubic(let first, let second, let to): p.addCurve(to: to.at(t).cg, control1: first.at(t).cg, control2: second.at(t).cg)
            case .arc(let center, let rx, let ry, let from, let to):
                let (start, cubics) = arcCubics(center.at(t), rx, ry, from.at(t), to.at(t))
                p.addLine(to: start)
                for (first, second, end) in cubics { p.addCurve(to: end, control1: first, control2: second) }
            }
        }
        if outline.closed { p.closeSubpath() }
        return p
    }

    /// An arc as cubics by the format's one rule (health-core arc.ts): the sweep cut into the fewest equal pieces of at
    /// most 90 degrees, at least one, each with handles 4/3 tan(piece / 4) of each radius.
    static func arcCubics(_ c: FigurePoint, _ rx: Double, _ ry: Double, _ from: Double, _ to: Double)
        -> (start: CGPoint, cubics: [(CGPoint, CGPoint, CGPoint)]) {
        let at = { (a: Double) in CGPoint(x: c.x + rx * cos(a), y: c.y + ry * sin(a)) }
        let pieces = max(1, Int((abs(to - from) / 90).rounded(.up)))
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

private extension FigureScene.Shape {
    /// A line is stroked only: the format gives it no fill.
    var isLine: Bool { if case .line = self { true } else { false } }
}

private extension FigurePoint {
    var cg: CGPoint { CGPoint(x: x, y: y) }
}
