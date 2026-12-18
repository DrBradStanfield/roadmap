import SwiftUI

/// "What it is" on the cholesterol page, drawn: particles of different sizes drift along an artery; each one that
/// carries ApoB (LDL, VLDL, remnants, Lp(a)) shows a single ApoB mark, and HDL shows none; two particles enter the
/// artery wall and a little plaque begins; then each mark is counted once, in turn, so the count of marks is the count
/// of particles. Calm, no number, no zone. Frame units: 1.6 wide, 1 tall.
enum ApoBGeometry {
    /// The artery's channel: its wall above and below, the blood between.
    static let upperWall = 0.1...0.24
    static let lowerWall = 0.76...0.9

    struct Particle: Equatable, Sendable {
        let centre: CGPoint
        let radius: Double
        /// Whether it carries ApoB; HDL does not.
        let carriesApoB: Bool
        /// Where it comes to rest inside the wall, for the particles that enter it.
        var lodges: CGPoint?
    }

    /// LDL, VLDL, remnant and Lp(a) particles of different sizes, and two HDL; two of the ApoB particles enter the wall.
    static let particles: [Particle] = [
        Particle(centre: CGPoint(x: 0.3, y: 0.42), radius: 0.075, carriesApoB: true),
        Particle(centre: CGPoint(x: 0.52, y: 0.34), radius: 0.048, carriesApoB: true),
        Particle(centre: CGPoint(x: 0.6, y: 0.6), radius: 0.045, carriesApoB: true),
        Particle(centre: CGPoint(x: 0.76, y: 0.68), radius: 0.028, carriesApoB: false),
        Particle(centre: CGPoint(x: 0.84, y: 0.4), radius: 0.045, carriesApoB: true),
        Particle(centre: CGPoint(x: 0.96, y: 0.6), radius: 0.045, carriesApoB: true, lodges: CGPoint(x: 0.99, y: 0.805)),
        Particle(centre: CGPoint(x: 1.1, y: 0.42), radius: 0.058, carriesApoB: true),
        Particle(centre: CGPoint(x: 1.2, y: 0.32), radius: 0.028, carriesApoB: false),
        Particle(centre: CGPoint(x: 1.33, y: 0.6), radius: 0.045, carriesApoB: true, lodges: CGPoint(x: 1.31, y: 0.81)),
    ]

    /// Where the plaque begins, under the lodged particles.
    static let plaque = 0.86...1.44
    static let plaqueRise = 0.045
}

/// One frame of the play, each part 0 to 1: the particles drifting in, the ApoB marks appearing, two particles
/// entering the wall, and the count passing over each mark in turn.
struct ApoBFrame: Equatable, Sendable {
    var drift, marks, lodge, count: Double

    /// The frame at progress `t`, 0 to 1. About 5 s.
    static func at(_ t: Double) -> ApoBFrame {
        let ease = FigurePlayback.ease
        return ApoBFrame(drift: ease(t, 0, 0.4), marks: ease(t, 0.38, 0.58), lodge: ease(t, 0.55, 0.78), count: t < 0.76 ? 0 : min(1, (t - 0.76) / 0.22))
    }

    /// Particle `i`'s centre in this frame: drifting in from the left, staggered; a lodging one moving into the wall.
    func centre(_ i: Int) -> CGPoint {
        let p = ApoBGeometry.particles[i]
        let arrive = FigurePlayback.ease(drift, Double(i) * 0.05, 0.6 + Double(i) * 0.05)
        var at = CGPoint(x: p.centre.x - 0.7 * (1 - arrive), y: p.centre.y)
        if let lodges = p.lodges { at = Path.between(at, lodges, lodge) }
        return at
    }

    /// How strongly mark `n` (counting the ApoB particles in order) is being counted: a soft ring rises and fades.
    func counting(_ n: Int) -> Double {
        let marked = ApoBGeometry.particles.filter(\.carriesApoB).count
        guard count > 0, count < 1 else { return 0 }
        let slot = count * Double(marked) - Double(n)
        return slot > 0 && slot < 1 ? sin(slot * .pi) : 0
    }
}

struct ApoBDrawing: View {
    let frame: ApoBFrame
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let ink = FigureInk(scheme, contrast)
            let space = FrameSpace(size: size)
            let g = ApoBGeometry.self
            let edge = StrokeStyle(lineWidth: space.line(0.004, ink), lineCap: .round)

