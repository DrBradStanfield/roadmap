import SwiftUI

/// Waist against half of height, drawn for "What it is", in the hero's body language: a softly filled standing figure
/// with a tape round its waist; a bracket its height, split at the halfway point; and the waist tape, lifted off the
/// body and stood upright beside the bracket, ending exactly at the halfway tick. No number, no zone, no marker: it
/// reads no record. Frame units: 1.6 wide, 1 tall, y down.
enum WaistHeightGeometry {
    /// The top of the head and the soles of the feet.
    static let top = 0.06
    static let ground = 0.94
    /// Where the bracket splits the height in half.
    static var half: Double { (top + ground) / 2 }
    /// The upright tape's full length: half the figure's height.
    static var tapeLength: Double { (ground - top) / 2 }
    static let figureX = 0.62
    static let bracketX = 0.98
    static let tapeX = 1.04
    static let tapeWidth = 0.048
    /// The figure's waist, where its tape sits.
    static let waist = 0.42
}

/// One frame of the play: the tape at the waist, the bracket, its halfway tick, the upright tape; each 0 to 1.
struct WaistHeightFrame: Equatable, Sendable {
    var band, bracket, split, tape: Double

    /// The frame at progress `t`, 0 to 1. About 3.5 s; the tape is fully up by 0.9 and holds.
    static func at(_ t: Double) -> WaistHeightFrame {
        let ease = FigurePlayback.ease
        return WaistHeightFrame(band: ease(t, 0, 0.15), bracket: ease(t, 0.12, 0.40), split: ease(t, 0.40, 0.52), tape: ease(t, 0.55, 0.90))
    }

    /// The top of the upright tape as it rises from the ground.
    var tapeTop: Double { WaistHeightGeometry.ground - WaistHeightGeometry.tapeLength * tape }
}

struct WaistHeightDrawing: View {
    let frame: WaistHeightFrame
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let ink = FigureInk(scheme, contrast)
            let space = FrameSpace(size: size)
            let g = WaistHeightGeometry.self
            let rule = StrokeStyle(lineWidth: space.line(0.005, ink), lineCap: .round)
            let faint = StrokeStyle(lineWidth: space.line(0.003, ink), lineCap: .round)

            // The ground, then the figure on it: every part's edge first, then every fill, so the outline is one.
            var ground = Path()
            ground.move(to: CGPoint(x: 0.3, y: g.ground)); ground.addLine(to: CGPoint(x: 1.3, y: g.ground))
            context.stroke(ground.applying(space.transform), with: .color(ink.rule.opacity(0.4)), style: rule)
            let parts = Self.figure.map { $0.applying(space.transform) }
            for part in parts { context.stroke(part, with: .color(ink.edge), lineWidth: space.line(0.008, ink)) }
            let lit = Gradient(stops: [.init(color: ink.bodySide, location: 0.1), .init(color: ink.body, location: 0.4),
                                       .init(color: ink.body, location: 0.6), .init(color: ink.bodySide, location: 0.9)])
            for part in parts {
                context.fill(part, with: .linearGradient(lit, startPoint: space.point(g.figureX - 0.19, 0), endPoint: space.point(g.figureX + 0.19, 0)))
            }

            // The tape round the waist; it dims as its upright twin rises.
            if frame.band > 0 {
                var band = context
                band.opacity = frame.band * (1 - 0.5 * frame.tape)
                band.fill(Self.waistBand.applying(space.transform), with: .linearGradient(
                    Gradient(colors: [ink.tapeDark, ink.tapeLight, ink.tapeDark]),
                    startPoint: space.point(g.figureX - 0.1, 0), endPoint: space.point(g.figureX + 0.1, 0)))
            }

            // The height bracket, drawn down from the top of the head to the ground.
            if frame.bracket > 0 {
                var guide = context
                guide.opacity = frame.bracket * 0.5
                var line = Path()
                line.move(to: CGPoint(x: g.figureX, y: g.top)); line.addLine(to: CGPoint(x: g.bracketX - 0.03, y: g.top))
                guide.stroke(line.applying(space.transform), with: .color(ink.rule), style: faint)
                var bracket = Path()
                bracket.move(to: CGPoint(x: g.bracketX - 0.025, y: g.top)); bracket.addLine(to: CGPoint(x: g.bracketX, y: g.top))
                bracket.addLine(to: CGPoint(x: g.bracketX, y: g.ground)); bracket.addLine(to: CGPoint(x: g.bracketX - 0.025, y: g.ground))
                context.stroke(bracket.applying(space.transform).trimmedPath(from: 0, to: frame.bracket), with: .color(ink.rule), style: rule)
            }

            // The halfway tick, across the bracket and on past where the tape will stand.
            if frame.split > 0 {
                var tick = Path()
                tick.move(to: CGPoint(x: g.bracketX - 0.03, y: g.half))
                tick.addLine(to: CGPoint(x: g.bracketX - 0.03 + (g.tapeX + g.tapeWidth + 0.05 - g.bracketX) * frame.split, y: g.half))
                context.stroke(tick.applying(space.transform), with: .color(ink.rule), style: rule)
            }

