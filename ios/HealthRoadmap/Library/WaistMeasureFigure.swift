import SwiftUI

/// "Measuring your waist", drawn: a calm front torso from under the chest to the top of the thighs, arms at the frame's
/// edges; the bottom of the rib cage and the two hip crests; soft markers on them and a guide to the halfway point; a
/// tape that travels round the body, level, just above the belly button; a small breath in and out; the tape settles.
/// Frame units: 1.6 wide, 1 tall, y down (`FrameSpace`). It reads no record.
enum WaistGeometry {
    /// The body's centre line.
    static let centre = 0.8
    /// The bottom of the ribs, at the sides, and where its marker sits.
    static let ribBottom = 0.33
    static let ribMarkerX = 0.46
    /// The top of the hip crests, and where its marker sits.
    static let hipTop = 0.62
    static let hipMarkerX = 0.429
    /// Midway between them: where the tape goes.
    static let midpoint = (ribBottom + hipTop) / 2
    /// The belly button: its centre, half-width and half-height. The tape sits just above it, never across it.
    static let navel = CGPoint(x: centre, y: 0.585)
    static let navelHalfWidth = 0.013
    static let navelHalfHeight = 0.019
    /// The tape's half-height, and how far its front bows down (a level ring seen from a little above).
    static let tapeHalfHeight = 0.026
    static let tapeBow = 0.032
    /// The body's half-width at the waist, at rest.
    static let waistHalfWidth = 0.454
    /// How far the tape stands off the body before it settles snug.
    static let tapeSlack = 0.012
    /// A breath in: how far the tape lifts and how much the body widens; both settle back on the breath out.
    static let breathLift = 0.006
    static let breathWidening = 0.025

    /// The body's right edge, top to bottom (half-width from the centre line, y): natural proportions, the hips a
    /// little wider than the waist. The left edge mirrors it.
    static let profile: [(Double, Double)] = [
        (0.516, -0.08), (0.528, 0.12), (0.498, 0.33), (0.454, 0.475), (0.486, 0.64), (0.542, 0.82), (0.534, 1.08),
    ]
    /// The right arm's inner and outer edges, top to bottom, running off the frame's side.
    static let armInner: [(Double, Double)] = [(0.575, -0.08), (0.568, 0.25), (0.582, 0.55), (0.602, 0.85), (0.612, 1.08)]
    static let armOuter: [(Double, Double)] = [(0.85, -0.08), (0.835, 0.25), (0.82, 0.55), (0.83, 0.85), (0.84, 1.08)]
}

/// One frame of the measuring play: how far each part has come, 0 to 1 (breath rises and falls back to 0).
struct WaistMeasureFrame: Equatable, Sendable {
    var ribs, hips, markers, guide, tape, markersOut, breath, read: Double

    /// The frame at progress `t`, 0 to 1. Three segments, one per step (`LibraryFigure.segmentEnds`): the landmarks
    /// and their markers; the halfway guide and the tape travelling round; the breath in and out, the tape settling.
    static func at(_ t: Double) -> WaistMeasureFrame {
        let ease = FigurePlayback.ease
        return WaistMeasureFrame(
            ribs: ease(t, 0.02, 0.16), hips: ease(t, 0.08, 0.22), markers: ease(t, 0.18, 0.28),
            guide: ease(t, 0.32, 0.42), tape: ease(t, 0.42, 0.70), markersOut: ease(t, 0.74, 0.86),
            breath: ease(t, 0.74, 0.83) - ease(t, 0.83, 0.95), read: ease(t, 0.92, 1)
        )
    }

    /// The tape ring's centre line: the midpoint, lifted a little on the breath in.
    var tapeCentre: Double { WaistGeometry.midpoint - WaistGeometry.breathLift * breath }
    /// The body's horizontal scale: 1 at rest, a little wider on the breath in.
    var bodyScale: Double { 1 + WaistGeometry.breathWidening * breath }
    /// The ring's half-width: round the waist with a little slack, snug once read.
    var tapeRadius: Double { WaistGeometry.waistHalfWidth * bodyScale + WaistGeometry.tapeSlack * (1 - 0.6 * read) }
    /// How far round the body the tape has travelled, as the angle covered from the front centre (radians).
    var tapeSweep: Double { 2 * .pi * tape }

    /// A point on the tape ring at angle `phi` (0 is the right side, π/2 the front centre, its lowest point).
    func tapePoint(_ phi: Double) -> CGPoint {
        CGPoint(x: WaistGeometry.centre + tapeRadius * cos(phi), y: tapeCentre + WaistGeometry.tapeBow * sin(phi))
    }

