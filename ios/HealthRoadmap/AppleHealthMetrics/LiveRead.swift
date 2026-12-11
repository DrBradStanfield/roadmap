import Foundation

/// The wake and the appearance a page's reads belong to: a new one of either reads again
/// (AC2: each showing reads; Codex R1). Scrolling within one keeps its per-day reads.
struct ReadFor: Equatable {
    let wakes: Int
    let shows: Int
    /// The metric's history removals (Codex R2).
    var removals = 0
}

/// A live page's read from HealthKit (US-56 AC2, AC7a, AC9): one state for Sleep's page and the
/// other metric pages, changed only by `transition`. The data drawn stays on the page; this holds
/// how far its read has got. The erase ticket (US-72 AC10) is checked by the page before it steps.
enum LiveRead: Equatable {
    /// What the page has drawn since it opened.
    enum Drawn: Equatable {
        /// Nothing has landed: the chart has yet to reach the card's reading (N7).
        case never
        /// A removal emptied the page and nothing has landed since (Codex R2).
        case cleared
        case shown
    }

    /// Nothing asked yet.
    case unasked
    /// A read for `asked` is under way. `done`: the last read that finished, nil for none; `hours`:
    /// D's days read for `asked`.
    case reading(asked: ReadFor, done: ReadFor?, drawn: Drawn, hours: Set<Date>)
    /// The read finished: every day (on Sleep, every night) is read; `hours` as above.
    case read(ReadFor, hours: Set<Date>)

    enum Event: Equatable {
        /// A read begins for this wake and showing; `clears`: the history was removed, so nothing
        /// old stays drawn.
        case asked(ReadFor, clears: Bool)
        /// Values were drawn.
        case landed
        /// D's hours for this day were read.
        case dayRead(Date)
        /// Every day (night) was read for this wake and showing.
        case refreshed(ReadFor)
    }

    nonisolated static func transition(_ s: LiveRead, _ e: Event) -> LiveRead {
        switch (s, e) {
        case (_, .asked(let fresh, let clears)):
            return .reading(asked: fresh, done: s.done, drawn: clears ? .cleared : s.drawn, hours: [])
        case (.unasked, .landed), (.unasked, .dayRead):
            return s
        case (.reading(let asked, let done, _, let hours), .landed):
            return .reading(asked: asked, done: done, drawn: .shown, hours: hours)
        case (.read, .landed):
            return s
        case (.reading(let asked, let done, let drawn, let hours), .dayRead(let day)):
            return .reading(asked: asked, done: done, drawn: drawn, hours: hours.union([day]))
        case (.read(let read, let hours), .dayRead(let day)):
            return .read(read, hours: hours.union([day]))
        case (_, .refreshed(let read)):
            return .read(read, hours: s.hours)
        }
    }

    /// Whether the history was removed between `since` and `fresh`.
    nonisolated static func removed(since: ReadFor?, _ fresh: ReadFor) -> Bool {
        since.map { $0.removals != fresh.removals } ?? false
    }

    /// The read under way or finished last; nil before the first.
    var asked: ReadFor? {
        switch self {
        case .unasked: nil
        case .reading(let asked, _, _, _): asked
        case .read(let read, _): read
        }
    }

    /// The last read that finished; nil before the first.
    var done: ReadFor? {
        switch self {
        case .unasked: nil
        case .reading(_, let done, _, _): done
        case .read(let read, _): read
        }
    }

    var drawn: Drawn {
        switch self {
        case .unasked: .never
        case .reading(_, _, let drawn, _): drawn
        case .read: .shown
        }
    }

    var hours: Set<Date> {
        switch self {
        case .unasked: []
        case .reading(_, _, _, let hours), .read(_, let hours): hours
        }
    }

    var isRead: Bool {
        if case .read = self { true } else { false }
    }
}
