import SwiftUI

extension Color {
    var softInDark: Color {
        let base = UIColor(self)
        return Color(uiColor: UIColor { traits in
            let color = base.resolvedColor(with: traits)
            guard traits.userInterfaceStyle == .dark else { return color }
            var hue: CGFloat = 0, saturation: CGFloat = 0, brightness: CGFloat = 0, alpha: CGFloat = 0
            guard color.getHue(&hue, saturation: &saturation, brightness: &brightness, alpha: &alpha) else { return color }
            return UIColor(hue: hue, saturation: saturation * 0.6, brightness: brightness * 0.9, alpha: alpha)
        })
    }

    static let cholesterol = Color(light: 0xB26A00, dark: 0xF0A030)

    static func status(_ tone: String?) -> Color {
        switch tone {
        case "normal": .accentColor
        case "info": Color(light: 0x9A5B00, dark: 0xFBBF24)
        case "attention": Color(light: 0xB43C00, dark: 0xFB923C)
        case "urgent": Color(light: 0xB91C1C, dark: 0xF87171)
        default: Color(light: 0x636366, dark: 0xAEAEB2)
        }
    }

    /// Keep the fill light enough for each tone's text to pass WCAG AA on its capsule.
    static let statusFill = 0.12

    /// Both colours use 0xRRGGBB.
    init(light: UInt32, dark: UInt32) {
        func rgb(_ hex: UInt32) -> UIColor {
            UIColor(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
        }
        let (light, dark) = (rgb(light), rgb(dark))
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? dark : light })
    }
}

extension Color {
    /// Both of a band's "#RRGGBB" values, or nil.
    init?(band: TopicBand) {
        func hex(_ text: String) -> UInt32? {
            guard text.count == 7, text.first == "#", text.dropFirst().allSatisfy(\.isHexDigit) else { return nil }
            return UInt32(text.dropFirst(), radix: 16)
        }
        guard let light = hex(band.light), let dark = hex(band.dark) else { return nil }
        self.init(light: light, dark: dark)
    }
}

extension View {
    func onAccentLabel() -> some View { modifier(OnAccentLabel()) }
}

struct AccentButtonStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button(role: configuration.role, action: configuration.trigger) {
            configuration.label.font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6).onAccentLabel()
        }
        .buttonStyle(.borderedProminent)
        .controlSize(.large)
    }
}

extension PrimitiveButtonStyle where Self == AccentButtonStyle {
    static var accent: AccentButtonStyle { AccentButtonStyle() }
}

private struct OnAccentLabel: ViewModifier {
    @Environment(\.isEnabled) private var enabled

    func body(content: Content) -> some View {
        content.foregroundStyle(enabled ? Color.onAccent : Color.secondary)
    }
}

struct StatusCapsule: View {
    let label: String
    let tone: String?

    var body: some View {
        Text(label)
            .font(.caption.weight(.semibold))
            .foregroundStyle(Color.status(tone))
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Color.status(tone).opacity(Color.statusFill), in: Capsule())
    }
}
