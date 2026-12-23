import Foundation

/// Read again on each wake or appearance. Scrolling keeps the per-day reads.
struct ReadFor: Equatable {
    let wakes: Int
    let shows: Int
    /// The metric's history removals.
    var removals = 0
}

/// The page must check the erase ticket before each transition.
enum LiveRead: Equatable {
    enum Drawn: Equatable {
        /// The chart has yet to reach the card's reading.
        case never
        /// A removal emptied the page and nothing has landed since.
        case cleared
        case shown
    }

    case unasked
    /// `done` is the last read that finished, nil for none.
    /// `hours` holds the days whose hourly values were read for `asked`.
    case reading(asked: ReadFor, done: ReadFor?, drawn: Drawn, hours: Set<Date>)
    /// Every day (on Sleep, every night) has been read.
    case read(ReadFor, hours: Set<Date>)

    enum Event: Equatable {
        /// `clears` means history was removed, so nothing old stays drawn.
        case asked(ReadFor, clears: Bool)
        /// Values were drawn.
        case landed
        /// Hourly values for this day were read.
        case dayRead(Date)
        /// Every day or night was read for this wake and showing.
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

    nonisolated static func removed(since: ReadFor?, _ fresh: ReadFor) -> Bool {
        since.map { $0.removals != fresh.removals } ?? false
    }

    /// The read under way or finished last, nil before the first.
    var asked: ReadFor? {
        switch self {
        case .unasked: nil
        case .reading(let asked, _, _, _): asked
        case .read(let read, _): read
        }
    }

    /// The last read that finished, nil before the first.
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