            // The waist tape, stood upright from the ground, ticks along its edge, its end flush at the top.
            if frame.tape > 0 {
                let rect = CGRect(x: g.tapeX, y: frame.tapeTop, width: g.tapeWidth, height: g.ground - frame.tapeTop)
                context.fill(Path(rect).applying(space.transform), with: .linearGradient(
                    Gradient(colors: [ink.tapeDark, ink.tapeLight, ink.tape]),
                    startPoint: space.point(g.tapeX, 0), endPoint: space.point(g.tapeX + g.tapeWidth, 0)))
                var ticks = Path()
                var y = g.ground - 0.022
                var n = 1
                while y > frame.tapeTop + 0.016 {
                    ticks.move(to: CGPoint(x: g.tapeX, y: y)); ticks.addLine(to: CGPoint(x: g.tapeX + (n % 5 == 0 ? 0.022 : 0.012), y: y))
                    y -= 0.022; n += 1
                }
                context.stroke(ticks.applying(space.transform), with: .color(ink.tick.opacity(0.8)), lineWidth: space.line(0.0028, ink))
                let tab = CGRect(x: g.tapeX, y: frame.tapeTop, width: g.tapeWidth, height: min(0.012, g.ground - frame.tapeTop))
                context.fill(Path(tab).applying(space.transform), with: .color(ink.tab))
            }
        }
        .accessibilityHidden(true)
    }

    private static func side(_ pairs: [(Double, Double)], _ sign: Double) -> [CGPoint] {
        pairs.map { CGPoint(x: WaistHeightGeometry.figureX + sign * $0.0, y: $0.1) }
    }

    /// A closed shape from its right edge and, mirrored or given, its left.
    private static func shape(_ right: [CGPoint], _ left: [CGPoint]) -> Path {
        var p = Path()
        p.addSmoothCurve(through: right, move: true)
        p.addSmoothCurve(through: left.reversed(), move: false)
        p.closeSubpath()
        return p
    }

    /// The standing figure's parts: head, neck, body, arms with hands, legs with feet.
    static let figure: [Path] = {
        let x = WaistHeightGeometry.figureX, g = WaistHeightGeometry.self
        let torso: [(Double, Double)] = [(0.03, 0.212), (0.095, 0.226), (0.13, 0.26), (0.115, 0.34), (0.092, g.waist),
                                        (0.105, 0.50), (0.11, 0.56), (0.0, 0.59)]
        var parts = [
            Path(ellipseIn: CGRect(x: x - 0.068, y: g.top, width: 0.136, height: 0.15)),
            Path(CGRect(x: x - 0.026, y: 0.19, width: 0.052, height: 0.05)),
            shape(side(torso, 1), side(torso, -1)),
        ]
        for sign in [-1.0, 1.0] {
            let armIn: [(Double, Double)] = [(0.09, 0.27), (0.117, 0.32), (0.126, 0.40), (0.14, 0.53)]
            let armOut: [(Double, Double)] = [(0.1, 0.24), (0.15, 0.29), (0.166, 0.40), (0.178, 0.53)]
            parts.append(shape(side(armIn, sign), side(armOut, sign)))
            parts.append(Path(ellipseIn: CGRect(x: x + sign * 0.159 - 0.022, y: 0.53, width: 0.044, height: 0.05)))
            let legIn: [(Double, Double)] = [(0.008, 0.56), (0.012, 0.75), (0.018, 0.915)]
            let legOut: [(Double, Double)] = [(0.108, 0.54), (0.09, 0.75), (0.066, 0.915)]
            parts.append(shape(side(legIn, sign), side(legOut, sign)))
            parts.append(Path(ellipseIn: CGRect(x: x + sign * 0.05 - 0.042, y: g.ground - 0.03, width: 0.084, height: 0.03)))
        }
        return parts
    }()

    /// The tape round the figure's waist: the front of a level ring, bowing a little down.
    static let waistBand: Path = {
        let x = WaistHeightGeometry.figureX, y = WaistHeightGeometry.waist
        let (radius, bow, half) = (0.098, 0.012, 0.012)
        let angles = (0...24).map { Double.pi * Double($0) / 24 }
        var p = Path()
        p.addLines(angles.map { CGPoint(x: x + radius * cos($0), y: y + bow * sin($0) - half) })
        for a in angles.reversed() { p.addLine(to: CGPoint(x: x + radius * cos(a), y: y + bow * sin(a) + half)) }
        p.closeSubpath()
        return p
    }()
}

#Preview("Drawings, settled") {
    VStack(spacing: 20) {
        WaistMeasureDrawing(frame: .at(1)).aspectRatio(LibraryFigureAspect.value, contentMode: .fit).figureGround()
        WaistHeightDrawing(frame: .at(1)).aspectRatio(LibraryFigureAspect.value, contentMode: .fit).figureGround()
    }
    .padding(20)
}

#Preview("Drawings, settled, dark") {
    VStack(spacing: 20) {
        WaistMeasureDrawing(frame: .at(1)).aspectRatio(LibraryFigureAspect.value, contentMode: .fit).figureGround()
        WaistHeightDrawing(frame: .at(1)).aspectRatio(LibraryFigureAspect.value, contentMode: .fit).figureGround()
    }
    .padding(20)
    .background(Color.black)
    .preferredColorScheme(.dark)
}
