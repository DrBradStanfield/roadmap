import Charts
import SwiftUI

/// One plotted value: a day and a number in a series. Most metrics have one
/// series; blood pressure has systolic and diastolic.
struct ChartPoint: Identifiable {
    let id: String
    let date: Date
    let value: Double
    let series: String
    /// A lab result printed as a limit (US-12 AC20): plotted at its bound, hollow, and left
    /// out of the line. `label` is the engine's "< 2.0", what VoiceOver reads for it.
    var limit = false
    var label: String? = nil
    /// The row's printed number ("160"), what VoiceOver speaks for an exact point; nil for a limit.
    var text: String? = nil

    /// Plot the engine's numbers: a pressure's stored halves, else each row's `number` or limit `bound`. A row
    /// without them (an engine older than the app's own, which it never runs) plots nothing; its text is never read as one.
    static func points(_ history: MetricHistory) -> [ChartPoint] {
        // Units that vary between reports draw no line: one would compare unlike numbers (US-21 AC3a).
        guard history.unitsNote == nil else { return [] }
        return history.rows.filter(\.isActive).flatMap { row -> [ChartPoint] in
            guard let date = DayText.date(row.day) else { return [] }
            if history.metric == MyData.bloodPressure {
                // A half printed as a limit is drawn as a lab limit is: hollow, off its line (US-12 AC20a).
                return [("Systolic", row.systolicValue, row.systolic, row.systolicLimit), ("Diastolic", row.diastolicValue, row.diastolic, row.diastolicLimit)].compactMap { series, value, text, limit in
                    value.map { ChartPoint(id: row.id + series, date: date, value: $0, series: series, limit: limit != nil, label: limit, text: limit == nil ? text : nil) }
                }
            }
            if let bound = row.bound {
                return [ChartPoint(id: row.id, date: date, value: bound, series: history.label, limit: true, label: row.value)]
            }
            // The engine's own number, unrounded: its text may round 0.001 to "0" (review R5).
            return row.number.map { [ChartPoint(id: row.id, date: date, value: $0, series: history.label, text: row.value)] } ?? []
        }
    }
}

/// A recorded medication change on a chart: a dashed rule on its day (US-25 AC9b).
struct ChartMarker: Identifiable, Equatable {
    let id: String
    let date: Date
    /// The list's row: "20 Oct 2026: Recorded start: Atorvastatin 20mg", built once, not per redraw.
    let text: String
}

/// A history's chart inputs, built once per history the engine answers, never on a redraw:
/// a scrub redraws the page many times a second.
struct ChartData {
    let history: MetricHistory
    let points: [ChartPoint]
    /// Each point's day, in the points' order.
    let days: [Date]
    /// The recorded medication changes the chart marks, each on its day (US-25 AC9b).
    let markers: [ChartMarker]
    /// The oldest and newest of those days and the markers' (the web's chart range includes
    /// them, US-06 AC4); nil with no values.
    let first: Date?, last: Date?
    /// The range the page opens on for those days.
    let opening: ChartRange
    /// Each day's active value, for the scrub's callout: looked up, never found by parsing
    /// every row's day on each frame of a scrub.
    let activeRows: [Date: MetricHistory.Row]

    init(_ history: MetricHistory) {
        self.history = history
        points = ChartPoint.points(history)
        days = points.map(\.date)
        markers = history.medicationMarkers.compactMap { marker in
            DayText.date(marker.day).map { ChartMarker(id: marker.id, date: $0, text: "\(DayText.short(marker.day)): \(marker.label)") }
        }
        let spanned = days.isEmpty ? [] : days + markers.map(\.date)
        (first, last) = (spanned.min(), spanned.max())
        opening = ChartRange.opening(for: spanned)
        // The first active row for a day wins, as `rows.first` would pick it.
        activeRows = Dictionary(history.rows.filter(\.isActive).compactMap { row in DayText.date(row.day).map { ($0, row) } },
                                uniquingKeysWith: { first, _ in first })
    }
}

