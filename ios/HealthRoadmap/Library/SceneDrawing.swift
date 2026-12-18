import SwiftUI

/// A drawing health-core serves as data (`libraryFigureJson`, US-77 AC37): its scene and the colours the scene names,
/// in light, dark and Increase Contrast, with the line weight, the thinnest line and the miter limit. Nil when the answer
/// does not read, names a colour the palette lacks, or sends a weight of 0 or less, a negative thinnest line or a miter
/// limit of 0 or less: the app then draws no drawing, and every word stays.
struct SceneArt: Equatable, Sendable {
    let scene: FigureScene
    let contrastWeight: Double
    let minimumStroke: Double
    /// The format's miter limit for a stroke without round set (health-core palette.ts `miterLimit`, US-77 AC43); nil
    /// from an engine before it, and the stroke then takes the system's default (US-25 AC74's neutral path).
    let miterLimit: Double?
    /// The drawing's and Replay's accessible names (health-core playback.ts `figureLabel`, `replayLabel`, US-77 AC43);
    /// nil from an engine before them, and the app then names nothing itself (`spoken`).
    let label: String?
    let replayLabel: String?
    private let colours: [String: Shades]

    /// A colour in light, dark, increased light and increased dark.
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
        return Color(red: Double(value >> 16 & 0xFF) / 255, green: Double(value >> 8 & 0xFF) / 255, blue: Double(value & 0xFF) / 255)
    }
}

/// A scene drawn at progress `t`, 0 to 1: `SceneCommands` resolves each layer, and this paints what it gives by the
/// format's paint rules (scene.ts), as the web's FigureFrame does: each layer one group under its opacity, its
/// transform and its own clip, each shape filled then stroked; a round stroke has round caps and joins, any other butt
/// caps and miter joins at the scene's miter limit (the system's default without one); a trim draws that much of the shape; a gradient stop carries its opacity.
struct SceneDrawing: View {
    let art: SceneArt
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

    /// A stroke's style: its width in points, its caps and joins by the paint rules, at the scene's miter limit, or the
    /// system's default when the answer sends none.
    static func style(round: Bool, width: CGFloat, miterLimit: Double?) -> StrokeStyle {
        StrokeStyle(lineWidth: width, lineCap: round ? .round : .butt, lineJoin: round ? .round : .miter,
                    miterLimit: miterLimit.map { CGFloat($0) } ?? StrokeStyle().miterLimit)
    }

    /// A resolved path, in the units its elements are in.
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

    /// Each layer is drawn under its own transform, as an SVG group is, so its strokes, clip and gradient scale with it.
    /// Its shapes are laid out in points and the context takes the layer's matrix carried into points: curves stay
    /// smooth at any size (in frame units a small corner would be flattened). A layer flattened by a scale of 0 draws
    /// nothing.
    /// The layer's opacity is set on the context its group is drawn into, so the group composites once at that opacity;
    /// set inside the group it would apply to each shape and stroke, and overlaps would darken.
    private func paint(_ command: DrawCommand, in context: inout GraphicsContext, _ space: FrameSpace, _ toFrame: CGAffineTransform) {
        let matrix = command.matrix ?? .identity, points = space.transform
        guard command.opacity > 0, matrix.a * matrix.d - matrix.b * matrix.c != 0 else { return }
        let fill = command.fill.map { shading($0, points, space.scale) }
        let draw = { (context: inout GraphicsContext) in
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
