import Charts
import SwiftUI

/// Sleep's page, built as Apple Health's Sleep page displays it (AC9): on D, one night's
/// stages (Awake, REM, Core, Deep) over its clock times in Apple's stage colours, each
/// stage's time beside it; on W, M and 6M, each night's time asleep with the stages'
/// averages. A source with only "Asleep" or "In Bed" shows those, without stages.
/// Read-only, read from HealthKit each time it shows, on a return to the app and on
/// unlock (AC2, Codex R1).
struct SleepPage: View {
    let live: LiveHealth
    /// The card's night: the page reads back to it and opens on it (Codex R2).
    let reading: Date?
    @State private var range = LiveMetric.sleep.opening
    @State private var nights: [SleepNight] = []
    /// How far the read has got: drawn, removed, finished (AC2, Codex R1, N7).
    @State private var progress = LiveRead.unasked
    /// D's night, by its day; nil for the newest up to today (`LiveMaths.newestNight`).
    @State private var picked: Date?
    @State private var scrolledTo = Date.distantPast
    @State private var selected: SleepNight?
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        LivePageFrame(metric: .sleep, ranges: LiveRange.sleep, range: $range, empty: progress.drawn == .shown && !nights.contains(where: \.hasSleep), key: [live.wakes, live.removals[.sleep] ?? 0]) { shows in
            await load(ReadFor(wakes: live.wakes, shows: shows, removals: live.removals[.sleep] ?? 0))
        } reset: {
            selected = nil
            scrolledTo = geometry.opening(showing: reading)
        } content: {
            if range == .day { dayView } else { rangeView }
        } below: {
            if range == .day, let night {
                stagesList(night.hasStages ? night.stages : [.asleep: night.asleep, .inBed: night.inBed], title: nil)
            } else if range != .day {
                let averages = LiveMaths.stageAverages(selected.map { [$0] } ?? geometry.inView(nights, by: \.day, from: scrolledTo))
                if !averages.isEmpty { stagesList(averages, title: selected == nil ? "Average" : nil) }
            }
        }
    }

    private var geometry: LiveChartGeometry {
        LiveChartGeometry(range: range, now: live.now(), calendar: live.calendar, first: nights.first?.day)
    }

    /// The nights with sleep or time in bed, oldest first: D steps through them.
    private var held: [SleepNight] { nights.filter(\.hasSleep) }

    /// D's night: the one picked, else the newest dated today or earlier (adversary R3).
    private var night: SleepNight? {
        picked.flatMap { day in nights.first { $0.day == day } } ?? LiveMaths.newestNight(nights, today: live.calendar.startOfDay(for: live.now()))
    }

    /// The kept nights draw at once (a first visit: 200 nights, while every night is read and
    /// kept), then the samples added or deleted in Health since are applied (AC7a). A cancelled
    /// read marks nothing read (N1).
    private func load(_ fresh: ReadFor) async {
        // Disconnected by an erase: nothing is read or drawn (US-72 AC10, AppleHealthSync's one rule).
        guard fresh != progress.done, let ticket = live.ticket() else { return }
        // Sleep's history was removed since the last finished read: nothing old stays drawn (Codex R2).
        let clears = LiveRead.removed(since: progress.done, fresh)
        if clears {
            nights = []
            picked = nil
            selected = nil
        }
        progress = LiveRead.transition(progress, .asked(fresh, clears: clears))
        let (store, now, calendar) = (live.reader(ticket), live.now(), live.calendar)
        if nights.isEmpty, let kept = await live.history.keptNights(calendar: calendar), live.holds(ticket) { land(kept) }
        if nights.isEmpty, let first = try? await LiveHealth.readNights(store, reaching: reading, now: now, calendar: calendar), live.holds(ticket) { land(first) }
        guard let read = try? await live.history.refreshNights(store, now: now, calendar: calendar), live.holds(ticket) else { return }
        land(read)
        progress = LiveRead.transition(progress, .refreshed(fresh))
    }

    private func land(_ read: [SleepNight]) {
        if read != nights { nights = read }
        // The card's night is not yet in view until the first read lands: before it the chart
        // has no nights to reach it, whatever range is picked (N7).
        scrolledTo = Self.landed(opening: progress.drawn == .never, scrolledTo: scrolledTo, geometry: geometry, reading: reading)
        progress = LiveRead.transition(progress, .landed)
    }

    /// Where the chart sits once the nights land: on the card's night while it is still to be
    /// brought into view (N7), else where the person left it.
    static func landed(opening: Bool, scrolledTo: Date, geometry: LiveChartGeometry, reading: Date?) -> Date {
        opening ? geometry.opening(showing: reading) : scrolledTo
    }

    /// A night's headline: its time asleep, or time in bed for a night with no sleep (Codex R3).
    static func headline(night: SleepNight) -> Headline {
        Headline(title: night.isInBedOnly ? "Time in Bed" : "Time Asleep", parts: LiveMaths.duration(night.shown))
    }

    // MARK: D

    @ViewBuilder
    private var dayView: some View {
        if let night, let index = held.firstIndex(of: night) {
            HStack(alignment: .bottom) {
                PageHeadline(headline: dayHeadline(night))
                Spacer()
                Button { picked = held[index - 1].day } label: { Image(systemName: "chevron.left") }
                    .disabled(index == 0)
                    .accessibilityLabel("Night before")
                Button { picked = held[index + 1].day } label: { Image(systemName: "chevron.right") }
                    .disabled(index + 1 >= held.count)
                    .accessibilityLabel("Night after")
            }
            .buttonStyle(.borderless)
            hypnogram(night)
        }
    }

    private func dayHeadline(_ night: SleepNight) -> Headline {
        var head = Self.headline(night: night)
        head.span = night.day.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, calendar: live.calendar, timeZone: live.calendar.timeZone))
        return head
    }

    /// The night's stages over its clock times, a band per stage, as Apple Health draws them:
    /// the stage's name at its band's top left, its bars under the name, lines between bands.
    private func hypnogram(_ night: SleepNight) -> some View {
        let rows: [SleepStage] = night.hasStages ? SleepStage.drawn : [.awake, .asleep, .inBed].filter { stage in night.segments.contains { $0.stage == stage } }
        let segments = night.segments.filter { rows.contains($0.stage) }
        let bands = SleepBands(rows: rows.count, label: SleepBands.labelHeight(textSize))
        // Charts' y grows upwards; the bands are measured from the top.
        let up = { (top: CGFloat) -> Double in Double(bands.height - top) }
        let bars: [(segment: SleepSegment, bottom: Double, top: Double)] = segments.map { segment in
            let bar = bands.bar(rows.firstIndex(of: segment.stage) ?? 0)
            return (segment, up(bar.upperBound), up(bar.lowerBound))
        }
        let lines = bands.lines.map(up)
        return Chart {
            ForEach(lines, id: \.self) { line in
                RuleMark(y: .value("Between", line))
                    .foregroundStyle(Color(uiColor: .separator))
                    .lineStyle(StrokeStyle(lineWidth: 1))
            }
            ForEach(bars.indices, id: \.self) { index in
                Self.stageBar(bars[index].segment, bottom: bars[index].bottom, top: bars[index].top)
            }
        }
        .chartYScale(domain: 0...Double(bands.height))
        .chartYAxis(.hidden)
        .chartPlotStyle { $0.frame(height: bands.height) }
        .chartOverlay { proxy in stageNames(rows, bands: bands, proxy: proxy) }
        .chartXAxis { AxisMarks(values: .automatic(desiredCount: 4)) { _ in
            AxisGridLine()
            AxisValueLabel(format: .dateTime.hour())
        } }
        .environment(\.calendar, live.calendar)
        .environment(\.timeZone, live.calendar.timeZone)
        .accessibilityChartDescriptor(SleepNightDescriptor(night: night, rows: rows, calendar: live.calendar))
    }

    private static func stageBar(_ segment: SleepSegment, bottom: Double, top: Double) -> some ChartContent {
        let x0: PlottableValue<Date> = .value("Start", segment.start)
        let x1: PlottableValue<Date> = .value("End", segment.end)
        let y0: PlottableValue<Double> = .value("Bottom", bottom)
        let y1: PlottableValue<Double> = .value("Top", top)
        return RectangleMark(xStart: x0, xEnd: x1, yStart: y0, yEnd: y1)
            .foregroundStyle(segment.stage.tint)
            .clipShape(RoundedRectangle(cornerRadius: 3))
    }

    /// Each stage's name at its band's top left. VoiceOver reads the night through the
    /// chart's audio graph, so the names are hidden from it.
    private func stageNames(_ rows: [SleepStage], bands: SleepBands, proxy: ChartProxy) -> some View {
        GeometryReader { geometry in
            if let anchor = proxy.plotFrame {
                let plot = geometry[anchor]
                ForEach(rows.indices, id: \.self) { row in
                    Text(rows[row].label).font(.caption).foregroundStyle(.secondary).lineLimit(1).fixedSize()
                        .offset(x: plot.minX + SleepBands.gap, y: plot.minY + bands.label(row).lowerBound)
                }
            }
        }
        .accessibilityHidden(true)
    }

    // MARK: W, M, 6M

    @ViewBuilder
    private var rangeView: some View {
        let geometry = geometry
        PageHeadline(headline: rangeHeadline(geometry))
        SleepRangeChart(nights: nights, geometry: geometry, scrolledTo: $scrolledTo, selected: $selected)
    }

    private func rangeHeadline(_ geometry: LiveChartGeometry) -> Headline {
        var head = selected.map(Self.headline(night:)) ?? Self.headline(geometry.inView(nights, by: \.day, from: scrolledTo))
        head.span = selected.map { geometry.label(of: $0.day) } ?? geometry.label(from: scrolledTo)
        return head
    }

    /// W, M and 6M's headline for the nights in view: the average time asleep; nights
    /// recorded only as In Bed say time in bed (AC9, Codex R3).
    static func headline(_ nights: [SleepNight]) -> Headline {
        if let asleep = LiveMaths.average(nights, \.asleep) { return Headline(title: "Avg. Time Asleep", parts: LiveMaths.duration(asleep)) }
        if let inBed = LiveMaths.average(nights, \.inBed) { return Headline(title: "Avg. Time in Bed", parts: LiveMaths.duration(inBed)) }
        return Headline(title: "Avg. Time Asleep")
    }

    /// A night's bar: its asleep stages stacked, deep at the bottom; or one "Asleep" bar.
    static func bars(_ night: SleepNight) -> [(SleepStage, TimeInterval)] {
        if night.hasStages { return [SleepStage.deep, .core, .rem].map { ($0, night.stages[$0] ?? 0) } }
        return night.asleep > 0 ? [(.asleep, night.asleep)] : [(.inBed, night.inBed)]
    }

    // MARK: Parts

    /// Each stage's time with its colour, as Apple Health lists them under the chart.
    private func stagesList(_ stages: [SleepStage: TimeInterval], title: String?) -> some View {
        Section {
            ForEach(stages.keys.sorted().filter { stages[$0, default: 0] > 0 || stages.keys.contains(where: \.isStage) }, id: \.self) { stage in
                LabeledContent {
                    Text(LiveMetric.sleep.text(stages[stage] ?? 0)).monospacedDigit()
                } label: {
                    Label {
                        Text(stage.label)
                    } icon: {
                        Circle().fill(stage.tint).frame(width: 10, height: 10)
                    }
                }
            }
        } header: {
            if let title { Text(title) }
        }
    }
}

