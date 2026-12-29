import SwiftUI

/// Where a My health List row sits: straight on its topic's colour, or as one part of a white card.
enum BandRow: Equatable {
    case bare, whole, top, middle, bottom

    static let margin: CGFloat = 16
    /// Half the gap between two cards: each card brings its own half.
    static let halfGap: CGFloat = 6

    /// A card row's part, from its place in the card.
    init(_ index: Int, of count: Int) {
        self = switch (index == 0, index >= count - 1) {
        case (true, true): .whole
        case (true, false): .top
        case (false, false): .middle
        case (false, true): .bottom
        }
    }

    var gaps: (above: CGFloat, below: CGFloat) {
        (above: self == .whole || self == .top ? Self.halfGap : 0, below: self == .whole || self == .bottom ? Self.halfGap : 0)
    }

    /// The card's outline over this row; nil on the bare band.
    var shape: UnevenRoundedRectangle? { self == .bare ? nil : shape(radius: RoundedRectangle.cardShape.cornerSize.width) }

    func shape(radius: CGFloat) -> UnevenRoundedRectangle {
        let (above, below) = (gaps.above > 0 ? radius : 0, gaps.below > 0 ? radius : 0)
        return UnevenRoundedRectangle(topLeadingRadius: above, bottomLeadingRadius: below, bottomTrailingRadius: below, topTrailingRadius: above, style: .continuous)
    }

    /// A hairline parts this row from the one below it in the same card.
    var hairline: Bool { self == .top || self == .middle }
}

extension View {
    /// Every row of My health's plain List takes this, so the colour runs edge to edge with no gap.
    /// `padding` insets the content from the card's sides, for a row that does not pad itself.
    func bandRow(_ part: BandRow, padding: CGFloat = 0, hairline: Bool = true) -> some View {
        modifier(BandRowModifier(part: part, padding: padding, hairline: hairline && part.hairline))
    }
}

private struct BandRowModifier: ViewModifier {
    let part: BandRow
    let padding: CGFloat
    let hairline: Bool
    /// Read here: List does not hand a row's environment to its background.
    @Environment(\.topicBand) private var band

    func body(content: Content) -> some View {
        content
            .listRowInsets(EdgeInsets(top: part.gaps.above, leading: BandRow.margin + padding, bottom: part.gaps.below, trailing: BandRow.margin + padding))
            .listRowSeparator(.hidden)
            .listRowBackground(BandGround(part: part, band: band, hairline: hairline))
    }
}

extension EnvironmentValues {
    /// The colour behind a topic's rows; the page's own outside a topic.
    @Entry var topicBand = Color(.systemGroupedBackground)
}

/// Drawn by the row itself, never from a measured neighbour, so a row List has not made yet leaves no hole.
private struct BandGround: View {
    let part: BandRow
    let band: Color
    let hairline: Bool

    var body: some View {
        band.overlay {
            if let shape = part.shape {
                shape.fill(Color(.secondarySystemGroupedBackground))
                    .overlay(alignment: .bottom) { if hairline { Divider().padding(.horizontal, 16) } }
                    .padding(EdgeInsets(top: part.gaps.above, leading: BandRow.margin, bottom: part.gaps.below, trailing: BandRow.margin))
            }
        }
    }
}

/// One white card with a List row for each item. `above` and `below` count the card's rows the caller adds around them; `padding` and `hairline` are `bandRow`'s.
struct BandCard<Item: Identifiable, Row: View>: View {
    let items: [Item]
    let above: Int
    let below: Int
    let padding: CGFloat
    let hairline: (Item) -> Bool
    @ViewBuilder let row: (Item) -> Row

    init(_ items: [Item], above: Int = 0, below: Int = 0, padding: CGFloat = 0, hairline: @escaping (Item) -> Bool = { _ in true },
         @ViewBuilder row: @escaping (Item) -> Row) {
        (self.items, self.above, self.below, self.padding, self.hairline, self.row) = (items, above, below, padding, hairline, row)
    }

    var body: some View {
        ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
            row(item).bandRow(BandRow(above + index, of: above + items.count + below), padding: padding, hairline: hairline(item))
        }
    }
}

/// Quiet words on the band itself, under or over a card.
struct BandNote<Words: View>: View {
    @ViewBuilder let words: Words

    var body: some View {
        VStack(alignment: .leading, spacing: 6) { words }
            .font(.footnote)
            .foregroundStyle(Color.status(nil))
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 4)
            .bandRow(.bare, padding: 16)
    }
}

/// A card's last row, which adds to it.
struct AddRow: View {
    @ScaledMetric(relativeTo: .title2) private var side: CGFloat = 44
    let title: String
    let add: () -> Void

    var body: some View {
        Button(action: add) {
            HStack(spacing: 8) {
                Image(systemName: "plus.circle.fill").font(.title2).frame(width: side - 16, alignment: .leading)
                Text(title)
            }
            .foregroundStyle(Color.accentColor)
        }
        .buttonStyle(CardRowStyle())
    }
}

/// In a list, iOS wraps a label's words under its icon at the largest text sizes.
struct BesideIcon: LabelStyle {
    @ScaledMetric(relativeTo: .body) private var iconWidth: CGFloat = 24
    @Environment(\.dynamicTypeSize) private var typeSize

    @ViewBuilder
    func makeBody(configuration: Configuration) -> some View {
        if typeSize.isAccessibilitySize {
            HStack(alignment: .firstTextBaseline, spacing: 14) {
                configuration.icon.frame(width: iconWidth)
                configuration.title
            }
        } else {
            Label(configuration)
        }
    }
}

/// A whole row of a card as one button, at least 44 points tall.
struct CardRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.5 : 1)
    }
}
