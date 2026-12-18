import SwiftUI

/// A library drawing's playback, one named state changed only through `transition` (table: FigurePlaybackTableTests).
/// It plays once when it first appears, settles on its finished frame and offers a quiet replay; under Reduce Motion it
/// shows the finished frame at once. Nothing loops while a person reads.
enum FigurePlayback: Equatable, Sendable {
    /// Not yet seen: the opening frame, waiting to play.
    case ready
    /// Playing its `run`-th time.
    case playing(run: Int)
    /// On its finished frame after its `run`-th play (or at once, under Reduce Motion).
    case settled(run: Int)

    enum Event: Equatable, Sendable {
        /// The drawing came on screen.
        case appeared(reduceMotion: Bool)
        /// The `run`-th play's animation finished.
        case finished(run: Int)
        /// Replay was tapped.
        case replay(reduceMotion: Bool)
    }

    static func transition(_ state: FigurePlayback, _ event: Event) -> FigurePlayback {
        switch (state, event) {
        case (.ready, .appeared(let reduceMotion)): reduceMotion ? .settled(run: 1) : .playing(run: 1)
        case (.playing(let run), .finished(let done)) where run == done: .settled(run: run)
        case (.settled(let run), .replay(reduceMotion: false)): .playing(run: run + 1)
        default: state
        }
    }

    /// The play counter the drawing's clock runs to: each play moves it on by one, from the last whole number.
    var clock: Double {
        switch self {
        case .ready: 0
        case .playing(let run), .settled(let run): Double(run)
        }
    }

    /// The play the clock belongs to: the drawing's progress is how far the clock has come from this play's start.
    var run: Int {
        switch self {
        case .ready: 1
        case .playing(let run), .settled(let run): run
        }
    }

    var settled: Bool { if case .settled = self { true } else { false } }

    /// How far through its play a drawing is, 0 to 1, for a clock part-way to `run`.
    static func progress(clock: Double, run: Int) -> Double {
        min(max(clock - Double(run - 1), 0), 1)
    }
}

/// A library drawing on its soft ground, played by `FigurePlayback`: the drawing gets its progress, 0 to 1, each frame.
/// VoiceOver hears one element, "Illustration": the words beside it say what it shows.
struct FigurePlayer<Drawing: View>: View {
    let duration: Double
    /// Width over height.
    let aspect: CGFloat
    let drawing: (Double) -> Drawing
    @State private var playback = FigurePlayback.ready
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Clocked(clock: playback.clock, run: playback.run, drawing: drawing)
            .aspectRatio(aspect, contentMode: .fit)
            .frame(maxWidth: .infinity)
            .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Illustration")
            .overlay(alignment: .bottomTrailing) {
                if playback.settled, !reduceMotion {
                    Button { send(.replay(reduceMotion: reduceMotion)) } label: {
                        Image(systemName: "arrow.counterclockwise")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Replay")
                    .transition(.opacity)
                }
            }
            .onAppear { send(.appeared(reduceMotion: reduceMotion)) }
    }

    private func send(_ event: FigurePlayback.Event) {
        let next = FigurePlayback.transition(playback, event)
        guard next != playback else { return }
        switch next {
        case .playing(let run):
            withAnimation(.linear(duration: duration)) { playback = next } completion: { send(.finished(run: run)) }
        case .settled where playback == .ready:
            // Reduce Motion: the finished frame at once, nothing moving.
            playback = next
        default:
            // A finished play: only the replay button fades in; the clock is already there.
            withAnimation(.easeOut(duration: 0.25)) { playback = next }
        }
    }
}

/// Hands the drawing its progress while the clock animates: the clock is the one animated value, and the run says
/// which play it belongs to, so a replay starts from the opening frame.
private struct Clocked<Drawing: View>: View, Animatable {
    var clock: Double
    let run: Int
    let drawing: (Double) -> Drawing

    nonisolated var animatableData: Double {
        get { clock }
        set { clock = newValue }
    }

    var body: some View { drawing(FigurePlayback.progress(clock: clock, run: run)) }
}

extension FigurePlayback {
    /// Smooth 0-to-1 progress of `t` across `start...end`: 0 before, 1 after, eased between. A drawing's phases use it.
    static func ease(_ t: Double, _ start: Double, _ end: Double) -> Double {
        let x = min(max((t - start) / (end - start), 0), 1)
        return x * x * (3 - 2 * x)
    }
}