/// The metric page's chart (US-25 AC17), drawn as Apple Health draws one: a
/// line through the values, and a finger dragged across it picks the nearest
/// day, marked by a rule with a callout of its value and date. No target band:
/// the engine gives the app no range to shade, and Swift invents none. The web
/// twin is the chart in widget-src/src/components/HistoryPanel.tsx. Drawn only for a
/// chart with values.
struct MetricChart: View {
    let chart: ChartData
    /// A range's length: the chart shows that much and scrolls across the rest, as
    /// Apple Health's does.
    let window: TimeInterval
    /// The first day a scrolling chart shows.
    @Binding var scrolledTo: Date
    /// The scrubbed day, shared so the page can hide its headline under the callout.
    @Binding var selected: Date?
    @State private var finger: Date?
    @Environment(\.dynamicTypeSize) private var textSize

    /// A little past the newest value, so its point is drawn whole at the right edge.
    nonisolated static func margin(window: TimeInterval) -> TimeInterval { max(86_400, window / 30) }

    /// What the chart shows at once; the scrub filter must use the same length.
    nonisolated static func visibleLength(window: TimeInterval) -> TimeInterval { window + margin(window: window) }

    /// The days a scrubbing finger may pick: those in view.
    nonisolated static func inView(_ days: [Date], scrolledTo: Date, window: TimeInterval) -> [Date] {
        let end = scrolledTo.addingTimeInterval(visibleLength(window: window))
        return days.filter { $0 >= scrolledTo && $0 <= end }
    }

    /// Each metric's own graph colour (Brad 2026-10-23): colour lives only in the chart,
    /// on the metric page and its card's trend line; a card's name stays plain. No two
    /// metrics share a hue; blood pressure's two lines are related reds. A metric with
    /// none falls back to the accent colour. Every caller reads it here (US-25 AC17).
    nonisolated static func colors(for metric: String) -> [Color] {
        palette[metric] ?? [.accentColor]
    }

    /// Every lab test beyond the core ones shares one slate, the web's (MyDataRows.tsx LAB_TINT), as PSA's.
    nonisolated static var labTint: Color { palette["psa"]![0] }

    /// Hand-chosen pairs, light then dark, 0xRRGGBB: each reads as a line on its card (3:1,
    /// MyDataLayoutTests) and is calmer in dark mode (Brad 2026-10-23). Built once. The light
    /// values the web also draws are health-core's metric-tint.ts, pinned by SharedConstantsTableTests (US-25 AC42).
    nonisolated static let palette: [String: [Color]] = [
        "weight": [Color(light: 0xAF52DE, dark: 0xBE88DA)],
        "waist": [Color(light: 0x5856D6, dark: 0x8684CF)],
        MyData.bloodPressure: [Color(light: 0xFF3B30, dark: 0xE6817B), Color(light: 0xD37A70, dark: 0xDAA39C)],
        "hba1c": [Color(light: 0xD07A00, dark: 0xE6B261)],
        "ldl": [Color(light: 0x007AFF, dark: 0x61A3E6)],
        "apob": [Color(light: 0x2E9ED2, dark: 0x92CDE6)],
        "total_cholesterol": [Color(light: 0x2A9BB0, dark: 0x73BDCA)],
        "hdl": [Color(light: 0x2CA84B, dark: 0x65BC7B)],
        "triglycerides": [Color(light: 0xB28F00, dark: 0xE6CF61)],
        "creatinine": [Color(light: 0xA2845E, dark: 0x9B8B76)],
        "lpa": [Color(light: 0xB2598C, dark: 0xA0708C)],
        "psa": [Color(light: 0x6680A6, dark: 0x738195)],
        "height": [Color(light: 0x8E8E93, dark: 0x828284)],
        // US-56, read live from Apple Health (AppleHealthMetrics/): heart red, sleep teal, activity orange.
        "resting_heart_rate": [Color(light: 0xA8323E, dark: 0xC98C93)],
        "sleep": [Color(light: 0x0E8A86, dark: 0x5EC2BC)],
        "vo2_max": [Color(light: 0xB35C00, dark: 0xE0A46A)],
        "steps": [Color(light: 0xD9480F, dark: 0xF0985E)],
    ]