    /// The tape's lowest edge: the front centre's bottom edge.
    var tapeLowestEdge: Double { tapePoint(.pi / 2).y + WaistGeometry.tapeHalfHeight }
}

/// The torso drawing for one frame, scaled to the space it is given.
struct WaistMeasureDrawing: View {
    let frame: WaistMeasureFrame
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let ink = FigureInk(scheme, contrast)
            let space = FrameSpace(size: size)
            let g = WaistGeometry.self
            let widen = CGAffineTransform(translationX: g.centre, y: 0).scaledBy(x: frame.bodyScale, y: 1).translatedBy(x: -g.centre, y: 0)
            let torso = Self.torso.applying(widen).applying(space.transform)
            let (left, right) = (space.point(g.centre - 0.9, 0).x, space.point(g.centre + 0.9, 0).x)

            // Behind: the tape where it passes round the back, peeking out at the sides.
            let (front, back) = Self.tapeRuns(frame)
            for run in back { context.fill(Self.ribbon(run, frame, space), with: .color(ink.tapeDark)) }

            // The arms at the frame's edges, then the body, lit in the middle and shaded at the sides.
            for (arm, side) in zip(Self.arms, [-1.0, 1.0]) {
                let path = arm.applying(widen).applying(space.transform)
                // Rounded like an arm: lit down its middle, shaded at both edges.
                context.fill(path, with: .linearGradient(Gradient(colors: [ink.arm, ink.body, ink.arm]),
                                                         startPoint: space.point(g.centre + side * 0.57, 0), endPoint: space.point(g.centre + side * 0.86, 0)))
                context.stroke(path, with: .color(ink.edge), lineWidth: space.line(0.004, ink))
            }
            context.fill(torso, with: .linearGradient(Gradient(stops: [
                .init(color: ink.bodySide, location: 0.2), .init(color: ink.body, location: 0.4),
                .init(color: ink.body, location: 0.6), .init(color: ink.bodySide, location: 0.8),
            ]), startPoint: CGPoint(x: left, y: 0), endPoint: CGPoint(x: right, y: 0)))

            // The rib cage, lightly shaded down to its lower edge, and the hip crests.
            var inside = context
            inside.clip(to: torso)
            inside.opacity = frame.ribs
            inside.fill(Self.ribCage.applying(space.transform), with: .linearGradient(
                Gradient(colors: [ink.edge.opacity(0), ink.edge.opacity(0.22)]),
                startPoint: space.point(0, 0), endPoint: space.point(0, g.ribBottom)))
            let landmark = StrokeStyle(lineWidth: space.line(0.0045, ink), lineCap: .round)
            context.stroke(Self.ribMargin.applying(space.transform).trimmedPath(from: 0, to: frame.ribs), with: .color(ink.landmark), style: landmark)
            context.stroke(Self.hipCrests.applying(space.transform).trimmedPath(from: 0, to: frame.hips), with: .color(ink.landmark), style: landmark)
            var thighs = context
            thighs.opacity = 0.45
            thighs.stroke(Self.thighs.applying(space.transform), with: .color(ink.landmark), style: landmark)
            context.stroke(torso, with: .color(ink.edge), lineWidth: space.line(0.004, ink))

            // The belly button: a small natural mark.
            let navel = CGRect(x: g.navel.x - g.navelHalfWidth, y: g.navel.y - g.navelHalfHeight, width: g.navelHalfWidth * 2, height: g.navelHalfHeight * 2)
            context.fill(Path(ellipseIn: navel).applying(space.transform), with: .color(ink.landmark.opacity(0.8)))

            Self.drawMarkers(frame, ink, space, &context)

