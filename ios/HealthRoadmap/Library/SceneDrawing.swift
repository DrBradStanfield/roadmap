import SwiftUI

struct SceneArt: Equatable, Sendable {
    let scene: FigureScene
    let contrastWeight: Double
    let minimumStroke: Double
    /// Non-round strokes use the system default when the scene omits this limit.
    let miterLimit: Double?
    /// Accessible names for the drawing and Replay. Leave missing names unset.
    let label: String?
    let replayLabel: String?
    private let colours: [String: Shades]

    struct Shades: Equatable, Sendable {
        let light, dark, strongLight, strongDark: Color
    }

    init?(_ answer: LibraryFigureArt?) {
        guard let answer, answer.contrastWeight > 0, answer.minimumStroke >= 0, answer.miterLimit.map { $0 > 0 } ?? true,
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
        miterLimit = answer.miterLimit
        label = answer.figureLabel
        replayLabel = answer.replayLabel
    }

    func colour(_ name: String, _ scheme: ColorScheme, _ contrast: ColorSchemeContrast) -> Color {
        guard let shades = colours[name] else { return .clear }
        switch (scheme, contrast) {
        case (.dark, .increased): return shades.strongDark
        case (.dark, _): return shades.dark
        case (_, .increased): return shades.strongLight
        default: return shades.light
        }
    }

    private static func hex(_ text: String) -> Color? {
        guard text.count == 7, text.first == "#", let value = UInt32(text.dropFirst(), radix: 16) else { return nil }
        return Color(red: Double(value >> 16 & 0xFF) / 255, green: Double(value >> 8 & 0xFF) / 255, blue: Double(value & 0xFF) / 255)
    }
}

struct SceneDrawing: View {
    let art: SceneArt
    /// Progress from 0 to 1.
    let t: Double
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let space = FrameSpace(size: size, aspect: art.scene.aspect)
            let weight = contrast == .increased ? art.contrastWeight : 1, toFrame = space.transform.inverted()
            for command in SceneCommands.commands(art, t: t, size: size, contrast: weight) { paint(command, in: &context, space, toFrame) }
        }
        .accessibilityHidden(true)
    }

    /// Stroke width is in points.
    static func style(round: Bool, width: CGFloat, miterLimit: Double?) -> StrokeStyle {
        StrokeStyle(lineWidth: width, lineCap: round ? .round : .butt, lineJoin: round ? .round : .miter,
                    miterLimit: miterLimit.map { CGFloat($0) } ?? StrokeStyle().miterLimit)
    }

    static func path(_ elements: [PathElement]) -> Path {
        var p = Path()
        for element in elements {
            switch element {
            case .move(let to): p.move(to: to)
            case .line(let to): p.addLine(to: to)
            case .quad(let control, let to): p.addQuadCurve(to: to, control: control)
            case .curve(let first, let second, let to): p.addCurve(to: to, control1: first, control2: second)
            case .close: p.closeSubpath()
            }
        }
        return p
    }

    static func path(_ shape: DrawCommand.Drawn) -> Path {
        switch shape {
        case .path(let elements): path(elements)
        case .ellipse(let c, let rx, let ry): Path(ellipseIn: CGRect(x: c.x - rx, y: c.y - ry, width: 2 * rx, height: 2 * ry))
        case .line(let from, let to): path([.move(from), .line(to)])
        case .rect(let rect, let radius): Path(roundedRect: rect, cornerRadius: radius, style: .circular)
        }
    }

    private func colour(_ name: String) -> Color { art.colour(name, scheme, contrast) }

    /// Lay out shapes in points because small corners would flatten in frame units.
    /// Opacity is set outside drawLayer so the group composites once instead of darkening overlaps.
    private func paint(_ command: DrawCommand, in context: inout GraphicsContext, _ space: FrameSpace, _ toFrame: CGAffineTransform) {
        let matrix = command.matrix ?? .identity, points = space.transform
        guard command.opacity > 0, matrix.a * matrix.d - matrix.b * matrix.c != 0 else { return }
        let fill = command.fill.map { shading($0, points, space.scale) }
        let draw = { (context: inout GraphicsContext) in
            // Strokes, clip and gradient must scale with the layer.
            context.concatenate(toFrame.concatenating(matrix).concatenating(points))
            if let clip = command.clip { context.clip(to: Self.path(clip).applying(points)) }
            for shape in command.shapes {
                let outline = Self.path(shape).applying(points)
                if let fill, !shape.isLine { context.fill(outline, with: fill) }
                if let stroke = command.stroke {
                    context.stroke(command.trim < 1 ? outline.trimmedPath(from: 0, to: command.trim) : outline, with: .color(colour(stroke.colour)),
                                   style: Self.style(round: stroke.round, width: stroke.width * space.scale, miterLimit: art.miterLimit))
                }
            }
        }
        if command.opacity < 1 {
            var outer = context
            outer.opacity = command.opacity
            outer.drawLayer { group in draw(&group) }
        } else {
            var group = context
            draw(&group)
        }
    }

    private func shading(_ fill: FigureScene.Fill, _ points: CGAffineTransform, _ scale: CGFloat) -> GraphicsContext.Shading {
        let gradient = Gradient(stops: fill.stops.map { .init(color: colour($0.colour).opacity($0.opacity ?? 1), location: $0.at) })
        switch fill {
        case .colour(let name): return .color(colour(name))
        case .linear(let from, let to, _): return .linearGradient(gradient, startPoint: from.cg.applying(points), endPoint: to.cg.applying(points))
        case .radial(let center, let radius, _):
            return .radialGradient(gradient, center: center.cg.applying(points), startRadius: 0, endRadius: radius * scale)
        }
    }
}

private extension DrawCommand.Drawn {
    /// A line is stroked only: the format gives it no fill.
    var isLine: Bool { if case .line = self { true } else { false } }
}
