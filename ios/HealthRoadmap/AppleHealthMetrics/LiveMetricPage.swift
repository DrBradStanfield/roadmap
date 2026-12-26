import Charts
import SwiftUI

struct LiveHealthPage: View {
    let live: LiveHealth
    let metric: LiveMetric
    var bands: Vo2MaxBands? = nil

    var body: some View {
        let reading = live.cards[metric]?.date
        Group {
            if metric == .sleep { SleepPage(live: live, reading: reading) } else { LiveMetricPage(live: live, metric: metric, reading: reading, bands: bands) }
        }
        // Clarity uses the fixed screen name "Apple Health metric".
        .onAppear { live.pagesOpen += 1 }
        .onDisappear { live.pagesOpen -= 1 }
    }
}

struct LiveMetricPage: View {
    let live: LiveHealth
    let metric: LiveMetric
    /// The card's reading date.
    let reading: Date?
    let bands: Vo2MaxBands?
    @State private var range: LiveRange
    @State private var days: [LivePoint] = []
    /// Days grouped by chart range.
    @State private var grouped: [Calendar.Component: [LivePoint]] = [:]
    @State private var hours: [LivePoint] = []
    /// The wake and appearance these reads belong to, and which days have been read.
    @State private var progress = LiveRead.unasked
    @State private var points: [LivePoint] = []
    @State private var scrolledTo: Date
    @State private var selected: LivePoint?
    /// The day that was today at the last read, so D follows midnight.
    @State private var today: Date

    init(live: LiveHealth, metric: LiveMetric, reading: Date?, bands: Vo2MaxBands? = nil) {
        self.live = live
        self.metric = metric
        self.reading = reading
        self.bands = bands
        _range = State(initialValue: metric.opening)
        let first = metric.opening == .day ? LiveHealth.pageStart(reaching: reading, back: 7, now: live.now(), calendar: live.calendar) : reading
        let geometry = LiveChartGeometry(range: metric.opening, now: live.now(), calendar: live.calendar, first: first)
        _scrolledTo = State(initialValue: geometry.opening(showing: reading))
        _today = State(initialValue: live.calendar.startOfDay(for: live.now()))
    }

    /// W, M, 6M and Y read the same days. Moving between them must keep a read under way.
    struct Wanted: Equatable {
        let wakes: Int
        let removals: Int
        let day: Bool
        let days: [Date]

        init(wakes: Int, removals: Int = 0, range: LiveRange, days: [Date]) {
            self.wakes = wakes
            self.removals = removals
            day = range == .day
            self.days = days
        }
    }

    var body: some View {
        let geometry = geometry
        let inView = geometry.inView(range.isShort ? points : days, by: \.start, from: scrolledTo)
        let wanted = Wanted(wakes: live.wakes, removals: live.removals[metric] ?? 0, range: range, days: range == .day ? geometry.daysInView(from: scrolledTo) : [])
        LivePageFrame(metric: metric, ranges: LiveRange.allCases, range: $range, empty: isEmpty, key: wanted) { shows in
            if let ticket = live.ticket() { await load(wanted, shows: shows, under: ticket) }
        } reset: {
            selected = nil
            rebuild()
            scrolledTo = self.geometry.opening(showing: reading)
        } content: {
            PageHeadline(headline: headline(inView: inView, geometry: geometry))
            chart(geometry: geometry)
        } below: {
            if let bands {
                Section {
                    ForEach(bands.present.reversed(), id: \.self) { Vo2BandRow(band: $0, bands: bands, tint: metric.tint).equatable() }
                } header: {
                    Text("Fitness bands for \(bands.title)")
                } footer: {
                    Text(bands.note)
                }
            }
        }
    }

    private var geometry: LiveChartGeometry {
        // Swift Charts takes seconds to lay out a 400-day hourly domain.
        // Keep the card's reading in the domain before the days are read.
        let first = range == .day ? LiveHealth.pageStart(reaching: reading, back: 7, now: live.now(), calendar: live.calendar)
            : [days.first?.start, reading].compactMap { $0 }.min()
        return LiveChartGeometry(range: range, now: live.now(), calendar: live.calendar, first: first)
    }