/// W, M and 6M's chart: each night's stages stacked, scrolled across every night. Its own
/// view, so a scrub redraws only it (E3).
private struct SleepRangeChart: View {
    let nights: [SleepNight]
    let geometry: LiveChartGeometry
    @Binding var scrolledTo: Date
    @Binding var selected: SleepNight?

    var body: some View {
        Chart {
            ForEach(nights) { night in
                ForEach(SleepPage.bars(night), id: \.0) { stage, seconds in
                    BarMark(x: .value("Night", night.day, unit: .day), y: .value("Hours", seconds / 3600))
                        .foregroundStyle(by: .value("Stage", stage.label))
                        .opacity(selected == nil || selected == night ? 1 : 0.4)
                }
            }
            if let selected { SelectionRule(date: selected.day, unit: .day) }
        }
        .chartForegroundStyleScale(domain: Self.stacked.map(\.label), range: Self.stacked.map(\.tint))
        .chartLegend(.hidden)
        .chartYAxis { AxisMarks { value in
            AxisGridLine()
            AxisValueLabel { if let hours = value.as(Double.self) { Text("\(Int(hours)) hr") } }
        } }
        .modifier(ScrollingChart(geometry: geometry, items: nights, date: \.day, scrolledTo: $scrolledTo, selected: $selected))
        .accessibilityChartDescriptor(SleepRangeDescriptor(nights: nights, geometry: geometry, from: scrolledTo))
    }

