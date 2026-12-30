import AVFoundation

/// The words sit in Apple's art safe area, with a phone on each side; what lies further out may be cropped on a device.
/// Safe areas: developer.apple.com/help/app-store-connect/reference/app-information/creative-assets-specifications
struct HeaderLayout {
    let name: String
    let size: CGSize
    let safe: CGRect
    let fontSize: CGFloat
    let phoneWidth: CGFloat
    /// The phones' centres, measured out from the middle.
    let inner: CGFloat
    let outer: CGFloat?
    /// The inner phones' top edge.
    let top: CGFloat

    /// `slot` runs from 0, far left, to 3, far right.
    func phone(_ slot: Int) -> CGRect? {
        let isOuter = slot == 0 || slot == 3
        guard let offset = isOuter ? outer : inner else { return nil }
        let x = safe.midX + (slot < 2 ? -offset : offset) - phoneWidth / 2
        return CGRect(x: x, y: top + (isOuter ? phoneWidth * 0.16 : 0), width: phoneWidth, height: phoneWidth * 2622 / 1206)
    }
}

let headerLayouts = [
    HeaderLayout(name: "header-3840x1646", size: CGSize(width: 3840, height: 1646), safe: CGRect(x: 1097, y: 493, width: 1646, height: 661),
                 fontSize: 172, phoneWidth: 760, inner: 965, outer: 1830, top: 162),
    HeaderLayout(name: "universal-5244x2950", size: CGSize(width: 5244, height: 2950), safe: CGRect(x: 1921, y: 660, width: 1402, height: 962),
                 fontSize: 240, phoneWidth: 1340, inner: 1550, outer: nil, top: 336),
    HeaderLayout(name: "search-1920x1280", size: CGSize(width: 1920, height: 1280), safe: CGRect(x: 418, y: 382, width: 1084, height: 515),
                 fontSize: 116, phoneWidth: 520, inner: 640, outer: nil, top: 264),
]
let headerLines = ["Your health", "numbers,", "in one place."]

func drawHeader(_ ctx: CGContext, _ layout: HeaderLayout, bob: (Int) -> CGFloat = { _ in 0 }, screen: (Int, CGRect) -> Void) {
    drawGround(ctx, .green, layout.size, glow: CGPoint(x: layout.safe.midX, y: layout.safe.midY), radius: layout.size.height * 0.9)
    for slot in [0, 3, 1, 2] {
        guard let rect = layout.phone(slot)?.offsetBy(dx: 0, dy: bob(slot)) else { continue }
        drawPhone(ctx, rect) { screen(slot, rect) }
    }
    let height = layout.fontSize * 1.08 * CGFloat(headerLines.count)
    drawText(ctx, headline(headerLines, size: layout.fontSize, onAccent),
             in: CGRect(x: 0, y: layout.safe.midY - height / 2, width: layout.safe.midX * 2, height: height + 40))
}

func makeHeaders(captures: String, raw: String, marks: Marks, out: String) {
    let stills = ["3 trend", "1 my health", "2 guide", "5 lab review"].map { loadImage("\(captures)/\($0).png") }
    for layout in headerLayouts {
        let ctx = makeContext(Int(layout.size.width), Int(layout.size.height))
        drawHeader(ctx, layout) { slot, rect in drawImage(ctx, stills[slot], in: rect) }
        writePNG(ctx, "\(out)/\(layout.name).png")
    }

    let layout = headerLayouts[0]
    let T = 14.0
    /// Each phone's stretch of footage; it fades from its still and back to it, so the loop has no seam.
    let plays: [Int: (footage: Footage, from: Double, to: Double, start: Double)] = [
        1: (Footage(raw), marks["tour"], marks["tourend"], 0.8),
        2: (Footage(raw), marks["drawing"], marks["drawingend"], 0.8),
        3: (Footage(raw), marks["values"], marks["save"], 3.0),
    ]
    writeVideo("\(out)/\(layout.name).mp4", size: layout.size, frames: Int(T * 30), bitrate: 40_000_000,
               profile: AVVideoProfileLevelH264HighAutoLevel, audio: true) { ctx, i in
        let t = Double(i) / 30
        drawHeader(ctx, layout, bob: { sin((t / T + Double($0) * 0.21) * 2 * .pi) * 7 - sin(Double($0) * 0.21 * 2 * .pi) * 7 }) { slot, rect in
            drawImage(ctx, stills[slot], in: rect)
            guard let play = plays[slot] else { return }
            let end = min(play.start + play.to - play.from, T - 0.2)
            let shown = min(phase(t, play.start, 0.6), 1 - phase(t, end - 0.6, 0.6))
            guard shown > 0 else { return }
            ctx.setAlpha(easeInOut(shown))
            drawImage(ctx, play.footage.frame(play.from + t - play.start), in: rect)
            ctx.setAlpha(1)
        }
    }
}
