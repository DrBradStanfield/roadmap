import SwiftUI

/// "Measuring at home", drawn: a person sitting quietly in a chair for a few minutes, an automated cuff wrapping the
/// upper arm snugly, its tube to the monitor on the table, and the monitor's screen lighting up. The screen shows bars,
/// never a number, and nothing is marked good or bad. A plain seated pose, side on. Frame units: 1.6 wide, 1 tall.
enum BloodPressureGeometry {
    static let floor = 0.92
    /// The shoulder and the elbow, resting on the table: the cuff goes on the upper arm between them.
    static let shoulder = CGPoint(x: 0.455, y: 0.33)
    static let elbow = CGPoint(x: 0.61, y: 0.455)
    static let hand = CGPoint(x: 0.85, y: 0.455)
    /// The cuff runs this part of the way from shoulder to elbow: on the upper arm, clear of the elbow.
    static let cuffFrom = 0.22
    static let cuffTo = 0.72
    static let tableTop = 0.48
    static let monitor = CGRect(x: 0.98, y: 0.335, width: 0.22, height: 0.145)
    /// The small dial for "a few minutes".
    static let dial = CGPoint(x: 1.38, y: 0.2)
}

/// One frame of the play: the person settles, the few minutes pass on the dial, the cuff wraps and snugs, the tube
/// runs to the monitor, the screen lights; each 0 to 1.
struct BloodPressureFrame: Equatable, Sendable {
    var settle, minutes, cuff, tube, screen: Double

    /// The frame at progress `t`, 0 to 1. About 4.5 s.
    static func at(_ t: Double) -> BloodPressureFrame {
        let ease = FigurePlayback.ease
        return BloodPressureFrame(settle: ease(t, 0, 0.2), minutes: ease(t, 0.12, 0.45), cuff: ease(t, 0.45, 0.66),
                                  tube: ease(t, 0.64, 0.76), screen: ease(t, 0.76, 1))
    }
}

struct BloodPressureDrawing: View {
    let frame: BloodPressureFrame
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let ink = FigureInk(scheme, contrast)
            let space = FrameSpace(size: size)
            let g = BloodPressureGeometry.self
            let edge = space.line(0.008, ink)
            let thin = StrokeStyle(lineWidth: space.line(0.004, ink), lineCap: .round)
            // Sitting down: the body lowers into the chair at the start.
            let drop = CGAffineTransform(translationX: 0, y: -0.03 * (1 - frame.settle))

            var floor = Path()
            floor.move(to: CGPoint(x: 0.18, y: g.floor)); floor.addLine(to: CGPoint(x: 1.42, y: g.floor))
            context.stroke(floor.applying(space.transform), with: .color(ink.rule.opacity(0.4)), style: StrokeStyle(lineWidth: space.line(0.005, ink), lineCap: .round))

            // The chair, then the person on it, then the table over the knees, then the arm resting on the table.
            let chair = Self.chair.map { $0.applying(space.transform) }
            for part in chair { context.fill(part, with: .color(ink.object)); context.stroke(part, with: .color(ink.objectEdge), style: thin) }
            Self.outlined(Self.body.map { $0.applying(drop).applying(space.transform) }, ink, edge, &context)
            let table = Self.table.map { $0.applying(space.transform) }
            for part in table { context.fill(part, with: .color(ink.object)); context.stroke(part, with: .color(ink.objectEdge), style: thin) }
            Self.outlined(Self.arm.map { $0.applying(space.transform) }, ink, edge, &context)

            // The cuff: wraps the upper arm from the shoulder end, then snugs.
            if frame.cuff > 0 {
                let a = Path.between(g.shoulder, g.elbow, g.cuffFrom)
                let b = Path.between(a, Path.between(g.shoulder, g.elbow, g.cuffTo), frame.cuff)
                let cuff = Path.limb(a, b, width: 0.085 - 0.01 * frame.cuff).applying(space.transform)
                context.fill(cuff, with: .linearGradient(Gradient(colors: [ink.tapeDark, ink.tape, ink.tapeLight]),
                                                         startPoint: space.point(a.x - 0.04, a.y), endPoint: space.point(a.x + 0.04, a.y)))
            }

            // The tube from the cuff to the monitor, drawn along.
            if frame.tube > 0 {
                var tube = Path()
                let from = Path.between(g.shoulder, g.elbow, (g.cuffFrom + g.cuffTo) / 2)
                tube.move(to: from)
                tube.addQuadCurve(to: CGPoint(x: g.monitor.minX, y: g.monitor.midY + 0.02), control: CGPoint(x: 0.78, y: 0.33))
                context.stroke(tube.applying(space.transform).trimmedPath(from: 0, to: frame.tube), with: .color(ink.objectEdge),
                               style: StrokeStyle(lineWidth: space.line(0.007, ink), lineCap: .round))
            }

