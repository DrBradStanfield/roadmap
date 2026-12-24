import SwiftUI

struct SectionTitle: View {
    let title: String
    let symbol: HealthSymbol
    let tint: Color

    /// Red means status only, so a red symbol's strip is grey.
    var strip: Color { tint == .red ? .gray : tint }

    var body: some View {
        Label {
            Text(title)
        } icon: {
            symbol.foregroundStyle(tint.softInDark)
        }
    }

    static func aboutYou() -> Self { Self(title: "About you", symbol: "person.crop.circle.fill", tint: .orange) }
    static func reminders() -> Self { Self(title: "Reminders", symbol: "bell.fill", tint: .orange) }
    static func appleHealth() -> Self { Self(title: "Apple Health", symbol: "heart.text.square.fill", tint: .pink) }
    static func scanResults() -> Self { Self(title: "Scan results", symbol: "photo.on.rectangle.angled", tint: .mint) }
    static func documents() -> Self { Self(title: "Documents", symbol: "doc.text.fill", tint: .brown) }
    static func record() -> Self { Self(title: "Your record", symbol: "folder.fill", tint: .gray) }
}
