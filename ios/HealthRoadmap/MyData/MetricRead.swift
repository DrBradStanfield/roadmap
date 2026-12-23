import Foundation

@MainActor
enum MetricRead {
    enum Read {
        case reading(revision: Int)
        case empty(revision: Int)
        case failed(revision: Int)
        case chart(revision: Int, ChartData)
    }

    enum ReadEvent {
        case asked(revision: Int)
        /// Use the revision the read was asked for. Nil means the read failed.
        case landed(revision: Int, ChartData?)
    }

    nonisolated static func transition(_ s: Read, _ e: ReadEvent) -> Read {
        switch (s, e) {
        case (.reading, .asked(let revision)), (.empty, .asked(let revision)), (.failed, .asked(let revision)), (.chart, .asked(let revision)):
            return .reading(revision: revision)
        case (.reading(let asked), .landed(let revision, let chart)):
            guard revision == asked else { return s }
            guard let chart else { return .failed(revision: revision) }
            return chart.history.rows.isEmpty ? .empty(revision: revision) : .chart(revision: revision, chart)
        case (.empty, .landed), (.failed, .landed), (.chart, .landed):
            return s
        }
    }

    enum Page {
        case chart(ChartData)
        case noDataYet
        case guideOnly
        case failed(Failure)
        case problem(RecordProblem)
    }

    enum Failure: Equatable {
        case stillInRecord
        case noneShown
        case unknown
    }

    /// `screenHasReading`: nil when no screen was drawn or it predates an erase.
    nonisolated static func page(_ read: Read, revision: Int, problem: RecordProblem?, kept: ChartData?, hasReadings: Bool,
                                 screenHasReading: Bool?) -> Page {
        if let problem { return .problem(problem) }
        switch read {
        // An erase can drop `kept` without moving `revision`. Never draw erased values.
        case .chart(revision, let chart) where kept != nil: return .chart(chart)
        case .empty(revision): return .noDataYet
        case .failed(revision):
            // A failed read alone cannot establish "No data yet". That could invite a duplicate.
            guard let held = screenHasReading ?? kept.map({ !$0.history.rows.isEmpty }) else { return .failed(.unknown) }
            return .failed(held ? .stillInRecord : .noneShown)
        case .reading, .empty, .failed, .chart:
            if let kept, !kept.history.rows.isEmpty { return .chart(kept) }
            return hasReadings ? .guideOnly : .noDataYet
        }
    }

    nonisolated static func couldNotRead(_ label: String, stillInRecord: Bool) -> String {
        let read = "Your \(label) values could not be read."
        return stillInRecord ? read + " They are still in your record." : read
    }
}