            // The artery: the blood a faint warm wash, the wall soft bands above and below, the lower one rising a
            // little where plaque begins.
            context.fill(Path(CGRect(x: -0.1, y: g.upperWall.upperBound, width: 1.8, height: g.lowerWall.lowerBound - g.upperWall.upperBound)).applying(space.transform),
                         with: .color(ink.body.opacity(0.35)))
            let upper = Path(CGRect(x: -0.1, y: g.upperWall.lowerBound, width: 1.8, height: g.upperWall.upperBound - g.upperWall.lowerBound)).applying(space.transform)
            let lower = Self.lowerWall(rise: g.plaqueRise * frame.lodge).applying(space.transform)
            for wall in [upper, lower] { context.fill(wall, with: .color(ink.bodySide)) }
            var linings = Path()
            linings.move(to: CGPoint(x: -0.1, y: g.upperWall.upperBound)); linings.addLine(to: CGPoint(x: 1.7, y: g.upperWall.upperBound))
            context.stroke(linings.applying(space.transform), with: .color(ink.edge), style: edge)
            context.stroke(Self.lowerLining(rise: g.plaqueRise * frame.lodge).applying(space.transform), with: .color(ink.edge), style: edge)

            // The particles: ApoB carriers in the warm fill, HDL in grey; each carrier with its one ApoB mark.
            var n = 0
            for (i, particle) in g.particles.enumerated() {
                let at = frame.centre(i)
                let disc = Path(ellipseIn: CGRect(x: at.x - particle.radius, y: at.y - particle.radius, width: particle.radius * 2, height: particle.radius * 2))
                    .applying(space.transform)
                context.fill(disc, with: .radialGradient(Gradient(colors: particle.carriesApoB ? [ink.body, ink.bodySide] : [ink.object, ink.objectEdge.opacity(0.6)]),
                                                         center: space.point(at.x - particle.radius * 0.3, at.y - particle.radius * 0.3),
                                                         startRadius: 0, endRadius: particle.radius * space.scale * 1.4))
                context.stroke(disc, with: .color(particle.carriesApoB ? ink.edge : ink.objectEdge), style: edge)
                guard particle.carriesApoB else { continue }
                let ring = frame.counting(n)
                if ring > 0 {
                    let r = particle.radius + 0.028
                    var halo = context
                    halo.opacity = ring
                    halo.stroke(Path(ellipseIn: CGRect(x: at.x - r, y: at.y - r, width: r * 2, height: r * 2)).applying(space.transform),
                                with: .color(ink.marker), style: StrokeStyle(lineWidth: space.line(0.006, ink)))
                }
                let pop = FigurePlayback.ease(frame.marks, Double(n) * 0.07, Double(n) * 0.07 + 0.4)
                if pop > 0 {
                    // The ApoB mark: a small tab standing on the particle's upper right, one per particle.
                    let angle = -0.9
                    let foot = CGPoint(x: at.x + particle.radius * cos(angle), y: at.y + particle.radius * sin(angle))
                    let tab = CGRect(x: -0.012 * pop, y: -0.034 * pop, width: 0.024 * pop, height: 0.04 * pop)
                    let turn = CGAffineTransform(translationX: foot.x, y: foot.y).rotated(by: angle + .pi / 2)
                    context.fill(Path(roundedRect: tab, cornerRadius: 0.009 * pop).applying(turn).applying(space.transform), with: .color(ink.tape))
                }
                n += 1
            }
        }
        .accessibilityHidden(true)
    }

    /// The lower wall, its lining rising softly over the plaque.
    static func lowerWall(rise: Double) -> Path {
        var p = lowerLining(rise: rise)
        p.addLine(to: CGPoint(x: 1.7, y: ApoBGeometry.lowerWall.upperBound))
        p.addLine(to: CGPoint(x: -0.1, y: ApoBGeometry.lowerWall.upperBound))
        p.closeSubpath()
        return p
    }

    /// The lower wall's lining, left to right: level, with a soft rise over the plaque.
    static func lowerLining(rise: Double) -> Path {
        let g = ApoBGeometry.self
        let y = g.lowerWall.lowerBound, a = g.plaque.lowerBound, b = g.plaque.upperBound
        var p = Path()
        p.move(to: CGPoint(x: -0.1, y: y))
        p.addLine(to: CGPoint(x: a, y: y))
        p.addCurve(to: CGPoint(x: (a + b) / 2, y: y - rise), control1: CGPoint(x: a + 0.12, y: y), control2: CGPoint(x: a + 0.14, y: y - rise))
        p.addCurve(to: CGPoint(x: b, y: y), control1: CGPoint(x: b - 0.14, y: y - rise), control2: CGPoint(x: b - 0.12, y: y))
        p.addLine(to: CGPoint(x: 1.7, y: y))
        return p
    }
}
