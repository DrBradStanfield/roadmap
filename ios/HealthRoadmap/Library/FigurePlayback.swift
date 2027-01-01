import SwiftUI

enum FigurePlayback: Equatable, Sendable {
    static let rest: Duration = .seconds(2)

    case ready
    case playing(run: Int, segment: Int)
    case resting(run: Int)
    case paused(run: Int)
    case away(run: Int)
    case showing(step: Int, run: Int)

    enum Event: Equatable, Sendable {
        case appeared(reduceMotion: Bool)
        case left
        case finished(run: Int, segment: Int)
        case rested(run: Int)
        case pressed
        case tapped(step: Int, reduceMotion: Bool)
    }

    static func transition(_ state: FigurePlayback, _ event: Event, segments: Int) -> FigurePlayback {
        let run = state.run
        let restart = FigurePlayback.playing(run: run + 1, segment: 0)
        return switch (state, event) {
        case (.ready, .appeared(let reduced)):
            reduced ? .paused(run: run) : .playing(run: 1, segment: 0)
        case (.away, .appeared(let reduced)):
            reduced ? .paused(run: run) : restart
        case (.playing(_, let segment), .finished(let done, let finished)) where run == done && segment == finished:
            segment + 1 < segments ? .playing(run: run, segment: segment + 1) : .resting(run: run)
        case (.resting, .rested(let done)) where done == run:
            restart
        case (.playing, .left), (.resting, .left):
            .away(run: run)
        case (.playing, .pressed), (.resting, .pressed):
            .paused(run: run)
        case (.paused, .pressed), (.showing, .pressed):
            restart
        case (.showing(let shown, _), .tapped(let step, let reduced)) where shown == step:
            reduced ? .paused(run: run) : restart
        case (_, .tapped(let step, _)):
            .showing(step: step, run: run)
        default:
            state
        }
    }

    /// Each play advances the clock by one. `ends` gives progress at each segment's end.
    func clock(_ ends: [Double]) -> Double {
        switch self {
        case .ready: 0
        case .playing(let run, let segment): Double(run - 1) + ends[min(segment, ends.count - 1)]
        case .resting(let run), .paused(let run), .away(let run), .showing(_, let run): Double(run)
        }
    }

    var run: Int {
        switch self {
        case .ready: 1
        case .playing(let run, _), .resting(let run), .paused(let run), .away(let run), .showing(_, let run): run
        }
    }

    var markedStep: Int? {
        switch self {
        case .playing(_, let segment): segment
        case .showing(let step, _): step
        case .ready, .resting, .paused, .away: nil
        }
    }

    var shownStep: Int? { if case .showing(let step, _) = self { step } else { nil } }

    var canPress: Bool {
        switch self {
        case .ready, .away: false
        default: true
        }
    }

    /// Progress through one play, 0 to 1.
    static func progress(clock: Double, run: Int) -> Double {
        min(max(clock - Double(run - 1), 0), 1)
    }
}

struct FigureStage: View {
    @Environment(\.phoneWords) private var phoneWords
    let figure: SceneArt
    let playback: FigurePlayback
    let send: (FigurePlayback.Event) -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.listVisibleFrame) private var listFrame
    @State private var visible = false

    private var windowHeight: CGFloat {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.bounds.height }.first ?? 0
    }

    var body: some View {
        let bottom = listFrame?.maxY ?? windowHeight
        let ends = figure.scene.segmentEnds
        let step = playback.shownStep.flatMap { $0 < ends.count ? $0 : nil }
        let canPress = playback.canPress && !reduceMotion
        Clocked(clock: playback.clock(ends), playback: playback, ends: ends, send: send) { progress in
            SceneDrawing(art: figure, t: step.map { ends[$0] } ?? progress)
        }
        .keyframeAnimator(initialValue: 1.0, trigger: [playback.run, step ?? -1]) { view, opacity in
            view.opacity(reduceMotion ? 1 : opacity)
        } keyframes: { _ in
            MoveKeyframe(0)
            LinearKeyframe(1, duration: 0.3)
        }
        .aspectRatio(figure.scene.aspect, contentMode: .fit)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
        .figureGround(figure)
        .contentShape(Rectangle())
        .gesture(TapGesture().onEnded { send(.pressed) }, including: canPress ? .all : .none)
        .accessibilityElement(children: .ignore)
        .spoken(figure.label)
        .accessibilityHint(canPress ? figure.pauseLabel ?? "" : "")
        .accessibilityValue(playback == .paused(run: playback.run) ? phoneWords.guides.paused : "")
        .accessibilityAddTraits(canPress ? .isButton : [])
        .task(id: playback) {
            guard case .resting(let run) = playback, !reduceMotion else { return }
            do { try await Task.sleep(for: FigurePlayback.rest) } catch { return }
            guard !Task.isCancelled else { return }
            send(.rested(run: run))
        }
        .onChange(of: reduceMotion) { _, reduced in
            if reduced {
                send(.left)
                send(.appeared(reduceMotion: true))
            }
        }
        .onGeometryChange(for: Bool.self) { proxy in
            let middle = proxy.frame(in: .global).midY
            return middle > 0 && middle < bottom
        } action: { if bottom > 0 { visible = $0 } }
        .onChange(of: visible) { _, visible in
            send(visible ? .appeared(reduceMotion: reduceMotion) : .left)
        }
        .onChange(of: playback) { _, now in
            if case .playing = now, !visible { send(.left) }
        }
        .onChange(of: listFrame == .zero) { _, covered in
            if visible { send(covered ? .left : .appeared(reduceMotion: reduceMotion)) }
        }
        .onAppear { if visible && bottom > 0 { send(.appeared(reduceMotion: reduceMotion)) } }
        .onDisappear { send(.left) }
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
        default:
            var cut = Transaction()
            cut.disablesAnimations = true
            withTransaction(cut) { playback.wrappedValue = next }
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