    private static let stacked: [SleepStage] = [.deep, .core, .rem, .asleep, .inBed]
}

/// D's bands, in points from the plot's top, as Apple Health lays them out (AC9a): each stage
/// a band, its name at the top left, its bar centred in the band when the name leaves room,
/// else just under the name; the lines run only between bands, so none crosses a name. A
/// larger text size makes the bands taller, never the name smaller.
struct SleepBands {
    let rows: Int
    /// The name's line height at the current text size.
    let label: CGFloat

    static let gap: CGFloat = 3
    static let barHeight: CGFloat = 16
    static let minBand: CGFloat = 58

    var band: CGFloat { max(Self.minBand, Self.gap + label + Self.gap + Self.barHeight + Self.gap) }
    var height: CGFloat { band * CGFloat(rows) }
    var lines: [CGFloat] { rows > 1 ? (1..<rows).map { band * CGFloat($0) } : [] }

    func label(_ row: Int) -> ClosedRange<CGFloat> {
        let top = band * CGFloat(row) + Self.gap
        return top...top + label
    }

    func bar(_ row: Int) -> ClosedRange<CGFloat> {
        let top = band * CGFloat(row) + max((band - Self.barHeight) / 2, Self.gap + label + Self.gap)
        return top...top + Self.barHeight
    }

