import AVFoundation

/// `pan` moves the screen up by that share of the caption's height, to show what sits at its foot.
struct Piece {
    let from: Double, to: Double, seconds: Double
    var pan0 = 0.0, pan1 = 0.0
    let caption: Int
}

let previewCaptions = slots.map(\.lines)

/// Apple takes 15 to 30 seconds.
func makePreview(raw: String, marks: Marks, out: String) {
    let size = CGSize(width: 886, height: 1920), band: CGFloat = 336
    let pieces = previewPieces(marks)
    // One reader each: two pieces play at once in a cross-fade, and seeking is slow.
    let footage = pieces.map { _ in Footage(raw, maxHeight: 1926) }
    let fade = 0.4
    var starts: [Double] = []
    var t = 0.0
    for piece in pieces { starts.append(t); t += piece.seconds - fade }
    let total = t + fade
    print(String(format: "preview: %.2f s", total))
    guard (15...30).contains(total) else { fatalError("a preview runs 15 to 30 s") }

    func draw(_ ctx: CGContext, _ n: Int, _ u: Double, alpha: Double) {
        let piece = pieces[n], image = footage[n].frame(lerp(piece.from, piece.to, u))
        let height = size.width * CGFloat(image.height) / CGFloat(image.width)
        let pan = lerp(piece.pan0, piece.pan1, easeInOut(clamp((u - 0.35) / 0.4)))
        ctx.setAlpha(alpha)
        drawImage(ctx, image, in: CGRect(x: 0, y: -pan * (band + height - size.height), width: size.width, height: height))
        ctx.setAlpha(1)
    }
    func caption(_ ctx: CGContext, _ lines: [String], alpha: Double, rise: Double) {
        guard alpha > 0 else { return }
        ctx.setAlpha(alpha)
        drawText(ctx, headline(lines, size: 78, onAccent), in: CGRect(x: 0, y: size.height - band + 74 + rise, width: size.width, height: 220))
        ctx.setAlpha(1)
    }

    writeVideo(out, size: size, frames: Int((total * 30).rounded(.down)), bitrate: 2_500_000, profile: AVVideoProfileLevelH264High40, audio: true) { ctx, i in
        let t = Double(i) / 30
        for n in pieces.indices {
            let u = (t - starts[n]) / pieces[n].seconds
            if (0...1).contains(u) { draw(ctx, n, u, alpha: n == 0 ? 1 : easeInOut(phase(t, starts[n], fade))) }
        }
        let foot = CGRect(x: 0, y: size.height - band, width: size.width, height: band)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: 8), blur: 30, color: rgb(0, 0.08, 0.05, 0.22))
        ctx.setFillColor(accent)
        ctx.fill(foot)
        ctx.restoreGState()
        ctx.saveGState()
        ctx.clip(to: foot)
        ctx.translateBy(x: 0, y: foot.minY)
        drawGround(ctx, .green, foot.size, glow: CGPoint(x: foot.midX, y: 60), radius: 600)
        ctx.restoreGState()
        for n in pieces.indices where n == 0 || pieces[n].caption != pieces[n - 1].caption {
            let next = pieces.indices.first { $0 > n && pieces[$0].caption != pieces[n].caption }
            let come = n == 0 ? 1 : phase(t, starts[n] + fade / 2, fade)
            let go = next.map { phase(t, starts[$0] - fade / 4, fade * 0.6) } ?? 0
            caption(ctx, previewCaptions[pieces[n].caption], alpha: min(come, 1 - go), rise: (1 - easeInOut(come)) * 26)
        }
    }
}

func previewPieces(_ marks: Marks) -> [Piece] {
    [
        Piece(from: marks["tour"] + 0.4, to: marks["tour"] + 5.8, seconds: 5, caption: 0),
        Piece(from: marks["drawing"], to: marks["drawing"] + 9.2, seconds: 7, caption: 1),
        Piece(from: marks["trend"] + 1.4, to: marks["trend"] + 5.9, seconds: 4.4, caption: 2),
        Piece(from: marks["upload"], to: marks["upload"] + 2, seconds: 2, caption: 4),
        Piece(from: marks["reading"] + 0.3, to: marks["reading"] + 1.8, seconds: 1.5, caption: 4),
        Piece(from: marks["values"], to: marks["save"] + 0.8, seconds: 4, pan1: 1, caption: 4),
        Piece(from: marks["after"], to: marks["after"] + 3, seconds: 3, caption: 4),
        Piece(from: marks["sync"], to: marks["sync"] + 3.6, seconds: 3.6, caption: 3),
    ]
}
