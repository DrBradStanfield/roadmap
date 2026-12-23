import SwiftUI

struct Headline: Equatable {
    struct Part: Hashable {
        let number: String
        let unit: String
    }

    let title: String
    var parts: [Part] = []
    var span = ""
}

struct PageHeadline: View {
    let headline: Headline

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(headline.title).font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if headline.parts.isEmpty { Text("None").font(Self.large) }
                ForEach(headline.parts, id: \.self) { part in
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text(part.number).font(Self.large).monospacedDigit().contentTransition(.numericText())
                        if !part.unit.isEmpty { Text(part.unit).font(.title3).foregroundStyle(.secondary) }
                    }
                }
            }
            if !headline.span.isEmpty { Text(headline.span).font(.subheadline).foregroundStyle(.secondary) }
        }
        .accessibilityElement(children: .combine)
    }

    private static let large = Font.system(.largeTitle, design: .rounded).weight(.semibold)
}

extension View {
    /// The list's default first-section gap is 50 pt.
    func metricPageList(title: String) -> some View {
        listStyle(.insetGrouped)
            .contentMargins(.top, 8, for: .scrollContent)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
    }
}