    /// Each series' stroke, in the colours' order: blood pressure's second line is dashed, so its two lines differ in
    /// more than two related reds (US-73 AC22); the legend draws the same strokes.
    nonisolated static func lineStyles(for metric: String) -> [StrokeStyle] {
        let solid = StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round)
        return metric == MyData.bloodPressure ? [solid, StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round, dash: [6, 4])] : [solid]
    }

    /// An exact value's dot, and a limit's hollow ring at its bound (US-12 AC20).
    nonisolated static let valueSymbol = AnyChartSymbolShape(BasicChartSymbolShape.circle)
    nonisolated static let limitSymbol = AnyChartSymbolShape(BasicChartSymbolShape.circle.strokeBorder(lineWidth: 2))

    /// The web's indigo for a recorded medication change (#6366f1), lifted in dark mode.
    nonisolated static let markerColor = Color(light: 0x6366F1, dark: 0x818CF8)

    var body: some View {
        Chart {
            // A limit is no exact value: the line runs through the exact ones only (US-12 AC20).
            ForEach(chart.points.filter { !$0.limit }) { point in
                LineMark(x: .value("Day", point.date, unit: .day), y: .value(chart.history.unit, point.value))
                    .foregroundStyle(by: .value("Reading", point.series))
                    .lineStyle(by: .value("Reading", point.series))
                    .interpolationMethod(.linear)
            }
            ForEach(chart.points) { point in
                PointMark(x: .value("Day", point.date, unit: .day), y: .value(chart.history.unit, point.value))
                    .foregroundStyle(by: .value("Reading", point.series))
                    .symbol(point.limit ? Self.limitSymbol : Self.valueSymbol)
                    .symbolSize(point.date == selected ? 90 : 30)
            }
            // The web's medication pins (HistoryPanel.tsx): read by VoiceOver from the list below the chart.
            ForEach(chart.markers) { marker in
                RuleMark(x: .value("Day", marker.date, unit: .day))
                    .foregroundStyle(Self.markerColor)
                    .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
                    .accessibilityHidden(true)
            }
            if let selected, let row = chart.activeRows[selected] {
                RuleMark(x: .value("Day", selected, unit: .day))
                    .foregroundStyle(Color.secondary.opacity(0.5))
                    .lineStyle(StrokeStyle(lineWidth: 1))
                    .annotation(position: .top, spacing: 6, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                        callout(row)
                    }
            }
        }
        .chartForegroundStyleScale(range: Self.colors(for: chart.history.metric))
        .chartLineStyleScale(range: Self.lineStyles(for: chart.history.metric))
        .chartLegend(chart.history.metric == MyData.bloodPressure ? .visible : .hidden)
        .chartYScale(domain: .automatic(includesZero: false))
        // Aligned, so the newest month's label stays inside the card.
        .chartXAxis {
            let (start, length) = (scrolledTo, MetricChart.visibleLength(window: window))
            AxisMarks(preset: .aligned, values: .automatic(desiredCount: textSize.isAccessibilitySize ? 2 : 4)) { value in
                AxisGridLine()
                AxisTick()
                if let date = value.as(Date.self), ChartRange.labels(date, from: start, length: length) { AxisValueLabel() }
            }
        }
        .modifier(XDomain(window: window, scrolledTo: $scrolledTo, first: chart.first, last: chart.last))
        .chartXSelection(value: $finger)
        .onChange(of: finger) {
            // Only the days in view: a finger in a gap never picks one off screen.
            let inView = MetricChart.inView(chart.days, scrolledTo: scrolledTo, window: window)
            let day = finger.flatMap { ChartRange.nearest(to: $0, in: inView, by: \.self) }
            if day != selected { selected = day }
        }
        .sensoryFeedback(.selection, trigger: selected) { _, new in new != nil }
        // Days are midnight UTC (DayText.date): axis labels read them in UTC so no zone shifts a day.
        .environment(\.timeZone, .gmt)
        .environment(\.calendar, DayText.utc)
        .frame(minHeight: 220)
        .accessibilityChartDescriptor(MetricChartDescriptor(title: chart.history.label, unit: chart.history.unit, points: chart.points))
    }

    private func callout(_ row: MetricHistory.Row) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(row.value).font(.title2.weight(.semibold)).monospacedDigit()
                Text(chart.history.unit).font(.subheadline).foregroundStyle(.secondary)
            }
            Text(DayText.short(row.day)).font(.subheadline).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Color(uiColor: .tertiarySystemFill), in: RoundedRectangle(cornerRadius: 10))
        .accessibilityHidden(true)
    }
}

