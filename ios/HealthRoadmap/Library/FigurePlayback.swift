import SwiftUI

enum FigurePlayback: Equatable, Sendable {
    /// The opening frame, waiting to play.
    case ready
    case playing(run: Int, segment: Int)
    /// The finished frame, at once under Reduce Motion.
    case settled(run: Int)
    /// The tapped step (0-based), during a play or after it.
    case showing(step: Int, run: Int)

    enum Event: Equatable, Sendable {
        case appeared(reduceMotion: Bool)
        case finished(run: Int, segment: Int)
        case replay
        case tapped(step: Int)
    }

    static func transition(_ state: FigurePlayback, _ event: Event, segments: Int) -> FigurePlayback {
        switch (state, event) {
        case (.ready, .appeared(let reduceMotion)):
            reduceMotion ? .settled(run: 1) : .playing(run: 1, segment: 0)
        case (.playing(let run, let segment), .finished(let done, let finished)) where run == done && segment == finished:
            segment + 1 < segments ? .playing(run: run, segment: segment + 1) : .settled(run: run)
        case (.settled(let run), .replay), (.showing(_, let run), .replay):
            .playing(run: run + 1, segment: 0)
        case (.playing(let run, _), .tapped(let step)), (.settled(let run), .tapped(let step)):
            .showing(step: step, run: run)
        case (.showing(let shown, let run), .tapped(let step)):
            shown == step ? .settled(run: run) : .showing(step: step, run: run)
        default:
            state
        }
    }

    /// Each play advances the clock by one. `ends` gives progress at each segment's end.
    func clock(_ ends: [Double]) -> Double {
        switch self {
        case .ready: 0
        case .playing(let run, let segment): Double(run - 1) + ends[min(segment, ends.count - 1)]
        case .settled(let run), .showing(_, let run): Double(run)
        }
    }

    var run: Int {
        switch self {
        case .ready: 1
        case .playing(let run, _), .settled(let run), .showing(_, let run): run
        }
    }

    var markedStep: Int? {
        switch self {
        case .playing(_, let segment): segment
        case .showing(let step, _): step
        case .ready, .settled: nil
        }
    }

    var shownStep: Int? { if case .showing(let step, _) = self { step } else { nil } }

    var canReplay: Bool {
        switch self {
        case .settled, .showing: true
        case .ready, .playing: false
        }
    }

    /// Progress through one play, 0 to 1.
    static func progress(clock: Double, run: Int) -> Double {
        min(max(clock - Double(run - 1), 0), 1)
    }
}

struct FigureStage: View {
    let figure: SceneArt
    let playback: FigurePlayback
    let send: (FigurePlayback.Event) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.listVisibleBottom) private var visibleBottom

    var body: some View {
        let ends = figure.scene.segmentEnds
        let step = playback.shownStep.flatMap { $0 < ends.count ? $0 : nil }
        ZStack {
            // Keep the play on stage under a tapped step so replay starts from the settled clock
            // instead of the first segment's end.
            Clocked(clock: playback.clock(ends), playback: playback, ends: ends, send: send) { SceneDrawing(art: figure, t: $0) }
                .animation(.easeInOut(duration: 0.3)) { $0.opacity(step == nil ? 1 : 0) }
            if let step {
                SceneDrawing(art: figure, t: ends[step])
                    .id(step)
                    .transition(.opacity.animation(.easeInOut(duration: 0.3)))
            }
        }
        .aspectRatio(figure.scene.aspect, contentMode: .fit)
        .frame(maxWidth: .infinity)
        .figureGround(figure)
        .accessibilityElement(children: .ignore)
        .spoken(figure.label)
        .overlay(alignment: .bottomTrailing) {
            if playback.canReplay, !reduceMotion {
                Button { send(.replay) } label: {
                    Image(systemName: "arrow.counterclockwise")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color.secondary)
                        .frame(width: 44, height: 44)
                        .background(Color(.systemBackground).opacity(0.85), in: Circle().inset(by: 4))
                        .contentShape(Rectangle())
                }
                .spoken(figure.replayLabel)
                .transition(.opacity)
            }
        }
        .onGeometryChange(for: Bool.self) { [visibleBottom] in
            let middle = $0.frame(in: .global).midY
            return middle > 0 && middle < visibleBottom ?? .infinity
        } action: { if $0 || reduceMotion { send(.appeared(reduceMotion: reduceMotion)) } }
    }
}

/// Ends each step when its drawing gets there. `withAnimation`'s completion can come at once in a List row's first open.
private struct Clocked<Drawing: View>: View, Animatable {
    var clock: Double
    let playback: FigurePlayback
    let ends: [Double]
    let send: (FigurePlayback.Event) -> Void
    let drawing: (Double) -> Drawing

    nonisolated var animatableData: Double {
        get { clock }
        set { clock = newValue }
    }

    var body: some View {
        drawing(FigurePlayback.progress(clock: clock, run: playback.run))
            .onChange(of: clock >= playback.clock(ends) ? playback : nil, initial: true) { _, reached in
                if case .playing(let run, let segment)? = reached { send(.finished(run: run, segment: segment)) }
            }
    }
}

extension View {
    /// Hide from VoiceOver when the engine gives no label; never invent app copy.
    @ViewBuilder func spoken(_ label: String?) -> some View {
        if let label { accessibilityLabel(label) } else { accessibilityHidden(true) }
    }
}

extension SceneArt {
    @MainActor func send(_ event: FigurePlayback.Event, to playback: Binding<FigurePlayback>) {
        let ends = scene.segmentEnds, now = playback.wrappedValue
        let next = FigurePlayback.transition(now, event, segments: ends.count)
        guard next != now else { return }
        switch next {
        case .playing(_, let segment):
            let length = ends[segment] - (segment == 0 ? 0 : ends[segment - 1])
            withAnimation(.linear(duration: scene.duration * length)) { playback.wrappedValue = next }
        case .settled where now == .ready:
            playback.wrappedValue = next
        case .showing where !now.canReplay:
            // The play stops where it is; a fade would first run on to the finished frame.
            var cut = Transaction()
            cut.disablesAnimations = true
            withTransaction(cut) { playback.wrappedValue = next }
        default:
            withAnimation(.easeInOut(duration: 0.3)) { playback.wrappedValue = next }
        }
    }
}

extension LibraryRead {
    func figure(for section: LibraryReadingSection) -> SceneArt? {
        section.figure.flatMap { figures[$0] }
    }
}

extension View {
    func figureGround(_ figure: SceneArt) -> some View {
        modifier(FigureGround(colours: { (figure.colour("groundTop", $0, $1), figure.colour("groundBottom", $0, $1)) }))
    }
}

private struct FigureGround: ViewModifier {
    let colours: (ColorScheme, ColorSchemeContrast) -> (top: Color, bottom: Color)
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    func body(content: Content) -> some View {
        let (top, bottom) = colours(scheme, contrast)
        content
            .background(LinearGradient(colors: [top, bottom], startPoint: .top, endPoint: .bottom))
            .clipShape(RoundedRectangle.cardShape)
    }
}