            // In front: the tape across the body, darker where it turns round the sides, its ticks and its end tab.
            let shade = Gradient(stops: [
                .init(color: ink.tapeDark, location: 0), .init(color: ink.tape, location: 0.16), .init(color: ink.tapeLight, location: 0.5),
                .init(color: ink.tape, location: 0.84), .init(color: ink.tapeDark, location: 1),
            ])
            let across = (space.point(g.centre - frame.tapeRadius, 0), space.point(g.centre + frame.tapeRadius, 0))
            for run in front {
                context.fill(Self.ribbon(run, frame, space), with: .linearGradient(shade, startPoint: across.0, endPoint: across.1))
                context.stroke(Self.ticks(run, frame).applying(space.transform), with: .color(ink.tick.opacity(0.8)), lineWidth: space.line(0.0028, ink))
            }
            let end = Double.pi / 2 - frame.tapeSweep
            if frame.tape > 0, sin(end) > 0.12 {
                let at = frame.tapePoint(end)
                let tab = CGRect(x: at.x - 0.013, y: at.y - g.tapeHalfHeight - 0.009, width: 0.026, height: g.tapeHalfHeight * 2 + 0.018)
                context.fill(Path(roundedRect: tab, cornerRadius: 0.006).applying(space.transform), with: .color(ink.tab))
            }
        }
        .accessibilityHidden(true)
    }

    /// The markers on the landmarks and the guide to the halfway point between them, on both sides; they fade once
    /// the tape is on.
    private static func drawMarkers(_ frame: WaistMeasureFrame, _ ink: FigureInk, _ space: FrameSpace, _ context: inout GraphicsContext) {
        let g = WaistGeometry.self
        let shown = frame.markers * (1 - frame.markersOut), guide = frame.guide * (1 - frame.markersOut)
        guard shown > 0 else { return }
        for side in [-1.0, 1.0] {
            let rib = CGPoint(x: g.centre + side * g.ribMarkerX, y: g.ribBottom), hip = CGPoint(x: g.centre + side * g.hipMarkerX, y: g.hipTop)
            let half = CGPoint(x: (rib.x + hip.x) / 2, y: g.midpoint)
            var layer = context
            if guide > 0 {
                layer.opacity = guide
                var line = Path()
                line.move(to: rib); line.addLine(to: hip)
                layer.stroke(line.applying(space.transform), with: .color(ink.marker.opacity(0.35)), style: StrokeStyle(lineWidth: space.line(0.006, ink), lineCap: .round))
                var tick = Path()
                tick.move(to: CGPoint(x: half.x - 0.032, y: half.y)); tick.addLine(to: CGPoint(x: half.x + 0.032, y: half.y))
                layer.stroke(tick.applying(space.transform), with: .color(ink.marker), style: StrokeStyle(lineWidth: space.line(0.009, ink), lineCap: .round))
            }
            layer.opacity = shown
            for point in [rib, hip] {
                layer.fill(Path(ellipseIn: CGRect(x: point.x - 0.036, y: point.y - 0.036, width: 0.072, height: 0.072)).applying(space.transform), with: .color(ink.marker.opacity(0.16)))
                layer.fill(Path(ellipseIn: CGRect(x: point.x - 0.014, y: point.y - 0.014, width: 0.028, height: 0.028)).applying(space.transform), with: .color(ink.marker))
            }
        }
    }

    /// The angles the tape covers, from the front centre round the right side, the back and the left side, split
    /// into runs in front of the body and behind it.
    nonisolated static func tapeRuns(_ frame: WaistMeasureFrame) -> (front: [[Double]], back: [[Double]]) {
        guard frame.tape > 0 else { return ([], []) }
        let steps = max(2, Int(120 * frame.tape))
        var front: [[Double]] = [], back: [[Double]] = []
        var run: [Double] = [], inFront = true
        for i in 0...steps {
            let phi = .pi / 2 - frame.tapeSweep * Double(i) / Double(steps)
            let facing = sin(phi) >= 0
            if facing != inFront, !run.isEmpty {
                run.append(phi)
                if inFront { front.append(run) } else { back.append(run) }
                run = [phi]
                inFront = facing
            } else {
                run.append(phi)
            }
        }
        if run.count > 1 { if inFront { front.append(run) } else { back.append(run) } }
        return (front, back)
    }

    /// A run of the tape as a band of constant height following the ring.
    static func ribbon(_ run: [Double], _ frame: WaistMeasureFrame, _ space: FrameSpace) -> Path {
        let h = WaistGeometry.tapeHalfHeight
        var p = Path()
        let points = run.map(frame.tapePoint)
        p.addLines(points.map { CGPoint(x: $0.x, y: $0.y - h) })
        for point in points.reversed() { p.addLine(to: CGPoint(x: point.x, y: point.y + h)) }
        p.closeSubpath()
        return p.applying(space.transform)
    }

    /// Ticks along the top edge of a front run, closer together where the tape turns away round the sides.
    static func ticks(_ run: [Double], _ frame: WaistMeasureFrame) -> Path {
        guard let first = run.first, let last = run.last else { return Path() }
        let step = 2 * Double.pi / 90
        var p = Path()
        var k = (first / step).rounded(.down)
        while k * step > last {
            let phi = k * step
            if abs(cos(phi)) < 0.93 {
                let top = frame.tapePoint(phi)
                let long = Int(k).isMultiple(of: 5)
                p.move(to: CGPoint(x: top.x, y: top.y - WaistGeometry.tapeHalfHeight))
                p.addLine(to: CGPoint(x: top.x, y: top.y - WaistGeometry.tapeHalfHeight + (long ? 0.02 : 0.011)))
            }
            k -= 1
        }
        return p
    }

    private static func points(_ pairs: [(Double, Double)], side: Double) -> [CGPoint] {
        pairs.map { CGPoint(x: WaistGeometry.centre + side * $0.0, y: $0.1) }
    }

    /// The torso, cropped above and below by the frame.
    static let torso: Path = {
        var p = Path()
        p.addSmoothCurve(through: points(WaistGeometry.profile, side: 1), move: true)
        p.addSmoothCurve(through: points(WaistGeometry.profile, side: -1).reversed(), move: false)
        p.closeSubpath()
        return p
    }()

    /// Both arms, hanging at the sides and running off the frame.
    static let arms: [Path] = [-1.0, 1.0].map { side in
        var p = Path()
        p.addSmoothCurve(through: points(WaistGeometry.armInner, side: side), move: true)
        p.addSmoothCurve(through: points(WaistGeometry.armOuter, side: side).reversed(), move: false)
        p.closeSubpath()
        return p
    }

    /// The bottom of the rib cage: two shallow curves from the sides meeting at the breastbone.
    static let ribMargin: Path = {
        let g = WaistGeometry.self
        var p = Path()
        p.move(to: CGPoint(x: g.centre - g.ribMarkerX, y: g.ribBottom))
        p.addQuadCurve(to: CGPoint(x: g.centre, y: 0.15), control: CGPoint(x: g.centre - 0.24, y: 0.31))
        p.addQuadCurve(to: CGPoint(x: g.centre + g.ribMarkerX, y: g.ribBottom), control: CGPoint(x: g.centre + 0.24, y: 0.31))
        return p
    }()

    /// The rib cage's area above that edge, for its light shading.
    static let ribCage: Path = {
        let g = WaistGeometry.self
        var p = Path()
        p.move(to: CGPoint(x: g.centre - 0.7, y: -0.1))
        p.addLine(to: CGPoint(x: g.centre + 0.7, y: -0.1))
        p.addLine(to: CGPoint(x: g.centre + 0.7, y: g.ribBottom))
        p.addLine(to: CGPoint(x: g.centre + g.ribMarkerX, y: g.ribBottom))
        p.addQuadCurve(to: CGPoint(x: g.centre, y: 0.15), control: CGPoint(x: g.centre + 0.24, y: 0.31))
        p.addQuadCurve(to: CGPoint(x: g.centre - g.ribMarkerX, y: g.ribBottom), control: CGPoint(x: g.centre - 0.24, y: 0.31))
        p.addLine(to: CGPoint(x: g.centre - 0.7, y: g.ribBottom))
        p.closeSubpath()
        return p
    }()

    /// The two hip crests: soft arcs whose tops are at `hipTop` (a quadratic's middle is a quarter of each end plus
    /// half the control: ends at 0.70 and 0.69, control 0.545, crest 0.62).
    static let hipCrests: Path = {
        let c = WaistGeometry.centre
        var p = Path()
        p.move(to: CGPoint(x: c - 0.515, y: 0.70))
        p.addQuadCurve(to: CGPoint(x: c - 0.32, y: 0.69), control: CGPoint(x: c - 0.44, y: 0.545))
        p.move(to: CGPoint(x: c + 0.515, y: 0.70))
        p.addQuadCurve(to: CGPoint(x: c + 0.32, y: 0.69), control: CGPoint(x: c + 0.44, y: 0.545))
        return p
    }()

    /// Where the thighs begin, faint.
    static let thighs: Path = {
        let c = WaistGeometry.centre
        var p = Path()
        p.move(to: CGPoint(x: c - 0.52, y: 0.87))
        p.addQuadCurve(to: CGPoint(x: c - 0.07, y: 1.08), control: CGPoint(x: c - 0.26, y: 0.94))
        p.move(to: CGPoint(x: c + 0.52, y: 0.87))
        p.addQuadCurve(to: CGPoint(x: c + 0.07, y: 1.08), control: CGPoint(x: c + 0.26, y: 0.94))
        return p
    }()
}
