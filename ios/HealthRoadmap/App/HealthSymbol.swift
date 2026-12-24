import SwiftUI

/// An SF Symbol by name, or our own artery drawing. Both take the font's size and the foreground colour.
enum HealthSymbol: Equatable, ExpressibleByStringLiteral {
    case system(String)
    case artery

    init(stringLiteral name: String) { self = .system(name) }
}

extension HealthSymbol: View {
    var body: some View {
        switch self {
        case .system(let name): Image(systemName: name)
        case .artery: ArteryMark()
        }
    }
}

private struct ArteryMark: View {
    var body: some View {
        Image(systemName: "circle.fill")
            .hidden()
            .overlay {
                ZStack {
                    ArteryShape(drawn: ArteryShape.wall).fill(style: FillStyle(eoFill: true))
                    ArteryShape(drawn: ArteryShape.deposit).opacity(0.5)
                }
                .aspectRatio(1, contentMode: .fit)
            }
            .accessibilityHidden(true)
    }
}

/// Drawn in a 24 by 24 square.
struct ArteryShape: Shape {
    static let inner = Path(ellipseIn: CGRect(x: 4.4, y: 4.4, width: 15.2, height: 15.2))
    static let wall: Path = {
        var path = Path(ellipseIn: CGRect(x: 2, y: 2, width: 20, height: 20))
        path.addPath(inner)
        return path
    }()
    static let deposit: Path = {
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }
        var path = Path()
        path.move(to: point(4.4, 12))
        path.addCurve(to: point(9, 12), control1: point(6, 9.8), control2: point(8.2, 10.2))
        path.addCurve(to: point(13, 13.2), control1: point(9.8, 13.6), control2: point(11.6, 12.4))
        path.addCurve(to: point(17, 14.2), control1: point(14.6, 14.2), control2: point(15.6, 13.4))
        path.addCurve(to: point(18.2, 16.4), control1: point(18, 14.8), control2: point(18.2, 15.6))
        path.addArc(center: point(12, 12), radius: 7.6, startAngle: .radians(atan2(4.4, 6.2)), endAngle: .degrees(180), clockwise: false)
        path.closeSubpath()
        return path.intersection(inner)
    }()
    let drawn: Path

    func path(in rect: CGRect) -> Path {
        drawn.applying(CGAffineTransform(a: rect.width / 24, b: 0, c: 0, d: rect.height / 24, tx: rect.minX, ty: rect.minY))
    }
}
