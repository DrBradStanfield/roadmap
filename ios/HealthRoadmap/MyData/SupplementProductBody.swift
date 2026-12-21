import SwiftUI

/// A product's card (US-80 AC8), split from SuggestedSupplements.swift. On top, the photo on the left with the headline
/// and sub-line beside it (owner 2026-12-21: the photo in line with the text; see `beside` for a card with no headline),
/// then the safety text (AC19), the control that adds a row that confirms in its card (AC24, the drink), the
/// evidence points with their sources, its lines, its link, then "What's inside, and why", each row opening its
/// explainer. The engine's words only; the link opens the browser, and only on a listed host (AC21). The web twin:
/// widget-src/src/components/SuggestedSupplements.tsx `ProductBody`.
struct SupplementProductBody: View {
    let product: SupplementProductCard
    let words: SupplementListWords
    /// Adds the row from inside its card, while it is not ticked and confirms here (`confirmInCard`); nil draws nothing.
    var confirm: (() -> Void)?
    /// The opened card's Close, offered to VoiceOver on each of its texts so it is never a swipe through the card away.
    var close: (() -> Void)?
    @ScaledMetric(relativeTo: .subheadline) private var photoSide: CGFloat = 104

    /// What sits beside the photo: the headline and sub-line; with none, the card's short lines (the drink's nutrients,
    /// under its warning); with neither, the safety text (Omega-3). The safety text still comes before the points.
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
                    Text("\(link.label) ↗").font(.subheadline.weight(.medium)).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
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
                            SuggestionRow(title: row.title, details: card,
                                          extra: row.note.map { AnyView(Text($0).font(.subheadline).fixedSize(horizontal: false, vertical: true)) })
                        } else {
                            // A label-only row: nothing to open, so no chevron and no button; its line under it.
                            VStack(alignment: .leading, spacing: 4) {
                                Text(row.title).font(.subheadline.weight(.semibold))
                                if let note = row.note { Text(note).font(.subheadline).foregroundStyle(.secondary) }
                            }
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(16)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
                .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The photo beside the headline and sub-line, centred on them; with no headline, beside the safety text.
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
                // Decorative. On a white tile in both modes, as on the web: the two JPEG photos have a white ground.
                Image(uiImage: photo).resizable().scaledToFit()
                    .padding(6)
                    .frame(width: min(photoSide, 112), height: min(photoSide, 112))
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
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
    /// VoiceOver's "Close" action on an opened card's text (US-80 AC20).
    @ViewBuilder
    func closeAction(_ close: (() -> Void)?) -> some View {
        if let close { accessibilityAction(named: Text("Close")) { close() } } else { self }
    }
}

/// The hosts a product link may open on the iPhone: health-core's PRODUCT_LINK_HOSTS.ios, pinned to it by
/// ios/engine/product-links.test.ts. https only, the host itself or its `www.`, no user, password or port (US-80 AC21).
/// The host is read as written, never percent-decoded, and must be letters, digits, dots and hyphens, as the engine's
/// `productLinkAllowed` requires: both replay product-link-cases.json.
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

/// A product's photo from the asset catalog, by the stem of the engine's file name; nil for a name it does not hold.
enum ProductPhoto {
    static func image(_ name: String?) -> UIImage? {
        guard let name, let stem = name.split(separator: ".").first else { return nil }
        return UIImage(named: String(stem))
    }
}
