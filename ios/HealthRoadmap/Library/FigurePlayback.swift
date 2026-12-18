import SwiftUI

/// A library drawing's playback, one named state changed only through `transition` (table: LibraryFigureTests).
/// It plays once when it first appears, in segments (one per numbered step it goes with, so the step being drawn can
/// be marked), settles on its finished frame and offers a quiet replay. Once settled, tapping a step shows that step's
/// moment; tapping it again returns to the finished frame. Under Reduce Motion it shows the finished frame at once and
/// a step's tap still switches the picture; there is no replay, so the replay button is not shown. Nothing loops while a
/// person reads.
enum FigurePlayback: Equatable, Sendable {
    /// Not yet seen: the opening frame, waiting to play.
    case ready
    /// Playing its `run`-th time, in segment `segment`.
    case playing(run: Int, segment: Int)
    /// On its finished frame after its `run`-th play (or at once, under Reduce Motion).
    case settled(run: Int)
    /// After a play, showing the moment of step `step` (0-based), chosen by a tap.
    case showing(step: Int, run: Int)

    enum Event: Equatable, Sendable {
        /// The drawing came on screen.
        case appeared(reduceMotion: Bool)
        /// The `run`-th play's `segment` finished.
        case finished(run: Int, segment: Int)
        /// Replay was tapped.
        case replay
        /// A numbered step was tapped (0-based).
        case tapped(step: Int)
    }

    /// The next state, for a drawing whose play has `segments` segments.
    static func transition(_ state: FigurePlayback, _ event: Event, segments: Int) -> FigurePlayback {
        switch (state, event) {
        case (.ready, .appeared(let reduceMotion)):
            reduceMotion ? .settled(run: 1) : .playing(run: 1, segment: 0)
        case (.playing(let run, let segment), .finished(let done, let finished)) where run == done && segment == finished:
            segment + 1 < segments ? .playing(run: run, segment: segment + 1) : .settled(run: run)
        case (.settled(let run), .replay), (.showing(_, let run), .replay):
            .playing(run: run + 1, segment: 0)
        case (.settled(let run), .tapped(let step)):
            .showing(step: step, run: run)
        case (.showing(let shown, let run), .tapped(let step)):
            shown == step ? .settled(run: run) : .showing(step: step, run: run)
        default:
            state
        }
    }

    /// Where the drawing's clock runs to: each play moves it on by one from the last whole number, segment by segment
    /// (`ends`, the progress at each segment's end).
    func clock(_ ends: [Double]) -> Double {
        switch self {
        case .ready: 0
        case .playing(let run, let segment): Double(run - 1) + ends[min(segment, ends.count - 1)]
        case .settled(let run), .showing(_, let run): Double(run)
        }
    }

    /// The play the clock belongs to: the drawing's progress is how far the clock has come from this play's start.
    var run: Int {
        switch self {
        case .ready: 1
        case .playing(let run, _), .settled(let run), .showing(_, let run): run
        }
    }

    /// The step marked beside the drawing: the one being drawn, or the one tapped.
    var markedStep: Int? {
        switch self {
        case .playing(_, let segment): segment
        case .showing(let step, _): step
        case .ready, .settled: nil
        }
    }

    /// The step whose moment the drawing shows in place of the play, after a tap.
    var shownStep: Int? { if case .showing(let step, _) = self { step } else { nil } }

    /// Whether the play is over, so a replay is offered.
    var canReplay: Bool {
        switch self {
        case .settled, .showing: true
        case .ready, .playing: false
        }
    }

    /// How far through its play a drawing is, 0 to 1, for a clock part-way to `run`.
    static func progress(clock: Double, run: Int) -> Double {
        min(max(clock - Double(run - 1), 0), 1)
    }
}

/// A library drawing on its ground, as `FigurePlayback` says: the play's progress each frame, or a tapped step's moment.
/// VoiceOver hears one element, "Illustration": the words beside it say what it shows.
struct FigureStage: View {
    let figure: LibraryFigureKey
    let playback: FigurePlayback
    let send: (FigurePlayback.Event) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let step = playback.shownStep.flatMap { $0 < figure.segmentEnds.count ? $0 : nil }
        ZStack {
            // The play stays on stage for the stage's whole life, only hidden under a tapped step's moment, so its clock
            // keeps the settled value and a replay animates from there instead of starting at the first segment's end.
            Clocked(clock: playback.clock(figure.segmentEnds), run: playback.run) { figure.drawing(at: $0) }
                .animation(.easeInOut(duration: 0.3)) { $0.opacity(step == nil ? 1 : 0) }
            if let step {
                figure.drawing(at: figure.segmentEnds[step])
                    .id(step)
                    .transition(.opacity.animation(.easeInOut(duration: 0.3)))
            }
        }
        .aspectRatio(FrameSpace.aspect, contentMode: .fit)
        .frame(maxWidth: .infinity)
        .figureGround()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Illustration")
        .overlay(alignment: .bottomTrailing) {
            if playback.canReplay, !reduceMotion {
                Button { send(.replay) } label: {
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

/// Each drawing health-core names (`libraryReadingJson`'s figure), as this build draws it: its frames and its timing,
/// which live beside each frame's `at(t)`. One this build does not know draws nothing; the words are all still there.
extension LibraryFigureKey {
    /// Whether this build has a drawing for it.
    var drawn: Bool { if case .unknown = self { false } else { true } }

    /// How long one play lasts, in seconds.
    var duration: Double {
        switch self {
        case .waistMeasuring: WaistMeasureFrame.duration
        case .waistHeight: WaistHeightFrame.duration
        case .bloodPressureCuff: BloodPressureFrame.duration
        case .apobParticles: ApoBFrame.duration
        case .unknown: 0
        }
    }

    /// Where each segment of the play ends, 0 to 1; a play with more than one marks the steps it goes with.
    var segmentEnds: [Double] {
        switch self {
        case .waistMeasuring: WaistMeasureFrame.segmentEnds
        case .waistHeight: WaistHeightFrame.segmentEnds
        case .bloodPressureCuff: BloodPressureFrame.segmentEnds
        case .apobParticles: ApoBFrame.segmentEnds
        case .unknown: [1]
        }
    }

    /// Whether a list of `count` steps goes with the play, one segment each: then the step being drawn is marked and a
    /// tap on a step shows its moment. A list of another length is not tied, so no step marks the wrong moment.
    func tiesSteps(_ count: Int) -> Bool { segmentEnds.count > 1 && count == segmentEnds.count }

    /// The drawing at progress `t`, 0 to 1.
    @MainActor @ViewBuilder
    func drawing(at t: Double) -> some View {
        switch self {
        case .waistMeasuring: WaistMeasureDrawing(frame: .at(t))
        case .waistHeight: WaistHeightDrawing(frame: .at(t))
        case .bloodPressureCuff: BloodPressureDrawing(frame: .at(t))
        case .apobParticles: ApoBDrawing(frame: .at(t))
        case .unknown: EmptyView()
        }
    }
}

extension View {
    /// A drawing's ground: the plan cards' rounded shape, a faint wash of the accent from the top.
    func figureGround() -> some View { modifier(FigureGround()) }
}

private struct FigureGround: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    func body(content: Content) -> some View {
        let ink = FigureInk(scheme, contrast)
        content
            .background(LinearGradient(colors: [ink.groundTop, ink.groundBottom], startPoint: .top, endPoint: .bottom))
            .clipShape(RoundedRectangle.cardShape)
    }
}
