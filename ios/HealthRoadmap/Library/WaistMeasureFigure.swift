import SwiftUI

/// "Measuring your waist", drawn: a neutral torso, its lower ribs and hip bones, the midpoint between them, a level
/// tape wrapping just above the belly button, a small breath out, and the tape settling to be read. The geometry is
/// in a unit square (y down) so the hero and each step's still draw the same picture; it reads no record.
enum WaistGeometry {
    /// The bottom of the ribs, at the sides.
    static let ribBottom = 0.37
    /// The top of the hip bone.
    static let hipTop = 0.63
    /// Midway between them, where the tape goes.
    static let midpoint = (ribBottom + hipTop) / 2
    /// The belly button's centre and half-height: the tape sits just above it, never across it.
    static let navel = CGPoint(x: 0.5, y: 0.565)
    static let navelHalfHeight = 0.013
    /// Half the tape's height.
    static let tapeHalfHeight = 0.02
    /// How far a breath in lifts the tape; it settles back level on the breath out.
    static let breathLift = 0.006
    /// The torso's half-width at the waist, at rest.
    static let waistHalfWidth = 0.22
    /// How much a breath in widens the torso.
    static let breathWidening = 0.03
    /// Where the midpoint bracket stands, left of the torso.
    static let bracketX = 0.12
}

/// One frame of the measuring play: how far each part has come, 0 to 1 (breath rises and falls back to 0).
struct WaistMeasureFrame: Equatable, Sendable {
    var ribs, hips, midpoint, tape, breath, read: Double

    /// The frame at progress `t` (0 to 1). About 4.5 s: landmarks, midpoint, tape, a breath in and out, the read mark.
    static func at(_ t: Double) -> WaistMeasureFrame {
        let ease = FigurePlayback.ease
        return WaistMeasureFrame(
            ribs: ease(t, 0.02, 0.20), hips: ease(t, 0.10, 0.28), midpoint: ease(t, 0.30, 0.42),
            tape: ease(t, 0.44, 0.70), breath: ease(t, 0.72, 0.80) - ease(t, 0.80, 0.92), read: ease(t, 0.90, 1)
        )
    }

    /// Step 1's still: the ribs and hip bones found.
    static let landmarksShown = 0.29
    /// Step 2's still: the tape on, at the midpoint.
    static let tapeOn = 0.71

    /// The tape's centre line: the midpoint, lifted a little on the breath in.
    var tapeCentre: Double { WaistGeometry.midpoint - WaistGeometry.breathLift * breath }
    /// The torso's horizontal scale: 1 at rest, a little wider on the breath in.
    var torsoScale: Double { 1 + WaistGeometry.breathWidening * breath }
}

