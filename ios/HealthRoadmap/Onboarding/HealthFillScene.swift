import SwiftUI

/// An app cannot turn on the switches in Apple's Health permission sheet.
struct HealthFillScene: View {
    /// Health Records makes Lab results and Medicines available together.
    var labResults = false
    @State private var filled = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var textSize

    typealias Item = (symbol: String, tint: Color, name: String)

    static func items(labResults: Bool) -> [Item] {
        let vitals: [Item] = [
            ("person.fill", .orange, "Sex"),
            ("calendar", .red, "Birth date"),
            ("ruler.fill", .purple, "Height"),
            ("scalemass.fill", .purple, "Weight"),
            ("figure.arms.open", .purple, "Waist"),
            ("heart.fill", .red, "Blood pressure"),
        ]
        return labResults ? vitals + [("drop.fill", Color.blue, "Lab results"), ("pills.fill", .teal, "Medicines")] : vitals
    }

    /// The VoiceOver count must match the tiles.
    static func spoken(labResults: Bool) -> String {
        let names = items(labResults: labResults).map { $0.name.lowercased() }
        return "Apple Health fills in \(labResults ? "eight" : "six") things: \(names.joined(separator: ", "))."
    }

    private var items: [Item] { Self.items(labResults: labResults) }

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Self.spacing), count: Self.columns(at: textSize)), spacing: Self.spacing) {
            ForEach(items.indices, id: \.self) { index in
                tile(items[index], lit: index < filled)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.spoken(labResults: labResults))
        .task { await play() }
    }

    private func tile(_ item: Item, lit: Bool) -> some View {
        VStack(spacing: 6) {
            Image(systemName: item.symbol)
                .font(.title3)
                .foregroundStyle(lit ? item.tint.softInDark : Color.secondary.opacity(0.5))
                .symbolEffect(.bounce, value: lit)
                .frame(height: 26)
            Text(item.name)
                .font(.caption.weight(.medium))
                .foregroundStyle(lit ? .primary : .secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(alignment: .topTrailing) {
            if lit {
                Image(systemName: "checkmark.circle.fill")
                    .font(.footnote)
                    .foregroundStyle(.green)
                    .padding(6)
                    .transition(.scale.combined(with: .opacity))
            }
        }
        .scaleEffect(lit || reduceMotion ? 1 : 0.96)
    }

    static let spacing = 10.0

    /// Three columns cut off “Blood pressure” at accessibility sizes.
    static func columns(at size: DynamicTypeSize) -> Int {
        size >= .accessibility3 ? 1 : size.isAccessibilitySize ? 2 : 3
    }

    private func play() async {
        if reduceMotion {
            filled = items.count
            return
        }
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(0.5))
            for index in 1...items.count {
                withAnimation(.spring(duration: 0.4, bounce: 0.4)) { filled = index }
                try? await Task.sleep(for: .seconds(0.28))
            }
            try? await Task.sleep(for: .seconds(2.9))
            withAnimation(.easeOut(duration: 0.4)) { filled = 0 }
        }
    }
}

#Preview { HealthFillScene().padding() }
