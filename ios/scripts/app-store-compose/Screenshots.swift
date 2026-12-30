import AppKit

struct Slot {
    let raw: String
    let out: String
    let lines: [String]
    let ground: Ground
}

let slots = [
    Slot(raw: "1 my health", out: "1-health-numbers", lines: ["Your health numbers,", "in one place"], ground: .green),
    Slot(raw: "2 guide", out: "2-health-guides", lines: ["Plain-English", "health guides"], ground: .light),
    Slot(raw: "3 trend", out: "3-trends", lines: ["Track trends", "over time"], ground: .green),
    Slot(raw: "4 sync", out: "4-sync", lines: ["Kept on your iPhone", "or in your cloud"], ground: .light),
    Slot(raw: "5 lab review", out: "5-add-lab-report", lines: ["Add a lab report", "from your phone"], ground: .green),
]

/// App Store Connect's 6.3-inch iPhone slot. The phone runs off the foot, just above the app's floating tab bar.
func makeScreenshots(captures: String, out: String, icon: CGImage) {
    let size = CGSize(width: 1206, height: 2622)
    for slot in slots {
        let screen = loadImage("\(captures)/\(slot.raw).png")
        guard screen.width == 1206, screen.height == 2622 else { print("\(slot.raw): \(screen.width) × \(screen.height)"); exit(1) }
        let ctx = makeContext(1206, 2622)
        drawGround(ctx, slot.ground, size, glow: CGPoint(x: size.width / 2, y: 260), radius: 900)
        drawBrand(ctx, slot.ground, icon, centerX: size.width / 2, y: 124)
        drawText(ctx, headline(slot.lines, size: 112, slot.ground == .green ? onAccent : ink), in: CGRect(x: 0, y: 228, width: size.width, height: 300))
        let phone = CGRect(x: 68, y: 600, width: 1070, height: 1070 * size.height / size.width)
        drawPhone(ctx, phone, on: slot.ground) { drawImage(ctx, screen, in: phone) }
        writePNG(ctx, "\(out)/\(slot.out).png")
    }
}

func drawBrand(_ ctx: CGContext, _ ground: Ground, _ icon: CGImage, centerX: CGFloat, y: CGFloat) {
    let name = headline(["Health Roadmap"], size: 42, ground == .green ? rgb(1, 1, 1, 0.94) : accent, weight: .semibold)
    let side: CGFloat = 66, gap: CGFloat = 18, width = ceil(name.size().width)
    let mark = CGRect(x: centerX - (side + gap + width) / 2, y: y, width: side, height: side)
    ctx.saveGState()
    ctx.addPath(roundedRect(mark, side * 0.225)); ctx.clip()
    drawImage(ctx, icon, in: mark)
    ctx.restoreGState()
    if ground == .green {
        ctx.addPath(roundedRect(mark.insetBy(dx: 1, dy: 1), side * 0.225))
        ctx.setStrokeColor(rgb(1, 1, 1, 0.35)); ctx.setLineWidth(2); ctx.strokePath()
    }
    drawText(ctx, name, in: CGRect(x: mark.maxX + gap, y: y + (side - name.size().height) / 2, width: width + 4, height: 60))
}
