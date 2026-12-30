import AppKit
import ImageIO

// Every canvas is drawn from its top-left corner: y grows downward.

func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor { CGColor(srgbRed: r, green: g, blue: b, alpha: a) }
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!
let accent = rgb(0.043, 0.478, 0.333)
let accentDeep = rgb(0.024, 0.318, 0.220)
let accentLift = rgb(0.075, 0.560, 0.400)
let launch = rgb(0.949, 0.949, 0.969)
let launchTint = rgb(0.890, 0.937, 0.910)
let onAccent = rgb(1, 1, 1)
let ink = rgb(0.055, 0.165, 0.125)

enum Ground { case green, light }

func makeContext(_ width: Int, _ height: Int, data: UnsafeMutableRawPointer? = nil, bytesPerRow: Int = 0) -> CGContext {
    // No alpha channel: App Store Connect refuses a picture with one.
    let ctx = CGContext(data: data, width: width, height: height, bitsPerComponent: 8, bytesPerRow: bytesPerRow, space: sRGB,
                        bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    ctx.translateBy(x: 0, y: CGFloat(height))
    ctx.scaleBy(x: 1, y: -1)
    ctx.interpolationQuality = .high
    return ctx
}

func roundedRect(_ rect: CGRect, _ radius: CGFloat) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
}

func loadImage(_ path: String) -> CGImage {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { print("missing \(path)"); exit(1) }
    return image
}

func drawImage(_ ctx: CGContext, _ image: CGImage, in rect: CGRect) {
    ctx.saveGState()
    ctx.translateBy(x: rect.minX, y: rect.maxY)
    ctx.scaleBy(x: 1, y: -1)
    ctx.draw(image, in: CGRect(origin: .zero, size: rect.size))
    ctx.restoreGState()
}

func headline(_ lines: [String], size: CGFloat, _ color: CGColor, weight: NSFont.Weight = .bold) -> NSAttributedString {
    let style = NSMutableParagraphStyle()
    style.alignment = .center
    style.minimumLineHeight = size * 1.08
    style.maximumLineHeight = size * 1.08
    return NSAttributedString(string: lines.joined(separator: "\n"), attributes: [
        .font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: NSColor(cgColor: color)!, .paragraphStyle: style, .kern: -size * 0.01,
    ])
}

func drawText(_ ctx: CGContext, _ text: NSAttributedString, in rect: CGRect) {
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
    text.draw(with: rect, options: [.usesLineFragmentOrigin])
    NSGraphicsContext.restoreGraphicsState()
}

/// The ground, with a soft glow round `glow`.
func drawGround(_ ctx: CGContext, _ ground: Ground, _ size: CGSize, glow: CGPoint, radius: CGFloat) {
    let colors: [CGColor] = ground == .green ? [accentLift, accent, accentDeep] : [launch, launch, launchTint]
    let gradient = CGGradient(colorsSpace: sRGB, colors: colors as CFArray, locations: [0, 0.45, 1])!
    ctx.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
    let light = CGGradient(colorsSpace: sRGB, colors: [rgb(1, 1, 1, ground == .green ? 0.10 : 0.9), rgb(1, 1, 1, 0)] as CFArray, locations: [0, 1])!
    ctx.drawRadialGradient(light, startCenter: glow, startRadius: 0, endCenter: glow, endRadius: radius, options: [])
}

/// A drawn phone, no Apple artwork. The simulator's captures leave out the Dynamic Island.
func drawPhone(_ ctx: CGContext, _ screen: CGRect, on ground: Ground = .green, content: () -> Void) {
    let scale = screen.width / 1206
    let bezel = 30 * scale, screenRadius = 186 * scale
    let body = screen.insetBy(dx: -bezel, dy: -bezel), bodyRadius = screenRadius + bezel
    for (offset, blur, color) in [(74, 147, rgb(0, 0.08, 0.05, ground == .green ? 0.55 : 0.28)), (7, 17, rgb(0, 0, 0, 0.25))] as [(CGFloat, CGFloat, CGColor)] {
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -offset * scale), blur: blur * scale, color: color)
        ctx.addPath(roundedRect(body, bodyRadius)); ctx.setFillColor(rgb(0.09, 0.09, 0.10)); ctx.fillPath()
        ctx.restoreGState()
    }
    ctx.saveGState()
    ctx.addPath(roundedRect(body.insetBy(dx: 2 * scale, dy: 2 * scale), bodyRadius - 2 * scale))
    ctx.setLineWidth(5 * scale)
    ctx.replacePathWithStrokedPath()
    ctx.clip()
    let rim = CGGradient(colorsSpace: sRGB, colors: [rgb(0.62, 0.63, 0.65), rgb(0.30, 0.31, 0.33), rgb(0.48, 0.49, 0.51)] as CFArray, locations: [0, 0.5, 1])!
    ctx.drawLinearGradient(rim, start: CGPoint(x: body.minX, y: body.minY), end: CGPoint(x: body.maxX, y: body.maxY), options: [])
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(roundedRect(screen, screenRadius)); ctx.clip()
    content()
    ctx.restoreGState()
    let island = CGRect(x: screen.midX - 189 * scale, y: screen.minY + 33 * scale, width: 378 * scale, height: 111 * scale)
    ctx.addPath(roundedRect(island, island.height / 2)); ctx.setFillColor(rgb(0, 0, 0)); ctx.fillPath()
}

func writePNG(_ ctx: CGContext, _ path: String) {
    try! NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
    print("wrote", path)
}
