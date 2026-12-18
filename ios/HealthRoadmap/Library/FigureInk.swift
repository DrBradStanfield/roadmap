import SwiftUI

/// The library drawings' colours, for light and dark mode and Increase Contrast: a warm neutral body with a slightly
/// darker edge, quiet landmarks, the brand teal-green tape (the accent's own two values, AccentColor.colorset), and a
/// ground washed faintly with the accent. Fixed values rather than system colours, so a drawing looks the same
/// wherever it is drawn, and a preview or a still exported from it matches the phone.
struct FigureInk {
    let groundTop, groundBottom: Color
    /// The body: its lit middle, its sides, its edge, and the arms beside it.
    let body, bodySide, edge, arm: Color
    /// Rib margin, hip crests, navel.
    let landmark: Color
    /// The tape: its face, its lit middle, where it turns round the sides and behind, its ticks and its end tab.
    let tape, tapeLight, tapeDark, tick, tab: Color
    /// The soft markers on the landmarks and the halfway guide.
    let marker: Color
    /// The height bracket and the ground line.
    let rule: Color
    /// Furniture and devices (a chair, a table, a monitor): their fill, edge and screen.
    let object, objectEdge, screen: Color
    /// Line widths grow by this much under Increase Contrast.
    let weight: CGFloat

    init(_ scheme: ColorScheme, _ contrast: ColorSchemeContrast) {
        let strong = contrast == .increased
        let rgb = Self.rgb
        weight = strong ? 1.4 : 1
        if scheme == .dark {
            groundTop = rgb(0x172620); groundBottom = rgb(0x1C1C1E)
            body = rgb(0x5E5047); bodySide = rgb(0x4B3F37); edge = rgb(strong ? 0xB39C8B : 0x85715F); arm = rgb(0x3F352E)
            landmark = rgb(strong ? 0xC9B4A3 : 0x9C8676)
            tape = rgb(0x33D18F); tapeLight = rgb(0x52D49C); tapeDark = rgb(0x1C7A53); tick = rgb(0x0E2A1D); tab = rgb(0xD1D1D6)
            marker = rgb(0x33D18F); rule = rgb(strong ? 0xD1D1D6 : 0x8E8E93)
            object = rgb(0x3A3A3C); objectEdge = rgb(strong ? 0xAEAEB2 : 0x636366); screen = rgb(0x111113)
        } else {
            groundTop = rgb(0xE6F2EC); groundBottom = rgb(0xF5F6F5)
            body = rgb(0xF3E7DC); bodySide = rgb(0xE6D3C3); edge = rgb(strong ? 0x8C6E58 : 0xC4A792); arm = rgb(0xDCC5B3)
            landmark = rgb(strong ? 0x7A5E4A : 0xB0927C)
            tape = rgb(0x0B7A55); tapeLight = rgb(0x2E9E74); tapeDark = rgb(0x06492F); tick = rgb(0xFFFFFF); tab = rgb(0x3A3A3C)
            marker = rgb(0x0B7A55); rule = rgb(strong ? 0x3A3A3C : 0x8E8E93)
            object = rgb(0xDCD8D3); objectEdge = rgb(strong ? 0x636366 : 0xA9A39C); screen = rgb(0x2C2C2E)
        }
    }

