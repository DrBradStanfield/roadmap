import SwiftUI

/// A drawing health-core serves as data (`libraryFigureJson`, US-77 AC37): its scene and the colours the scene names,
/// in light, dark and Increase Contrast, with the line weight and the thinnest line. Nil when the answer does not read,
/// or names a colour the palette lacks: the app then draws no drawing, and every word stays.
struct FigureArt: Equatable, Sendable {
    let scene: FigureScene
    let contrastWeight: Double
    let minimumStroke: Double
    private let colours: [String: Shades]

    /// A colour in light, dark, increased light and increased dark.
    struct Shades: Equatable, Sendable {
        let light, dark, strongLight, strongDark: Color
    }

    init?(_ answer: LibraryFigureArt?) {
        guard let answer, let data = try? JSONEncoder().encode(answer.scene),
              let scene = try? JSONDecoder().decode(FigureScene.self, from: data) else { return nil }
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

/// A scene drawn at progress `t`, 0 to 1, layer by layer in its order, the way the web's FigureFrame draws it: each
/// layer as one group (its opacity over the whole group), clipped by its clip, every shape filled then stroked; a line
/// with no length draws nothing; a stroke's trim draws that much of each shape from its start.
struct SceneDrawing: View {
    let art: FigureArt
    let t: Double
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let space = FrameSpace(size: size, aspect: art.scene.aspect)
            for layer in art.scene.layers { draw(layer, in: &context, space) }
        }
        .accessibilityHidden(true)
    }

    private func colour(_ name: String) -> Color { art.colour(name, scheme, contrast) }

    private func draw(_ layer: FigureScene.Layer, in context: inout GraphicsContext, _ space: FrameSpace) {
        let opacity = layer.opacity?.at(t) ?? 1
        guard opacity > 0 else { return }
        let paint = { (context: inout GraphicsContext) in
            if let clip = layer.clip { context.clip(to: path(clip).applying(space.transform)) }
            let trim = layer.stroke?.trim?.at(t) ?? 1
            for shape in layer.shapes {
                guard let outline = path(shape)?.applying(space.transform) else { continue }
                if let fill = layer.fill, !shape.isLine { context.fill(outline, with: shading(fill, space)) }
                if let stroke = layer.stroke, trim > 0 {
                    let weight = contrast == .increased ? art.contrastWeight : 1
                    let width = max(art.minimumStroke, stroke.width * space.scale) * weight
                    context.stroke(trim < 1 ? outline.trimmedPath(from: 0, to: trim) : outline, with: .color(colour(stroke.colour)),
                                   style: StrokeStyle(lineWidth: width, lineCap: stroke.round ? .round : .butt))
                }
            }
        }
        if opacity < 1 {
            context.drawLayer { layerContext in
                layerContext.opacity = opacity
                paint(&layerContext)
            }
        } else {
            var group = context
            paint(&group)
        }
    }

    private func shading(_ fill: FigureScene.Fill, _ space: FrameSpace) -> GraphicsContext.Shading {
        switch fill {
        case .colour(let name): .color(colour(name))
        case .gradient(let from, let to, let stops):
            .linearGradient(Gradient(stops: stops.map { .init(color: colour($0.colour), location: $0.at) }),
                            startPoint: space.point(from.x, from.y), endPoint: space.point(to.x, to.y))
        }
    }

    private func path(_ shape: FigureScene.Shape) -> Path? {
        switch shape {
        case .path(let outline): return path(outline)
        case .ellipse(let center, let rx, let ry):
            let c = center.at(t)
            return Path(ellipseIn: CGRect(x: c.x - rx, y: c.y - ry, width: 2 * rx, height: 2 * ry))
        case .line(let from, let to):
            let a = from.at(t), b = to.at(t)
            guard a != b else { return nil }
            var p = Path()
            p.move(to: a.cg)
            p.addLine(to: b.cg)
            return p
        }
    }

    private func path(_ outline: FigureScene.Outline) -> Path {
        var p = Path()
        p.move(to: outline.start.at(t).cg)
        for segment in outline.segments {
            switch segment {
            case .line(let to): p.addLine(to: to.at(t).cg)
            case .quad(let control, let to): p.addQuadCurve(to: to.at(t).cg, control: control.at(t).cg)
            case .cubic(let first, let second, let to): p.addCurve(to: to.at(t).cg, control1: first.at(t).cg, control2: second.at(t).cg)
            }
        }
        if outline.closed { p.closeSubpath() }
        return p
    }
}

private extension FigureScene.Shape {
    /// A line is stroked only: the format gives it no fill.
    var isLine: Bool { if case .line = self { true } else { false } }
}

private extension FigurePoint {
    var cg: CGPoint { CGPoint(x: x, y: y) }
}

extension View {
    /// A scene's ground: the plan cards' rounded shape, its palette's faint wash of the accent from the top.
    func figureGround(_ art: FigureArt) -> some View { modifier(SceneGround(art: art)) }
}

private struct SceneGround: ViewModifier {
    let art: FigureArt
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    func body(content: Content) -> some View {
        content
            .background(LinearGradient(colors: [art.colour("groundTop", scheme, contrast), art.colour("groundBottom", scheme, contrast)],
                                       startPoint: .top, endPoint: .bottom))
            .clipShape(RoundedRectangle.cardShape)
    }
}