    private var isEmpty: Bool {
        (range == .day ? !progress.hours.isEmpty : progress.isRead) && points.isEmpty
    }

    /// A locked phone keeps what was drawn.
    private func load(_ wanted: Wanted, shows: Int, under ticket: LiveHealth.Ticket) async {
        let (store, now, calendar) = (live.reader(ticket), live.now(), live.calendar)
        let fresh = ReadFor(wakes: wanted.wakes, shows: shows, removals: wanted.removals)
        if fresh != progress.asked {
            // Nothing old stays drawn after access is turned off or Health is emptied.
            let clears = LiveRead.removed(since: progress.asked, fresh)
            if clears {
                days = []
                grouped = [:]
                hours = []
                selected = nil
                rebuild()
            }
            progress = LiveRead.transition(progress, .asked(fresh, clears: clears))
            if let moved = geometry.following(scrolledTo, wasToday: today) { scrolledTo = moved }
            today = calendar.startOfDay(for: now)
        }
        // A cancelled read marks nothing read.
        if wanted.day {
            if hours.isEmpty, let kept = await live.history.keptHours(metric, calendar: calendar), live.holds(ticket) {
                hours = kept
                rebuild()
            }
            for day in wanted.days where !progress.hours.contains(day) {
                guard let read = try? await live.history.refreshHours(store, metric, day: day, now: now, calendar: calendar), live.holds(ticket) else { return }
                let merged = (hours.filter { calendar.startOfDay(for: $0.start) != day } + read).sorted { $0.start < $1.start }
                if merged != hours { hours = merged }
                progress = LiveRead.transition(progress, .dayRead(day))
            }
        } else if !progress.isRead {
            if days.isEmpty, let first = await live.firstDays(metric, reaching: reading, under: ticket), live.holds(ticket) {
                await show(first, calendar: calendar, under: ticket)
            }
            guard let read = try? await live.history.refreshDays(store, metric, now: now, calendar: calendar), live.holds(ticket) else { return }
            if read != days { await show(read, calendar: calendar, under: ticket) }
            if let asked = progress.asked { progress = LiveRead.transition(progress, .refreshed(asked)) }
        }
        rebuild()
    }

    private func show(_ read: [LivePoint], calendar: Calendar, under ticket: LiveHealth.Ticket) async {
        let groups = await live.history.grouped(read, calendar: calendar)
        guard live.holds(ticket) else { return }
        days = read
        grouped = groups
        rebuild()
    }

    private func rebuild() {
        let built = range == .day ? hours : grouped[range.bucket] ?? LiveMaths.bucket(days, by: range.bucket, calendar: live.calendar)
        if built != points { points = built }
    }


    private func headline(inView: [LivePoint], geometry: LiveChartGeometry) -> Headline {
        var head = LiveMaths.headline(metric, range: selected == nil ? range : (range == .day ? .day : .week), points: selected.map { [$0] } ?? inView)
        head.span = selected.map { geometry.label(of: $0.start) } ?? geometry.label(from: scrolledTo)
        return head
    }


