// No SF Symbols, traced or not: their licence forbids them in app icons and logos.
import AppKit
import SwiftUI

@main
enum MakeIcon {
    @MainActor static func main() {
        let out = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("../HealthRoadmap/Assets.xcassets/AppIcon.appiconset/AppIcon.png").standardized
        // Use a full-bleed square. iOS masks the corners.
        let renderer = ImageRenderer(content: LogoMark(fullBleed: true))
        renderer.scale = 1024 / 100
        // App Store icons must be opaque: redraw without an alpha channel.
        let ctx = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        ctx.draw(renderer.cgImage!, in: CGRect(x: 0, y: 0, width: 1024, height: 1024))
        let png = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
        try! png.write(to: out)
        print("wrote", out.path)
    }
}
