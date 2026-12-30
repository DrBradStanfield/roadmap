import SwiftUI

/// One List row of a suggested supplement. An opened product is a row for each thing inside it: List holds what lies
/// under a growing row still, so one tall row pushed a tapped heading off the screen.
struct SupplementPiece: Identifiable {
    enum Part: Equatable {
        case head
        case inside(SupplementInsideRow, BandRow)
        case dose
    }

    let row: SupplementListRow
    let part: Part
    /// The supplement ends here, so a line parts it from the next.
    var last = false

    /// The head's is the row's own key, which the list scrolls to.
    var id: String {
        switch part {
        case .head: row.key
        case .inside(let inside, _): "\(row.key).inside.\(inside.id)"
        case .dose: "\(row.key).dose"
        }
    }

    static func pieces(_ rows: [SupplementListRow], open: Set<String>, dosed: (SupplementListRow) -> Bool) -> [SupplementPiece] {
        rows.flatMap { row in
            let inside = open.contains(row.key) ? row.product?.inside ?? [] : []
            var parts = [Part.head] + inside.enumerated().map { .inside($1, BandRow($0, of: inside.count)) }
            if dosed(row) { parts.append(.dose) }
            return parts.enumerated().map { SupplementPiece(row: row, part: $1, last: $0 == parts.count - 1) }
        }
    }
}

/// Which suggested supplements are open, and where the long one on screen starts and ends.
@MainActor
@Observable
final class OpenProducts {
    /// Of the rows List has drawn. A row it drops takes its frame along, so none goes stale off screen.
    private struct Span {
        var title: CGFloat?
        var feet: [String: CGFloat] = [:]
    }

    private(set) var open: Set<String> = []
    /// The open product whose title is off the top while its foot is under the screen: it shows the floating Close.
    private(set) var floating: String?
    @ObservationIgnored private var spans: [String: Span] = [:]
    /// The list's visible top and the screen's foot.
    @ObservationIgnored var bounds: (top: CGFloat, foot: CGFloat) = (0, 0)

    func set(_ key: String, open now: Bool) {
        spans[key] = now ? Span() : nil
        if now { open.insert(key) } else { open.remove(key) }
        settle()
    }

    /// Nil once the row is gone. Rows under the title are drawn only while it is above them.
    func title(_ key: String, endsAt y: CGFloat?) { change(key) { $0.title = y } }
    func foot(_ piece: SupplementPiece, at y: CGFloat?) { change(piece.row.key) { $0.feet[piece.id] = y } }

    private func change(_ key: String, _ edit: (inout Span) -> Void) {
        guard var span = spans[key] else { return }
        edit(&span)
        spans[key] = span
        settle()
    }

    private func settle() {
        let next = spans.first { _, span in
            span.title.map { $0 <= bounds.top } ?? true && span.feet.values.contains { $0 > bounds.foot }
        }?.key
        if next != floating { floating = next }
    }
}

/// List guesses an opening row, and the page's tall closing notes, short until it has measured them. Near the end the
/// page would run out and the tapped heading slide down, so it gets room: plenty while a product opens or closes, less after.
struct FootRoom: ViewModifier {
    let products: OpenProducts
    @State private var measured: Set<String> = []
    @ScaledMetric(relativeTo: .footnote) private var notes: CGFloat = 130

    private var room: CGFloat {
        if products.open != measured { return notes * 4 }
        return products.open.isEmpty ? 12 : notes
    }

    func body(content: Content) -> some View {
        content
            .contentMargins(.bottom, room, for: .scrollContent)
            .task(id: products.open) {
                try? await Task.sleep(for: .seconds(0.6))
                if !Task.isCancelled { withAnimation(.opening) { measured = products.open } }
            }
    }
}

extension Animation {
    static let opening = Animation.spring(duration: 0.35, bounce: 0.2)
}

struct SuggestedSupplementRow: View {
    let piece: SupplementPiece
    let words: SupplementListWords
    let products: OpenProducts
    let busy: Bool
    let tick: (Bool) -> Void
    /// The saved entry whose dose the row shows.
    let dose: SupplementsView.Row?
    let rename: (String) -> Void
    let openDose: (SupplementsView.Row) -> Void
    @ScaledMetric(relativeTo: .headline) private var titleLine: CGFloat = 22
    @ScaledMetric(relativeTo: .footnote) private var closeRoom: CGFloat = 68
    @Environment(\.dynamicTypeSize) private var typeSize

    private var row: SupplementListRow { piece.row }

