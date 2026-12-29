import SwiftUI

/// A suggestion card's drawing, legend and steps (US-77 AC53). Without the drawing the steps stay, as plain words.
struct CardFigureView: View {
    let card: CardFigure
    let art: SceneArt?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var playback = FigurePlayback.ready

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            NumberedSteps(items: card.steps, marked: playback.markedStep, tap: art == nil ? nil : { send(.tapped(step: $0, reduceMotion: reduceMotion)) }, font: .subheadline, lineSpacing: 0)
            if let art {
                FigureStage(figure: art, playback: playback, send: send).padding(.top, 16).padding(.bottom, 10)
                legend(art)
            }
        }
        .padding(.bottom, 6)
    }

    private func send(_ event: FigurePlayback.Event) { art?.send(event, to: $playback) }

    private func legend(_ art: SceneArt) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) {
                ForEach(Array(card.legend.enumerated()), id: \.offset) { index, mark in
                    if index > 0 { Spacer(minLength: 12) }
                    FigureMarkLabel(mark: mark, art: art)
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(card.legend.enumerated()), id: \.offset) { _, mark in FigureMarkLabel(mark: mark, art: art) }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(card.legendLabel)
    }
}

private struct FigureMarkLabel: View {
    let mark: CardFigureMark
    let art: SceneArt
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @ScaledMetric(relativeTo: .footnote) private var side = 11.0

    var body: some View {
        HStack(spacing: 6) {
            let block = mark.shape == .block
            let outline = RoundedRectangle(cornerRadius: block ? 4 : side / 2)
            outline.fill(shade(mark.fill))
                .overlay { if let edge = mark.edge { outline.strokeBorder(shade(edge), lineWidth: 1.5) } }
                .frame(width: block ? side * 14 / 11 : side, height: side)
                .accessibilityHidden(true)
            Text(mark.label).font(.footnote).foregroundStyle(.secondary)
        }
    }

    private func shade(_ shade: CardFigureShade) -> Color { art.colour(shade.colour, scheme, contrast).opacity(shade.opacity ?? 1) }
}

extension EnvironmentValues {
    /// Serves a card's drawing. Nil draws none.
    @Entry var figureEngine: HealthEngine? = nil
}