            // The monitor on the table; its screen lights three bars in turn. No number, ever.
            let body = Path(roundedRect: g.monitor, cornerRadius: 0.022).applying(space.transform)
            context.fill(body, with: .color(ink.object))
            context.stroke(body, with: .color(ink.objectEdge), style: thin)
            let screenRect = g.monitor.insetBy(dx: 0.022, dy: 0.022)
            context.fill(Path(roundedRect: screenRect, cornerRadius: 0.01).applying(space.transform), with: .color(ink.screen))
            for (i, width) in [0.11, 0.08, 0.05].enumerated() {
                let lit = FigurePlayback.ease(frame.screen, Double(i) * 0.25, Double(i) * 0.25 + 0.5)
                guard lit > 0 else { continue }
                let bar = CGRect(x: screenRect.minX + 0.018, y: screenRect.minY + 0.016 + Double(i) * 0.028, width: width * lit, height: 0.014)
                context.fill(Path(roundedRect: bar, cornerRadius: 0.007).applying(space.transform), with: .color(ink.tape))
            }

            // A few minutes, quietly: a small dial whose hand sweeps round once, no numbers on it.
            let dial = CGRect(x: g.dial.x - 0.065, y: g.dial.y - 0.065, width: 0.13, height: 0.13)
            context.stroke(Path(ellipseIn: dial).applying(space.transform), with: .color(ink.rule.opacity(0.6)), style: thin)
            if frame.minutes > 0 {
                var sweep = Path()
                sweep.move(to: g.dial)
                sweep.addArc(center: g.dial, radius: 0.052, startAngle: .degrees(-90), endAngle: .degrees(-90 + 360 * frame.minutes), clockwise: false)
                sweep.closeSubpath()
                context.fill(sweep.applying(space.transform), with: .color(ink.marker.opacity(0.22)))
                var hand = Path()
                let angle = (-90 + 360 * frame.minutes) * .pi / 180
                hand.move(to: g.dial); hand.addLine(to: CGPoint(x: g.dial.x + 0.05 * cos(angle), y: g.dial.y + 0.05 * sin(angle)))
                context.stroke(hand.applying(space.transform), with: .color(ink.marker), style: StrokeStyle(lineWidth: space.line(0.006, ink), lineCap: .round))
            }
        }
        .accessibilityHidden(true)
    }

    /// Fills shapes as one: every edge first, then every fill, so overlaps show no inner lines.
    private static func outlined(_ parts: [Path], _ ink: FigureInk, _ edge: CGFloat, _ context: inout GraphicsContext) {
        for part in parts { context.stroke(part, with: .color(ink.edge), lineWidth: edge) }
        for part in parts { context.fill(part, with: .color(ink.body)) }
    }

    /// The seated body, side on, facing the table: head, neck, torso, thigh on the seat, shin, foot flat.
    static let body: [Path] = [
        Path(ellipseIn: CGRect(x: 0.38, y: 0.12, width: 0.13, height: 0.14)),
        .limb(CGPoint(x: 0.445, y: 0.25), CGPoint(x: 0.445, y: 0.3), width: 0.05),
        .limb(CGPoint(x: 0.44, y: 0.34), CGPoint(x: 0.43, y: 0.55), width: 0.14),
        .limb(CGPoint(x: 0.43, y: 0.565), CGPoint(x: 0.66, y: 0.565), width: 0.085),
        .limb(CGPoint(x: 0.665, y: 0.575), CGPoint(x: 0.665, y: 0.87), width: 0.062),
        Path(roundedRect: CGRect(x: 0.64, y: 0.87, width: 0.12, height: 0.045), cornerRadius: 0.022),
    ]

    /// The near arm: upper arm down from the shoulder, forearm resting along the table, the hand.
    static let arm: [Path] = {
        let g = BloodPressureGeometry.self
        return [.limb(g.shoulder, g.elbow, width: 0.06), .limb(g.elbow, g.hand, width: 0.05),
                Path(ellipseIn: CGRect(x: g.hand.x - 0.02, y: g.hand.y - 0.028, width: 0.06, height: 0.05))]
    }()

    /// A plain chair: its back, its seat, two legs.
    static let chair: [Path] = [
        Path(roundedRect: CGRect(x: 0.335, y: 0.26, width: 0.035, height: 0.39), cornerRadius: 0.017),
        Path(roundedRect: CGRect(x: 0.335, y: 0.605, width: 0.31, height: 0.035), cornerRadius: 0.017),
        Path(roundedRect: CGRect(x: 0.35, y: 0.63, width: 0.025, height: BloodPressureGeometry.floor - 0.63), cornerRadius: 0.012),
        Path(roundedRect: CGRect(x: 0.6, y: 0.63, width: 0.025, height: BloodPressureGeometry.floor - 0.63), cornerRadius: 0.012),
    ]

    /// The table: its top, at elbow height, and a leg.
    static let table: [Path] = [
        Path(roundedRect: CGRect(x: 0.58, y: BloodPressureGeometry.tableTop, width: 0.72, height: 0.032), cornerRadius: 0.016),
        Path(roundedRect: CGRect(x: 1.2, y: BloodPressureGeometry.tableTop + 0.03, width: 0.03, height: BloodPressureGeometry.floor - BloodPressureGeometry.tableTop - 0.03),
             cornerRadius: 0.015),
    ]
}
