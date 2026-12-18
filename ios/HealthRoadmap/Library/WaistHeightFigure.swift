import SwiftUI

/// Waist against half of height, drawn for "What it is": a standing figure with a tape at the waist, a bracket the
/// figure's height split in half, and the waist tape unrolled beside one half, as long as it. No number, no zone, no
/// marker: it reads no record. Unit square, y down.
enum WaistHeightGeometry {
    /// The top of the head and the soles of the feet.
    static let top = 0.04
    static let ground = 0.96
    /// Where the bracket splits the height in half.
    static var half: Double { (top + ground) / 2 }
    /// The tape's full length: half the figure's height.
    static var tapeLength: Double { (ground - top) / 2 }
    static let figureX = 0.36
    static let bracketX = 0.60
    static let tapeX = 0.66
    static let tapeWidth = 0.04
    /// The figure's waist, where its tape band sits.
    static let waist = 0.44
}

/// One frame of the play: the waist band, the bracket, its split, the tape unrolling; each 0 to 1.
struct WaistHeightFrame: Equatable, Sendable {
    var band, bracket, split, tape: Double

    /// The frame at progress `t` (0 to 1). About 3.5 s.
    static func at(_ t: Double) -> WaistHeightFrame {
        let ease = FigurePlayback.ease
        return WaistHeightFrame(band: ease(t, 0, 0.18), bracket: ease(t, 0.12, 0.45), split: ease(t, 0.45, 0.58), tape: ease(t, 0.58, 0.95))
    }

    /// The top of the tape as it unrolls up from the ground.
    var tapeTop: Double { WaistHeightGeometry.ground - WaistHeightGeometry.tapeLength * tape }
}

struct WaistHeightDrawing: View {
    let frame: WaistHeightFrame
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let unit = UnitSpace(size: size).transform()
            let side = UnitSpace(size: size).side
            let line = max(1, side * 0.008) * (contrast == .increased ? 1.5 : 1)
            let ink = contrast == .increased ? Color(.label) : Color(.secondaryLabel)
            let g = WaistHeightGeometry.self
            let stroke = StrokeStyle(lineWidth: line, lineCap: .round)

            // The ground, then the figure standing on it.
            var ground = Path()
            ground.move(to: CGPoint(x: 0.16, y: g.ground)); ground.addLine(to: CGPoint(x: 0.84, y: g.ground))
            context.stroke(ground.applying(unit), with: .color(Color(.separator)), style: stroke)
            let figure = Self.figure.applying(unit)
            context.fill(figure, with: .color(Color(.systemBackground)))
            context.stroke(figure, with: .color(contrast == .increased ? Color(.secondaryLabel) : Color(.tertiaryLabel)), lineWidth: line)

            // The tape around the figure's waist.
            if frame.band > 0 {
                var band = context
                band.opacity = frame.band
                let rect = CGRect(x: g.figureX - 0.085, y: g.waist - 0.0125, width: 0.17, height: 0.025)
                band.fill(Path(roundedRect: rect, cornerRadius: 0.005).applying(unit), with: .color(.accentColor))
            }

            // The height bracket, from the top of the head to the ground, drawn down.
            if frame.bracket > 0 {
                var guides = Path()
                guides.move(to: CGPoint(x: g.figureX, y: g.top)); guides.addLine(to: CGPoint(x: g.bracketX - 0.02, y: g.top))
                var guide = context
                guide.opacity = frame.bracket
                guide.stroke(guides.applying(unit), with: .color(ink.opacity(0.5)),
                             style: StrokeStyle(lineWidth: max(0.75, line * 0.75), lineCap: .round, dash: [line * 2, line * 2.5]))
                var bracket = Path()
                bracket.move(to: CGPoint(x: g.bracketX - 0.02, y: g.top)); bracket.addLine(to: CGPoint(x: g.bracketX, y: g.top))
                bracket.addLine(to: CGPoint(x: g.bracketX, y: g.ground)); bracket.addLine(to: CGPoint(x: g.bracketX - 0.02, y: g.ground))
                context.stroke(bracket.applying(unit).trimmedPath(from: 0, to: frame.bracket), with: .color(ink), style: stroke)
            }

            // The split: a tick across the bracket at half the height.
            if frame.split > 0 {
                var tick = Path()
                let reach = 0.03 * frame.split
                tick.move(to: CGPoint(x: g.bracketX - reach, y: g.half)); tick.addLine(to: CGPoint(x: g.bracketX + reach, y: g.half))
                context.stroke(tick.applying(unit), with: .color(ink), style: stroke)
            }

            // The waist tape, unrolled up from the ground beside the lower half, ticks along its edge.
            if frame.tape > 0 {
                let rect = CGRect(x: g.tapeX, y: frame.tapeTop, width: g.tapeWidth, height: g.ground - frame.tapeTop)
                context.fill(Path(roundedRect: rect, cornerRadius: 0.006).applying(unit), with: .color(.accentColor))
                var ticks = Path()
                var y = g.ground - 0.02
                var n = 0
                while y > frame.tapeTop + 0.006 {
                    ticks.move(to: CGPoint(x: g.tapeX, y: y)); ticks.addLine(to: CGPoint(x: g.tapeX + (n % 4 == 0 ? 0.016 : 0.009), y: y))
                    y -= 0.02; n += 1
                }
                context.stroke(ticks.applying(unit), with: .color(Color(.systemBackground).opacity(0.8)), lineWidth: max(0.75, line * 0.6))
            }
        }
        .accessibilityHidden(true)
    }

    /// A plain standing figure: head, body, arms and legs, feet on the ground.
    static let figure: Path = {
        let x = WaistHeightGeometry.figureX
        var p = Path()
        p.addEllipse(in: CGRect(x: x - 0.065, y: WaistHeightGeometry.top, width: 0.13, height: 0.13))
        p.addRoundedRect(in: CGRect(x: x - 0.075, y: 0.185, width: 0.15, height: 0.375), cornerSize: CGSize(width: 0.05, height: 0.05))
        p.addRoundedRect(in: CGRect(x: x - 0.115, y: 0.20, width: 0.035, height: 0.33), cornerSize: CGSize(width: 0.0175, height: 0.0175))
        p.addRoundedRect(in: CGRect(x: x + 0.08, y: 0.20, width: 0.035, height: 0.33), cornerSize: CGSize(width: 0.0175, height: 0.0175))
        p.addRoundedRect(in: CGRect(x: x - 0.065, y: 0.56, width: 0.06, height: WaistHeightGeometry.ground - 0.56),
                         cornerSize: CGSize(width: 0.025, height: 0.025))
        p.addRoundedRect(in: CGRect(x: x + 0.005, y: 0.56, width: 0.06, height: WaistHeightGeometry.ground - 0.56),
                         cornerSize: CGSize(width: 0.025, height: 0.025))
        return p
    }()

    /// The diagram, played once when it comes on screen.
    static func diagram() -> some View {
        FigurePlayer(duration: LibraryFigure.waistToHeight.duration, aspect: 1.6) { t in
            WaistHeightDrawing(frame: .at(t))
        }
    }
}
