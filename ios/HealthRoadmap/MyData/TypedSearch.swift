/// A list searched as the person types. The engine answers a moment later, so the list keeps the last
/// finished answer until the next one lands.
enum TypedSearch<Query: Equatable, Rows: Equatable>: Equatable {
    struct Answer: Equatable {
        let query: Query
        /// Nil when the search could not run.
        let rows: Rows?

        /// A row may be picked only while its answer is for the words typed now.
        func fits(_ typed: Query) -> Bool { query == typed }
    }

    case searching(Query, shown: Answer)
    case found(Query, Rows)
    case unavailable(Query)

    enum Event {
        case asked(Query)
        /// Nil rows mean the search could not run.
        case answered(Query, Rows?)
    }

    var shown: Answer {
        switch self {
        case .searching(_, let shown): shown
        case .found(let query, let rows): Answer(query: query, rows: rows)
        case .unavailable(let query): Answer(query: query, rows: nil)
        }
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        case (_, .asked(let query)): .searching(query, shown: state.shown)
        case (.searching(let query, _), .answered(let asked, let rows)) where asked == query:
            if let rows { .found(query, rows) } else { .unavailable(query) }
        default: state
        }
    }

    mutating func send(_ event: Event) { self = Self.transition(self, event) }
}