    private func chart(geometry: LiveChartGeometry) -> some View {
        let unit = range.bucket
        let shown = Self.scaled(points, geometry: geometry, from: scrolledTo)
        let yDomain = bands?.yDomain(values: shown.compactMap(\.value))
        return Chart {
            if let bands, let yDomain {
                ForEach(bands.present, id: \.self) { band in
                    let shade = bands.shade(band, in: yDomain)
                    RectangleMark(xStart: .value("Time", geometry.domain.lowerBound), xEnd: .value("Time", geometry.domain.upperBound),
                                  yStart: .value(metric.unit, shade.lowerBound), yEnd: .value(metric.unit, shade.upperBound))
                        .foregroundStyle(Self.shade(band, tint: metric.tint))
                        .accessibilityHidden(true)
                }
                ForEach(bands.cuts, id: \.self) { cut in
                    RuleMark(y: .value(metric.unit, cut))
                        .foregroundStyle(metric.tint.opacity(0.4))
                        .lineStyle(StrokeStyle(lineWidth: 0.5))
                        .accessibilityHidden(true)
                }
            }
            ForEach(points) { point in
                let tint = metric.tint.opacity(selected == nil || selected == point ? 1 : 0.4)
                switch metric.aggregation {
                case .sum:
                    BarMark(x: .value("Time", point.start, unit: unit), y: .value(metric.label, point.value ?? 0))
                        .foregroundStyle(tint)
                case .mean:
                    // Use the shown value so the dot sits in its assigned band.
                    PointMark(x: .value("Time", point.start, unit: unit), y: .value(metric.unit, bands == nil ? point.value ?? 0 : Vo2MaxBands.shown(point.value ?? 0)))
                        .symbolSize(selected == point ? 90 : 40)
                        .foregroundStyle(metric.tint)
                }
            }
            if let selected { SelectionRule(date: selected.start, unit: unit) }
        }
        .modifier(LiveYScale(metric: metric, points: shown, domain: yDomain))
        .modifier(ScrollingChart(geometry: geometry, items: points, date: \.start, scrolledTo: $scrolledTo, selected: $selected))
        .accessibilityChartDescriptor(LiveChartDescriptor(metric: metric, points: points, geometry: geometry, from: scrolledTo, bands: bands))
    }

    static func scaled(_ points: [LivePoint], geometry: LiveChartGeometry, from start: Date) -> [LivePoint] {
        let inView = geometry.inView(points, by: \.start, from: start)
        return inView.isEmpty ? points : inView
    }

    static func shade(_ band: Vo2MaxBand, tint: Color) -> Color {
        let opacity: Double = switch band.band {
        case .low: 0.05
        case .belowAverage: 0.11
        case .aboveAverage: 0.18
        case .high: 0.26
        }
        return tint.opacity(opacity)
    }
}

struct LivePageFrame<Key: Equatable, Content: View, Below: View>: View {
    let metric: LiveMetric
    let ranges: [LiveRange]
    @Binding var range: LiveRange
    let empty: Bool
    let key: Key
    /// The argument counts the page's appearances, including returns through the tab bar.
    let load: (Int) async -> Void
    let reset: () -> Void
    @ViewBuilder let content: Content
    @ViewBuilder let below: Below
    @State private var shows = 0

    private struct Read: Equatable {
        let key: Key
        let shows: Int
    }

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 12) {
                    Picker("Range", selection: $range) {
                        ForEach(ranges) { Text($0.rawValue).tag($0).accessibilityLabel($0.spoken) }
                    }
                    .pickerStyle(.segmented)
                    if empty {
                        Text(metric.empty).font(.subheadline).foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, minHeight: 220)
                    } else {
                        content
                    }
                    Text("From Apple Health").font(.footnote).foregroundStyle(.secondary)
                }
                .padding(.vertical, 6)
            }
            below
        }
        .metricPageList(title: metric.label)
        .onAppear { shows += 1 }
        .task(id: Read(key: key, shows: shows)) { await load(shows) }
        .onChange(of: range) { reset() }
    }
}

struct ScrollingChart<Item: Equatable>: ViewModifier {
    let geometry: LiveChartGeometry
    let items: [Item]
    let date: KeyPath<Item, Date>
    @Binding var scrolledTo: Date
    @Binding var selected: Item?
    @State private var finger: Date?
    @Environment(\.dynamicTypeSize) private var textSize

    func body(content: Content) -> some View {
        content
            .chartXAxis {
                let start = max(scrolledTo, geometry.domain.lowerBound)
                // With two labels at accessibility sizes, both can land on the edges and go unlabelled.
                AxisMarks(preset: .aligned, values: .automatic(desiredCount: textSize.isAccessibilitySize ? 3 : 4)) { value in
                    AxisGridLine()
                    if let date = value.as(Date.self), ChartRange.labels(date, from: start, length: geometry.window) {
                        AxisValueLabel(format: geometry.axisFormat)
                    }
                }
            }
            .chartXScale(domain: geometry.domain)
            .chartScrollableAxes(.horizontal)
            .chartXVisibleDomain(length: geometry.window)
            .chartScrollPosition(x: $scrolledTo)
            .chartXSelection(value: $finger)
            .onChange(of: finger) {
                let near = finger.flatMap { ChartRange.nearest(to: $0, in: geometry.inView(items, by: date, from: scrolledTo), by: date) }
                if near != selected { selected = near }
            }
            .sensoryFeedback(.selection, trigger: selected) { _, new in new != nil }
            .environment(\.calendar, geometry.calendar)
            .environment(\.timeZone, geometry.calendar.timeZone)
            .frame(minHeight: textSize.isAccessibilitySize ? 440 : 220)
    }
}