    /// The caption's line height at a text size, as the name is drawn.
    static func labelHeight(_ size: DynamicTypeSize) -> CGFloat {
        ceil(UIFont.preferredFont(forTextStyle: .caption1, compatibleWith: UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))).lineHeight)
    }
}

/// VoiceOver's audio graph of one night: each segment's stage over time (AC12). A night
/// without stages is named for what it holds: time asleep, or time in bed (Codex R3).
struct SleepNightDescriptor: AXChartDescriptorRepresentable {
    let night: SleepNight
    let rows: [SleepStage]
    let calendar: Calendar

    var title: String { night.hasStages ? "Sleep stages" : night.isInBedOnly ? "Time in bed" : "Time asleep" }

    func makeChartDescriptor() -> AXChartDescriptor {
        let calendar = calendar
        let xAxis = AXNumericDataAxisDescriptor(title: "Time", range: night.start.timeIntervalSince1970...max(night.start.timeIntervalSince1970, night.end.timeIntervalSince1970), gridlinePositions: []) {
            Date(timeIntervalSince1970: $0).formatted(Date.FormatStyle(date: .omitted, time: .shortened, calendar: calendar, timeZone: calendar.timeZone))
        }
        // The stage as its row, top first, read back as its name.
        let rows = rows
        let yAxis = AXNumericDataAxisDescriptor(title: "Stage", range: 0...Double(max(rows.count - 1, 1)), gridlinePositions: []) { index in
            rows.indices.contains(Int(index)) ? rows[Int(index)].label : ""
        }
        let points = night.segments.compactMap { segment in
            rows.firstIndex(of: segment.stage).map { AXDataPoint(x: segment.start.timeIntervalSince1970, y: Double($0), label: segment.stage.label) }
        }
        return AXChartDescriptor(title: title, summary: nil, xAxis: xAxis, yAxis: yAxis, additionalAxes: [],
                                 series: [AXDataSeriesDescriptor(name: night.hasStages ? "Stages" : title, isContinuous: false, dataPoints: points)])
    }
}

/// VoiceOver's audio graph of the nights in view (AC12, adversary R8): each night's time
/// asleep, or "Time in bed" when the nights in view hold only time in bed (Codex R3).
struct SleepRangeDescriptor: AXChartDescriptorRepresentable {
    let nights: [SleepNight]
    let calendar: Calendar

    init(nights: [SleepNight], geometry: LiveChartGeometry, from start: Date) {
        self.nights = geometry.inView(nights, by: \.day, from: start)
        calendar = geometry.calendar
    }

    /// As the headline reads them (N4): time asleep, of the nights with sleep; time in bed
    /// only when every night in view has none.
    private var inBed: Bool { nights.contains(where: \.isInBedOnly) && !nights.contains { $0.asleep > 0 } }
    var title: String { inBed ? "Time in bed" : "Time asleep" }

    func makeChartDescriptor() -> AXChartDescriptor {
        let (calendar, title) = (calendar, title)
        let time: KeyPath<SleepNight, TimeInterval> = inBed ? \.inBed : \.asleep
        let plotted = nights.filter { $0[keyPath: time] > 0 }
        let times = plotted.map { $0.day.timeIntervalSince1970 }
        let hours = plotted.map { $0[keyPath: time] / 3600 }
        let xAxis = AXNumericDataAxisDescriptor(title: "Night", range: (times.min() ?? 0)...(times.max() ?? 0), gridlinePositions: []) {
            Date(timeIntervalSince1970: $0).formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, calendar: calendar, timeZone: calendar.timeZone))
        }
        let yAxis = AXNumericDataAxisDescriptor(title: title, range: 0...max(hours.max() ?? 0, 1), gridlinePositions: []) {
            LiveMetric.sleep.text($0 * 3600)
        }
        return AXChartDescriptor(title: title, summary: nil, xAxis: xAxis, yAxis: yAxis, additionalAxes: [],
                                 series: [AXDataSeriesDescriptor(name: title, isContinuous: false, dataPoints: zip(times, hours).map { AXDataPoint(x: $0, y: $1) })])
    }
}