/// The chart's recorded medication changes, dated, as the web lists them below its chart
/// (`metric-chart-events`): what VoiceOver reads for the dashed rules.
struct MedicationMarkerList: View {
    let markers: [ChartMarker]

    var body: some View {
        if !markers.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("Recorded medication changes").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                ForEach(markers) { marker in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Rectangle().fill(MetricChart.markerColor).frame(width: 2, height: 12).accessibilityHidden(true)
                        Text(marker.text).font(.footnote)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Recorded medication changes")
        }
    }
}

/// A range scrolls across every value, a window at a time.
private struct XDomain: ViewModifier {
    let window: TimeInterval
    @Binding var scrolledTo: Date
    let first: Date?, last: Date?

    func body(content: Content) -> some View {
        if let first, let last {
            let margin = MetricChart.margin(window: window)
            content
                .chartXScale(domain: min(first, last.addingTimeInterval(-window))...last.addingTimeInterval(margin))
                .chartScrollableAxes(.horizontal)
                .chartXVisibleDomain(length: MetricChart.visibleLength(window: window))
                .chartScrollPosition(x: $scrolledTo)
        }
    }
}

/// What VoiceOver's audio graph and chart summary read (`accessibilityChartDescriptor`).
struct MetricChartDescriptor: AXChartDescriptorRepresentable {
    let title: String
    let unit: String
    let points: [ChartPoint]

    func makeChartDescriptor() -> AXChartDescriptor {
        let times = points.map { $0.date.timeIntervalSince1970 }
        let values = points.map(\.value)
        let xAxis = AXNumericDataAxisDescriptor(title: "Day", range: (times.min() ?? 0)...(times.max() ?? 0), gridlinePositions: []) {
            Date(timeIntervalSince1970: $0).formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, timeZone: .gmt))
        }
        // A point speaks as its row prints it ("160 lb"), not its unrounded number; any other value, rounded.
        let printed = Dictionary(points.compactMap { point in point.text.map { (point.value, $0) } }) { first, _ in first }
        let yAxis = AXNumericDataAxisDescriptor(title: unit, range: (values.min() ?? 0)...(values.max() ?? 0), gridlinePositions: []) {
            "\(printed[$0] ?? $0.formatted(.number.precision(.significantDigits(1...4)))) \(unit)"
        }
        let names = points.reduce(into: [String]()) { names, point in
            if !names.contains(point.series) { names.append(point.series) }
        }
        let series = names.map { name in
            AXDataSeriesDescriptor(name: name, isContinuous: true, dataPoints: points.filter { $0.series == name }.map {
                // A limit reads as printed, "< 2.0", never as its bound alone (US-12 AC20).
                AXDataPoint(x: $0.date.timeIntervalSince1970, y: $0.value, additionalValues: [], label: $0.label)
            })
        }
        return AXChartDescriptor(title: title, summary: nil, xAxis: xAxis, yAxis: yAxis, additionalAxes: [], series: series)
    }
}