    var body: some View {
        content
            .environment(\.linkRoom, typeSize.isAccessibilitySize ? 0 : closeRoom)
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { products.foot(piece, at: $0) }
            .onDisappear { products.foot(piece, at: nil) }
    }

    @ViewBuilder
    private var content: some View {
        switch piece.part {
        case .head: head
        case .inside(let inside, let place): SupplementInside(row: inside, place: place)
        case .dose:
            if let dose {
                VStack(alignment: .leading, spacing: 8) {
                    Button { openDose(dose) } label: { SupplementRow(row: dose, named: dose.name != row.name).frame(minHeight: 44) }
                        .buttonStyle(.plain)
                    WhichOne(words: words, saved: dose.name == row.name ? "" : dose.name, rename: rename)
                }
                .padding(.leading, 52)
                .padding([.trailing, .bottom], 16)
            }
        }
    }

    private var head: some View {
        let open = products.open.contains(row.key)
        return SuggestionRow(title: row.title, line: open ? nil : row.line, details: row.card,
                             extra: row.product.map { product in
                                 AnyView(SupplementProductBody(product: product, words: words,
                                                               confirm: row.confirmInCard == true && !row.ticked ? { tick(true) } : nil,
                                                               close: { withAnimation(.opening) { products.set(row.key, open: false) } }))
                             },
                             lead: AnyView(SupplementTick(title: row.title, ticked: row.ticked, busy: busy, line: titleLine, action: tapTick)
                               .padding(.leading, -16).padding(.trailing, 8)),
                             open: Binding(get: { open }, set: { products.set(row.key, open: $0) }),
                             detailOverlay: AnyView(Color.clear.allowsHitTesting(false).onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minY } action: {
                                 products.title(row.key, endsAt: $0)
                             }.onDisappear { products.title(row.key, endsAt: nil) }))
    }

    /// When confirmation is required, the card's warning must come before the save.
    private func tapTick() {
        if !row.ticked, row.confirmInCard == true {
            withAnimation(.opening) { products.set(row.key, open: true) }
        } else {
            tick(!row.ticked)
        }
    }
}

/// One line of "What's inside", on its part of the grey panel.
private struct SupplementInside: View {
    let row: SupplementInsideRow
    let place: BandRow

    private func note(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
            if let references = row.sources, !references.isEmpty {
                EvidenceDetails(reason: nil, guidelines: [], references: references)
            }
        }
    }

    var body: some View {
        Group {
            if let card = row.card {
                SuggestionRow(title: row.title, font: .subheadline.weight(.semibold), details: card,
                              extra: row.note.map { AnyView(note($0)) })
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    SuggestionTitle(title: row.title, font: .subheadline.weight(.semibold))
                    if let text = row.note { note(text).foregroundStyle(.secondary) }
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .overlay(alignment: .bottom) { if place.hairline { Divider().padding(.horizontal, 16) } }
        .background(Color(.quaternarySystemFill), in: place.shape(radius: 12))
        .padding(.horizontal, 16)
        .padding(.bottom, place.hairline ? 0 : 16)
    }
}

/// The way out of a long opened product, on the card's own colour down to the screen's foot, so no words run under it.
struct FloatingClose: View {
    let products: OpenProducts
    let list: SupplementList?
    let close: (String) -> Void
    /// The tap height. The capsule is drawn smaller.
    @ScaledMetric(relativeTo: .footnote) private var height: CGFloat = 44

    var body: some View {
        if let key = products.floating, let row = ((list?.rows ?? []) + (list?.group?.rows ?? [])).first(where: { $0.key == key }) {
            let ground = Color(.secondarySystemGroupedBackground)
            VStack(spacing: 0) {
                LinearGradient(colors: [ground.opacity(0), ground], startPoint: .top, endPoint: .bottom).frame(height: 20).allowsHitTesting(false)
                Button { close(row.key) } label: {
                    Text("Close").font(.footnote.weight(.semibold)).foregroundStyle(Color.onAccent)
                        .padding(.horizontal, 14).padding(.vertical, 7)
                        .background(Color.accentColor, in: Capsule())
                        .shadow(color: .black.opacity(0.2), radius: 3, y: 1)
                        .frame(minWidth: 44, minHeight: height)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close \(row.title)")
                .accessibilityIdentifier("supplements.floatingClose")
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.trailing, 16)
                .padding(.bottom, 4)
                .background(ground.ignoresSafeArea(edges: .bottom))
            }
            .padding(.horizontal, BandRow.margin)
        }
    }
}