struct SelectionRule: ChartContent {
    let date: Date
    let unit: Calendar.Component

    var body: some ChartContent {
        RuleMark(x: .value("Time", date, unit: unit))
            .foregroundStyle(Color.secondary.opacity(0.5))
            .lineStyle(StrokeStyle(lineWidth: 1))
    }
}

private struct LiveYScale: ViewModifier {
    let metric: LiveMetric
    let points: [LivePoint]
    let domain: ClosedRange<Double>?

    func body(content: Content) -> some View {
        if let domain {
            content.chartYScale(domain: domain)
        } else if let high = points.compactMap(\.value).max(), let low = points.compactMap(\.value).min() {
            content.chartYScale(domain: metric.aggregation == .sum ? 0...max(high * 1.1, 1) : (low - 5).rounded(.down)...(high + 5).rounded(.up))
        } else {
            content.chartYScale(domain: .automatic(includesZero: metric.aggregation == .sum))
        }
    }
}

struct LiveChartDescriptor: AXChartDescriptorRepresentable {
    let metric: LiveMetric
    let points: [LivePoint]
    let calendar: Calendar
    let bands: Vo2MaxBands?

    init(metric: LiveMetric, points: [LivePoint], geometry: LiveChartGeometry, from start: Date, bands: Vo2MaxBands? = nil) {
        self.metric = metric
        self.points = geometry.inView(points, by: \.start, from: start)
        calendar = geometry.calendar
        self.bands = bands
    }

    var summary: String? {
        bands.map { bands in "Fitness bands for \(bands.title): " + bands.present.reversed().map(bands.spoken).joined(separator: "; ") + "." }
    }

    func makeChartDescriptor() -> AXChartDescriptor {
        let times = points.map { $0.start.timeIntervalSince1970 }
        let values = points.compactMap(\.value)
        let lows = values
        let (calendar, metric) = (calendar, metric)
        let xAxis = AXNumericDataAxisDescriptor(title: "Time", range: (times.min() ?? 0)...(times.max() ?? 0), gridlinePositions: []) {
            Date(timeIntervalSince1970: $0).formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, calendar: calendar, timeZone: calendar.timeZone))
        }
        let yAxis = AXNumericDataAxisDescriptor(title: metric.spokenUnit, range: (lows.min() ?? 0)...(values.max() ?? 0), gridlinePositions: []) {
            "\(metric.text($0)) \(metric.spokenUnit)"
        }
        let series = [AXDataSeriesDescriptor(name: metric.label, isContinuous: false, dataPoints: points.compactMap { p in p.value.map { AXDataPoint(x: p.start.timeIntervalSince1970, y: $0) } })]
        return AXChartDescriptor(title: metric.label, summary: summary, xAxis: xAxis, yAxis: yAxis, additionalAxes: [], series: series)
    }
}

struct Vo2BandRow: View, Equatable {
    let band: Vo2MaxBand
    let bands: Vo2MaxBands
    let tint: Color
    @Environment(\.dynamicTypeSize) private var textSize

    nonisolated static func == (a: Self, b: Self) -> Bool { a.band == b.band && a.bands == b.bands && a.tint == b.tint }

    var body: some View {
        HStack(spacing: 10) {
            RoundedRectangle(cornerRadius: 4)
                .fill(LiveMetricPage.shade(band, tint: tint))
                .strokeBorder(tint.opacity(0.45))
                .frame(width: 16, height: 16)
            let layout = LabelValue.layout(textSize)
            layout {
                Text(band.label)
                if !textSize.isAccessibilitySize { Spacer(minLength: 8) }
                Text(bands.range(band)).monospacedDigit().foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(bands.spoken(band))
    }
}