    /// A colour from 0xRRGGBB.
    static func rgb(_ hex: UInt32) -> Color {
        Color(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

/// Frame units to points: a drawing is laid out in a box 1.6 wide and 1 tall (y down), scaled to the space it is given.
struct FrameSpace {
    /// The drawings' frame: 1.6 wide for 1 tall, wider than tall as a phone's reading column is.
    static let aspect: CGFloat = 1.6

    let scale: CGFloat
    let origin: CGPoint

    /// A frame `aspect` wide (a scene's own, or the Swift drawings' 1.6), centred in `size`.
    init(size: CGSize, aspect: CGFloat = Self.aspect) {
        scale = min(size.height, size.width / aspect)
        origin = CGPoint(x: (size.width - scale * aspect) / 2, y: (size.height - scale) / 2)
    }

    func point(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: origin.x + x * scale, y: origin.y + y * scale) }

    var transform: CGAffineTransform {
        CGAffineTransform(translationX: origin.x, y: origin.y).scaledBy(x: scale, y: scale)
    }

    /// A line width given in frame units, never under `minimum` points, times `weight` (heavier under Increase Contrast).
    func line(_ width: Double, minimum: Double, weight: CGFloat) -> CGFloat { max(minimum, width * scale) * weight }

    /// A Swift drawing's line width: never under a point, in `ink`'s weight.
    func line(_ width: Double, _ ink: FigureInk) -> CGFloat { line(width, minimum: 1, weight: ink.weight) }

    /// Smooth 0-to-1 progress of `t` across `start...end`: 0 before, 1 after, eased between. A drawing's phases use it.
    static func ease(_ t: Double, _ start: Double, _ end: Double) -> Double {
        let x = min(max((t - start) / (end - start), 0), 1)
        return x * x * (3 - 2 * x)
    }
}

/// The canvas every library drawing paints on: the colour scheme and contrast read once, the ink and the frame made,
/// hidden from VoiceOver (the stage around it says "Illustration").
struct FigureCanvas: View {
    let paint: (inout GraphicsContext, FrameSpace, FigureInk) -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        let ink = FigureInk(scheme, contrast)
        Canvas { context, size in paint(&context, FrameSpace(size: size), ink) }
            .accessibilityHidden(true)
    }
}

extension GraphicsContext {
    /// Fills shapes as one: every edge first, then every fill, so overlaps show no inner lines.
    mutating func outlined(_ parts: [Path], edge: Color, width: CGFloat, fill: Shading) {
        for part in parts { stroke(part, with: .color(edge), lineWidth: width) }
        for part in parts { self.fill(part, with: fill) }
    }
}

extension FigureInk {
    /// A body lit down its middle and shaded at its sides, from `left` to `right` (points).
    func bodyLight(_ left: CGPoint, _ right: CGPoint) -> GraphicsContext.Shading {
        .linearGradient(Gradient(stops: [.init(color: bodySide, location: 0.2), .init(color: body, location: 0.4),
                                         .init(color: body, location: 0.6), .init(color: bodySide, location: 0.8)]),
                        startPoint: left, endPoint: right)
    }
}

extension Path {
    /// A smooth curve through `points` (Catmull-Rom as cubic Béziers), added to the path from the first point.
    mutating func addSmoothCurve(through points: [CGPoint], move: Bool) {
        guard let first = points.first else { return }
        if move { self.move(to: first) } else { addLine(to: first) }
        for i in 0..<(points.count - 1) {
            let p0 = points[max(i - 1, 0)], p1 = points[i], p2 = points[i + 1], p3 = points[min(i + 2, points.count - 1)]
            let c1 = CGPoint(x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6)
            let c2 = CGPoint(x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6)
            addCurve(to: p2, control1: c1, control2: c2)
        }
    }

    /// The closed shape between two smooth edges, each drawn top to bottom.
    static func band(_ first: [CGPoint], _ second: [CGPoint]) -> Path {
        var p = Path()
        p.addSmoothCurve(through: first, move: true)
        p.addSmoothCurve(through: second.reversed(), move: false)
        p.closeSubpath()
        return p
    }

    /// A body outline from its right edge, top to bottom (half-width from the centre line, y), mirrored for the left.
    static func mirrored(_ right: [(Double, Double)], centre: Double) -> Path {
        band(right.map { CGPoint(x: centre + $0.0, y: $0.1) }, right.map { CGPoint(x: centre - $0.0, y: $0.1) })
    }

    /// A limb: a capsule of `width` from `a` to `b`, its ends rounded.
    static func limb(_ a: CGPoint, _ b: CGPoint, width: Double) -> Path {
        let length = hypot(b.x - a.x, b.y - a.y)
        let rect = CGRect(x: -width / 2, y: -width / 2, width: length + width, height: width)
        let turn = CGAffineTransform(translationX: a.x, y: a.y).rotated(by: atan2(b.y - a.y, b.x - a.x))
        return Path(roundedRect: rect, cornerRadius: width / 2).applying(turn)
    }

    /// The point `f` of the way from `a` to `b`.
    static func between(_ a: CGPoint, _ b: CGPoint, _ f: Double) -> CGPoint {
        CGPoint(x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f)
    }
}
