import Charts
import SwiftUI

struct ChartPoint: Identifiable {
    let id: String
    let date: Date
    let value: Double
    let series: String
    // A limit is plotted hollow at its bound, off the line.
    var limit = false
    // Printed limit for VoiceOver, never the bound alone.
    var label: String? = nil
    // Printed number for VoiceOver on exact points. Nil for limits.
    var text: String? = nil

    static func points(_ history: MetricHistory) -> [ChartPoint] {
        // Skip plotting when units vary between reports to avoid comparing unlike numbers.
        guard history.unitsNote == nil else { return [] }
        return history.rows.filter(\.isActive).flatMap { row -> [ChartPoint] in
            guard let date = DayText.date(row.day) else { return [] }
            if history.metric == MyData.bloodPressure {
                return [("Systolic", row.systolicValue, row.systolic, row.systolicLimit), ("Diastolic", row.diastolicValue, row.diastolic, row.diastolicLimit)].compactMap { series, value, text, limit in
                    value.map { ChartPoint(id: row.id + series, date: date, value: $0, series: series, limit: limit != nil, label: limit, text: limit == nil ? text : nil) }
                }
            }
            if let bound = row.bound {
                return [ChartPoint(id: row.id, date: date, value: bound, series: history.label, limit: true, label: row.value)]
            }
            // Never parse the printed value. It can round 0.001 to "0".
            return row.number.map { [ChartPoint(id: row.id, date: date, value: $0, series: history.label, text: row.value)] } ?? []
        }
    }
}

struct ChartMarker: Identifiable, Equatable {
    let id: String
    let date: Date
    let text: String
}

// Build once per history. A scrub redraws the page many times a second.
struct ChartData {
    let history: MetricHistory
    let points: [ChartPoint]
    let days: [Date]
    let markers: [ChartMarker]
    // Include marker days in the range only when there are plotted values.
    let first: Date?, last: Date?
    let opening: ChartRange
    // The first active row for each day wins.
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
        activeRows = Dictionary(history.rows.filter(\.isActive).compactMap { row in DayText.date(row.day).map { ($0, row) } },
                                uniquingKeysWith: { first, _ in first })
    }
}

struct MetricChart: View {
    let chart: ChartData
    // Visible range in seconds before padding.
    let window: TimeInterval
    // First day in view.
    @Binding var scrolledTo: Date
    /// Scrubbed day, bound so the parent hides its headline under the callout.
    @Binding var selected: Date?
    @State private var finger: Date?
    @Environment(\.dynamicTypeSize) private var textSize

    nonisolated static func margin(window: TimeInterval) -> TimeInterval { max(86_400, window / 30) }

    // The scrub filter must use the same visible length as the chart.
    nonisolated static func visibleLength(window: TimeInterval) -> TimeInterval { window + margin(window: window) }

    nonisolated static func inView(_ days: [Date], scrolledTo: Date, window: TimeInterval) -> [Date] {
        let end = scrolledTo.addingTimeInterval(visibleLength(window: window))
        return days.filter { $0 >= scrolledTo && $0 <= end }
    }

    /// A day's point is drawn at midday.
    nonisolated static func day(under finger: Date, in days: [Date], scrolledTo: Date, window: TimeInterval) -> Date? {
        ChartRange.nearest(to: finger.addingTimeInterval(-43_200), in: inView(days, scrolledTo: scrolledTo, window: window), by: \.self)
    }

    /// Bounds to add so a change under a tenth of the value never fills the chart; nil when it already spans more.
    nonisolated static func roomy(_ values: [Double]) -> [Double]? {
        guard let low = values.min(), let high = values.max(), low < high else { return nil }
        let (middle, half) = ((low + high) / 2, abs(low + high) / 2 * 0.05)
        return high - low < 2 * half ? [middle - half, middle + half] : nil
    }

    nonisolated static func colors(for metric: String) -> [Color] {
        palette[metric] ?? [.accentColor]
    }

    nonisolated static var labTint: Color { palette["psa"]![0] }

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
        "resting_heart_rate": [Color(light: 0xA8323E, dark: 0xC98C93)],
        "sleep": [Color(light: 0x0E8A86, dark: 0x5EC2BC)],
        "vo2_max": [Color(light: 0xB35C00, dark: 0x5FCF9E)],
        "steps": [Color(light: 0xD9480F, dark: 0x9AD98A)],
    ]

    nonisolated static func lineStyles(for metric: String) -> [StrokeStyle] {
        let solid = StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round)
        return metric == MyData.bloodPressure ? [solid, StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round, dash: [6, 4])] : [solid]
    }

    nonisolated static let valueSymbol = AnyChartSymbolShape(BasicChartSymbolShape.circle)
    nonisolated static let limitSymbol = AnyChartSymbolShape(BasicChartSymbolShape.circle.strokeBorder(lineWidth: 2))

    nonisolated static let markerColor = Color(light: 0x6366F1, dark: 0x818CF8)

    var body: some View {
        Chart {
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
            // VoiceOver reads medication changes from the list below the chart.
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
        .chartYScale(domain: .automatic(includesZero: false, dataType: Double.self) { domain in
            if let wider = MetricChart.roomy(domain) { domain += wider }
        })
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
            let day = finger.flatMap { MetricChart.day(under: $0, in: chart.days, scrolledTo: scrolledTo, window: window) }
            if day != selected { selected = day }
        }
        .sensoryFeedback(.selection, trigger: selected) { _, new in new != nil }
        // Days are midnight UTC. Keep axis labels in UTC so no zone shifts a day.
        .environment(\.timeZone, .gmt)
        .environment(\.calendar, DayText.utc)
        .frame(minHeight: textSize.isAccessibilitySize ? 440 : 220)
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

struct MedicationMarkerList: View {
    @Environment(\.phoneWords) private var phoneWords
    let markers: [ChartMarker]

    var body: some View {
        if !markers.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text(phoneWords.history.changes).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                ForEach(markers) { marker in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Rectangle().fill(MetricChart.markerColor).frame(width: 2, height: 12).accessibilityHidden(true)
                        Text(marker.text).font(.footnote)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(phoneWords.history.changes)
        }
    }
}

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
        let printed = Dictionary(points.compactMap { point in point.text.map { (point.value, $0) } }) { first, _ in first }
        let yAxis = AXNumericDataAxisDescriptor(title: unit, range: (values.min() ?? 0)...(values.max() ?? 0), gridlinePositions: []) {
            "\(printed[$0] ?? $0.formatted(.number.precision(.significantDigits(1...4)))) \(unit)"
        }
        let names = points.reduce(into: [String]()) { names, point in
            if !names.contains(point.series) { names.append(point.series) }
        }
        let series = names.map { name in
            AXDataSeriesDescriptor(name: name, isContinuous: true, dataPoints: points.filter { $0.series == name }.map {
                AXDataPoint(x: $0.date.timeIntervalSince1970, y: $0.value, additionalValues: [], label: $0.label)
            })
        }
        return AXChartDescriptor(title: title, summary: nil, xAxis: xAxis, yAxis: yAxis, additionalAxes: [], series: series)
    }
}
