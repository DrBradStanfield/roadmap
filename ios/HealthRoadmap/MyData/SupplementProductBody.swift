import SwiftUI

struct SupplementProductBody: View {
    let product: SupplementProductCard
    let words: SupplementListWords
    var confirm: (() -> Void)?
    var close: (() -> Void)?
    @ScaledMetric(relativeTo: .subheadline) private var photoSide: CGFloat = 104

    /// Safety text must come before the evidence points.
    private enum Beside { case head, lines, safety }
    private var beside: Beside {
        if product.headline != nil || product.subline != nil { return .head }
        return product.lines.isEmpty ? .safety : .lines
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if beside == .lines { safety }
            top
            if beside == .head { safety }
            if let confirm {
                Button(words.confirm ?? "Add to my supplements", action: confirm)
                    .font(.subheadline.weight(.semibold))
                    .buttonStyle(.bordered)
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("supplements.confirm")
            }
            ForEach(product.points, id: \.text) { point in
                VStack(alignment: .leading, spacing: 0) {
                    Text(point.text).font(.subheadline).fixedSize(horizontal: false, vertical: true).closeAction(close)
                    EvidenceDetails(reason: nil, guidelines: [], references: point.sources)
                }
            }
            if beside != .lines { lines }
            if let link = product.link, ProductLinks.allows(link.url) {
                Link(destination: link.url) {
                    Text("\(link.label) ↗").font(.subheadline.weight(.semibold)).foregroundStyle(Color.accentColor)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .accessibilityLabel(link.label)
                .accessibilityHint("Opens in your browser")
                .accessibilityIdentifier("supplements.productLink")
            }
            if !product.inside.isEmpty {
                Text(words.inside).font(.subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader)
                VStack(alignment: .leading, spacing: 0) {
                    CardRows(product.inside) { row in
                        if let card = row.card {
                            SuggestionRow(title: row.title, font: .subheadline.weight(.semibold), details: card,
                                          extra: row.note.map { AnyView(Text($0).font(.subheadline).fixedSize(horizontal: false, vertical: true)) })
                        } else {
                            VStack(alignment: .leading, spacing: 4) {
                                SuggestionTitle(title: row.title, font: .subheadline.weight(.semibold))
                                if let note = row.note { Text(note).font(.subheadline).foregroundStyle(.secondary) }
                            }
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(16)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
                .background(Color(.quaternarySystemFill), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var top: some View {
        let text = VStack(alignment: .leading, spacing: 4) {
            switch beside {
            case .head:
                if let headline = product.headline { Text(headline).font(.subheadline.weight(.semibold)).fixedSize(horizontal: false, vertical: true).closeAction(close) }
                if let subline = product.subline { Text(subline).font(.subheadline).fixedSize(horizontal: false, vertical: true).closeAction(close) }
            case .lines: lines
            case .safety: safety
            }
        }
        if let photo = ProductPhoto.image(product.image) {
            HStack(alignment: .center, spacing: 14) {
                Image(uiImage: photo).resizable().scaledToFit()
                    .padding(6)
                    .frame(width: min(photoSide, 112), height: min(photoSide, 112))
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color(.separator), lineWidth: 0.5) }
                    .accessibilityHidden(true)
                text.frame(maxWidth: .infinity, alignment: .leading)
            }
        } else {
            text
        }
    }

    private var lines: some View {
        ForEach(product.lines, id: \.self) { Text($0).font(.subheadline).fixedSize(horizontal: false, vertical: true).closeAction(close) }
    }

    private var safety: some View {
        ForEach(product.safety ?? [], id: \.self) { NoteCallout(text: $0).closeAction(close) }
    }
}

private extension View {
    @ViewBuilder
    func closeAction(_ close: (() -> Void)?) -> some View {
        if let close { accessibilityAction(named: Text("Close")) { close() } } else { self }
    }
}

/// Read the host as written, never percent-decoded, as the engine requires.
enum ProductLinks {
    static let hosts = ["microvitamin.com", "potassiumfiber.com"]

    static func allows(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil, url.port == nil,
              var host = url.host(percentEncoded: true)?.lowercased(),
              !host.isEmpty, host.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "-") }) else { return false }
        if host.hasPrefix("www.") { host.removeFirst(4) }
        return hosts.contains(host)
    }
}

enum ProductPhoto {
    static func image(_ name: String?) -> UIImage? {
        guard let name, let stem = name.split(separator: ".").first else { return nil }
        return UIImage(named: String(stem))
    }
}