/// The torso drawing for one frame, scaled to fit the height of whatever frame it is given, centred.
struct WaistMeasureDrawing: View {
    let frame: WaistMeasureFrame
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        Canvas { context, size in
            let unit = UnitSpace(size: size)
            let line = max(1, unit.side * 0.008) * (contrast == .increased ? 1.5 : 1)
            let ink = contrast == .increased ? Color(.label) : Color(.secondaryLabel)
            let g = WaistGeometry.self

            // The torso, a little wider on the breath in.
            let torso = Self.torso.applying(unit.transform(scaleX: frame.torsoScale))
            context.fill(torso, with: .color(Color(.systemBackground)))
            context.stroke(torso, with: .color(contrast == .increased ? Color(.secondaryLabel) : Color(.tertiaryLabel)), lineWidth: line)

            // Landmarks: the lower ribs and the top of each hip bone, quiet, drawn in.
            let landmark = StrokeStyle(lineWidth: line, lineCap: .round)
            context.stroke(Self.ribs.applying(unit.transform()).trimmedPath(from: 0, to: frame.ribs), with: .color(ink.opacity(0.75)), style: landmark)
            context.stroke(Self.hips.applying(unit.transform()).trimmedPath(from: 0, to: frame.hips), with: .color(ink.opacity(0.75)), style: landmark)

            // The belly button.
            let navel = CGRect(x: g.navel.x - 0.009, y: g.navel.y - g.navelHalfHeight, width: 0.018, height: g.navelHalfHeight * 2)
            context.fill(Path(ellipseIn: navel).applying(unit.transform()), with: .color(ink.opacity(0.6)))

            // The midpoint: guides out from each landmark to a bracket, and its middle marked.
            if frame.midpoint > 0 {
                var guides = context
                guides.opacity = frame.midpoint
                let dash = StrokeStyle(lineWidth: max(0.75, line * 0.75), lineCap: .round, dash: [line * 2, line * 2.5])
                var path = Path()
                path.move(to: CGPoint(x: g.bracketX, y: g.ribBottom)); path.addLine(to: CGPoint(x: 0.29, y: g.ribBottom))
                path.move(to: CGPoint(x: g.bracketX, y: g.hipTop)); path.addLine(to: CGPoint(x: 0.30, y: g.hipTop))
                guides.stroke(path.applying(unit.transform()), with: .color(ink.opacity(0.5)), style: dash)
                var bracket = Path()
                bracket.move(to: CGPoint(x: g.bracketX, y: g.ribBottom)); bracket.addLine(to: CGPoint(x: g.bracketX, y: g.hipTop))
                guides.stroke(bracket.applying(unit.transform()), with: .color(ink), style: landmark)
                let dot = 0.016
                let mid = CGRect(x: g.bracketX - dot, y: g.midpoint - dot, width: dot * 2, height: dot * 2)
                guides.fill(Path(ellipseIn: mid).applying(unit.transform()), with: .color(.accentColor))
            }

            // The tape: level, wrapping from the right side across the front, ticks along its top edge.
            if frame.tape > 0 {
                let half = g.waistHalfWidth * frame.torsoScale + 0.012
                let right = 0.5 + half, left = 0.5 - half
                let start = right - (right - left) * frame.tape
                let band = CGRect(x: start, y: frame.tapeCentre - g.tapeHalfHeight, width: right - start, height: g.tapeHalfHeight * 2)
                context.fill(Path(roundedRect: band, cornerRadius: 0.006).applying(unit.transform()), with: .color(.accentColor))
                var ticks = Path()
                var x = right - 0.02
                var n = 0
                while x > start + 0.006 {
                    let long = n % 4 == 0
                    ticks.move(to: CGPoint(x: x, y: band.minY)); ticks.addLine(to: CGPoint(x: x, y: band.minY + (long ? 0.016 : 0.009)))
                    x -= 0.02; n += 1
                }
                context.stroke(ticks.applying(unit.transform()), with: .color(Color(.systemBackground).opacity(0.8)), lineWidth: max(0.75, line * 0.6))

                // The read: the tape's end meets the front, a small tab marks the reading.
                if frame.read > 0 {
                    var tab = context
                    tab.opacity = frame.read
                    let hook = CGRect(x: 0.535, y: band.minY - 0.012, width: 0.016, height: band.height + 0.024)
                    tab.fill(Path(roundedRect: hook, cornerRadius: 0.004).applying(unit.transform()), with: .color(ink))
                }
            }
        }
        .accessibilityHidden(true)
    }

    /// The torso's outline, cropped above the chest and below the hips by the ground it sits on.
    static let torso: Path = {
        var p = Path()
        p.move(to: CGPoint(x: 0.79, y: -0.05))
        p.addCurve(to: CGPoint(x: 0.72, y: 0.50), control1: CGPoint(x: 0.79, y: 0.20), control2: CGPoint(x: 0.72, y: 0.36))
        p.addCurve(to: CGPoint(x: 0.80, y: 0.80), control1: CGPoint(x: 0.72, y: 0.62), control2: CGPoint(x: 0.80, y: 0.70))
        p.addLine(to: CGPoint(x: 0.80, y: 1.05))
        p.addLine(to: CGPoint(x: 0.20, y: 1.05))
        p.addLine(to: CGPoint(x: 0.20, y: 0.80))
        p.addCurve(to: CGPoint(x: 0.28, y: 0.50), control1: CGPoint(x: 0.20, y: 0.70), control2: CGPoint(x: 0.28, y: 0.62))
        p.addCurve(to: CGPoint(x: 0.21, y: -0.05), control1: CGPoint(x: 0.28, y: 0.36), control2: CGPoint(x: 0.21, y: 0.20))
        p.closeSubpath()
        return p
    }()

    /// The lower edge of the ribs on each side, lowest at the side, rising to the breastbone.
    static let ribs: Path = {
        var p = Path()
        p.move(to: CGPoint(x: 0.29, y: WaistGeometry.ribBottom))
        p.addQuadCurve(to: CGPoint(x: 0.47, y: 0.15), control: CGPoint(x: 0.34, y: 0.21))
        p.move(to: CGPoint(x: 0.71, y: WaistGeometry.ribBottom))
        p.addQuadCurve(to: CGPoint(x: 0.53, y: 0.15), control: CGPoint(x: 0.66, y: 0.21))
        return p
    }()

    /// The top of each hip bone: a low arc whose crest is `hipTop`.
    static let hips: Path = {
        // A quadratic's middle is a quarter of each end plus half the control: ends at 0.69, control 0.57, crest 0.63.
        var p = Path()
        p.move(to: CGPoint(x: 0.24, y: 0.69))
        p.addQuadCurve(to: CGPoint(x: 0.36, y: 0.69), control: CGPoint(x: 0.30, y: 0.57))
        p.move(to: CGPoint(x: 0.76, y: 0.69))
        p.addQuadCurve(to: CGPoint(x: 0.64, y: 0.69), control: CGPoint(x: 0.70, y: 0.57))
        return p
    }()
}

/// A unit square, as tall as the drawing, centred across it: unit coordinates to points.
struct UnitSpace {
    let side: CGFloat
    let origin: CGPoint

    init(size: CGSize) {
        side = min(size.height, size.width)
        origin = CGPoint(x: (size.width - side) / 2, y: (size.height - side) / 2)
    }

    /// Unit to points, optionally widened about the centre line.
    func transform(scaleX: Double = 1) -> CGAffineTransform {
        CGAffineTransform(translationX: origin.x + side / 2, y: origin.y)
            .scaledBy(x: side * scaleX, y: side)
            .translatedBy(x: -0.5, y: 0)
    }
}

/// The hero, in the measuring section.
extension WaistMeasureDrawing {
    /// The hero: the whole play, wide.
    static func hero() -> some View {
        FigurePlayer(duration: LibraryFigure.waistMeasuring.duration, aspect: 1.6) { t in
            WaistMeasureDrawing(frame: .at(t))
        }
    }
}
