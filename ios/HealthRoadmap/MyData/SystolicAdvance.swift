import Foundation

/// Ask the engine for health-core's `bpSysAdvance`. Never copy the rule here.
enum SystolicAdvance: Equatable {
    case idle
    case asking(systolic: String, diastolic: String)
    case pausing(systolic: String)

    enum Event: Equatable {
        /// Pass the diastolic text from when the systolic changed.
        /// A new systolic cancels the previous question or pause.
        case typed(systolic: String, diastolic: String)
        /// Pass the pair the engine judged. `word` is nil if the engine lacks `bpSysAdvance`.
        case judged(systolic: String, diastolic: String, word: BpAdvance?)
        /// Check systolic focus when the pause ends. Leaving and coming back still counts.
        case pauseEnded(systolic: String, focused: Bool)
    }

    /// Must match health-core's ADVANCE_PAUSE_MS.
    static let pause = Duration.milliseconds(800)

    /// `moves` means move focus to the diastolic now.
    static func transition(_ state: Self, _ event: Event) -> (state: Self, moves: Bool) {
        switch (state, event) {
        case (_, .typed(let systolic, let diastolic)):
            return (.asking(systolic: systolic, diastolic: diastolic), false)
        case (.asking(let s, let d), .judged(let systolic, let diastolic, let word)) where s == systolic && d == diastolic:
            switch word {
            case .advance: return (.idle, true)
            case .`defer`: return (.pausing(systolic: systolic), false)
            case .stay, .unknown, nil: return (.idle, false)
            }
        case (.pausing(let s), .pauseEnded(let systolic, let focused)) where s == systolic:
            return (.idle, focused)
        case (.idle, _), (.asking, _), (.pausing, _):
            return (state, false)
        }
    }
}
