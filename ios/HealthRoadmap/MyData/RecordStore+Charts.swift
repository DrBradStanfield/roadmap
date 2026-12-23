import Foundation

extension RecordStore {
    struct Stamp: Equatable {
        let revision: Int
        let draws: Int?
    }

    struct KeptHistory {
        let stamp: Stamp
        let chart: ChartData
    }

    /// For "lab", `metric` is the lab series key. Keep it apart from a core metric of the same name.
    func chart(for metric: String, series: String? = nil) async -> ChartData? {
        guard Self.chartsAllowed(hold) else { return nil }
        let stamp = self.stamp(series)
        let key = Self.historyKey(metric, series)
        if let kept = histories[key], kept.stamp == stamp { return kept.chart }
        let chart: ChartData?
        if let read = reading[key], read.stamp == stamp {
            chart = await read.task.value
        } else {
            let (units, record, deviceId, engine) = (unitChoices.json, recordJSON, deviceId, engine)
            let task = Task {
                (try? await engine.history(recordJSON: record, metric: metric, now: .now, deviceId: deviceId, units: units, series: series)).map(ChartData.init)
            }
            reading[key] = (stamp, task)
            chart = await task.value
            if reading[key]?.stamp == stamp { reading[key] = nil }
        }
        // An erase whose draw failed moves no stamp. Never return a chart from the record it replaced.
        guard hold != .predatesErase else { return nil }
        guard stamp == self.stamp(series) else {
            // The page won't ask again after a redraw without a new revision.
            return stamp.revision == revision ? await self.chart(for: metric, series: series) : chart
        }
        histories = histories.filter { $0.value.stamp.revision == stamp.revision }
        histories[key] = chart.map { KeptHistory(stamp: stamp, chart: $0) }
        return chart
    }

    /// Waist-to-height reads the plan for the day drawn.
    private func stamp(_ series: String?) -> Stamp {
        Stamp(revision: revision, draws: series == "whtr" ? draws : nil)
    }

    /// Never read a chart from an unreadable record or one an erase replaced.
    nonisolated static func chartsAllowed(_ hold: Hold) -> Bool {
        switch hold {
        case .readable, .heldUndrawn, .empty: true
        case .unreadable, .predatesErase: false
        }
    }

    nonisolated static func historyKey(_ metric: String, _ series: String?) -> String {
        series.map { "\($0):\(metric)" } ?? metric
    }

    /// The chart may trail the record by one engine call.
    func shownChart(for metric: String, series: String? = nil) -> ChartData? {
        Self.chartsAllowed(hold) ? histories[Self.historyKey(metric, series)]?.chart : nil
    }

    /// Only a history current for the record and units may open a correction.
    func shownHistory(for metric: String, series: String? = nil) -> MetricHistory? {
        guard Self.chartsAllowed(hold), let kept = histories[Self.historyKey(metric, series)], kept.stamp == stamp(series) else { return nil }
        return kept.chart.history
    }

    /// Never show a value in another unit. Use a lab row's own unit.
    /// For Lp(a), the history must also match the screen's unit.
    func correctionHint(for id: String, metric: String, series: String? = nil, unit: String, on screen: Screen) -> String? {
        guard let history = shownHistory(for: metric, series: series), let row = history.rows.first(where: { $0.id == id }),
              (row.unit ?? history.unit) == unit, metric != "lpa" || history.unit == screen.lpaUnit else { return nil }
        return row.value
    }
}
