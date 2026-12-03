import Foundation

/// Where a range's chart starts and ends: it ends with the current hour's day, week or
/// month (today shows as it stands, AC2) and scrolls back across every value, a range at
/// a time, as Apple Health's does. Real instants in the phone's zone.
struct LiveChartGeometry {
    let range: LiveRange
    let calendar: Calendar
    /// The end of the bucket holding now.
    let end: Date
    /// A range's length.
    let window: TimeInterval
    let domain: ClosedRange<Date>

    init(range: LiveRange, now: Date, calendar: Calendar, first: Date?) {
        self.range = range
        self.calendar = calendar
        let today = calendar.dateInterval(of: .day, for: now)?.end ?? now
        end = range.isShort ? today : calendar.dateInterval(of: range.bucket, for: now)?.end ?? today
        let start = range.start(ending: end, calendar: calendar)
        window = end.timeIntervalSince(start)
        // From the start of the oldest value's bar: a week or month begins before its first day.
        let oldest = first.map { calendar.dateInterval(of: range.bucket, for: $0)?.start ?? $0 } ?? start
        domain = min(oldest, start)...end
    }

    /// The axis labels, as Apple Health's: hours, weekdays, days of the month, or months.
    var axisFormat: Date.FormatStyle {
        let format = Date.FormatStyle(calendar: calendar, timeZone: calendar.timeZone)
        return switch range {
        case .day: format.hour()
        case .week: format.weekday(.abbreviated)
        case .month: format.day()
        case .sixMonths, .year: format.month(.abbreviated)
        }
    }

    /// The first instant shown when the chart opens: a range back from the end.
    var windowStart: Date { end.addingTimeInterval(-window) }

    /// Where the chart opens: a range back from the end, or, when the card's reading is
    /// older, the range ending with the reading's day (on D), week or month, so a page never
    /// opens empty after a card with a value (Codex R2).
    func opening(showing reading: Date?) -> Date {
        guard let reading, reading < windowStart else { return windowStart }
        let close = calendar.dateInterval(of: range == .day ? .day : range.bucket, for: reading)?.end ?? reading
        // The window's own length, so the reading's bar is always inside it (months differ).
        return max(domain.lowerBound, close.addingTimeInterval(-window))
    }

    /// D after a wake (N5): a window on the day that was today moves to the new today; one the
    /// person scrolled back stays. Nil when nothing moves.
    func following(_ scrolledTo: Date, wasToday: Date) -> Date? {
        let shown = calendar.startOfDay(for: max(scrolledTo, domain.lowerBound))
        guard range == .day, shown == wasToday, wasToday != calendar.startOfDay(for: windowStart) else { return nil }
        return windowStart
    }

    /// The items whose date falls in view: bars by their start, nights by their day.
    func inView<Item>(_ items: [Item], by date: KeyPath<Item, Date>, from start: Date) -> [Item] {
        let start = max(start, domain.lowerBound)
        let stop = start.addingTimeInterval(window)
        return items.filter { $0[keyPath: date] >= start && $0[keyPath: date] < stop }
    }

    /// The days a D window starting at `start` overlaps: one, or two when it straddles midnight.
    func daysInView(from start: Date) -> [Date] {
        let start = max(start, domain.lowerBound)
        let (first, last) = (calendar.startOfDay(for: start), calendar.startOfDay(for: start.addingTimeInterval(window - 1)))
        return first == last ? [first] : [first, last]
    }

    /// The span in view, as Apple Health writes it under the headline.
    func label(from start: Date) -> String {
        let start = max(start, domain.lowerBound)
        let stop = start.addingTimeInterval(window - 1)
        let style = Date.IntervalFormatStyle(date: .abbreviated, time: .omitted, locale: .current, calendar: calendar, timeZone: calendar.timeZone)
        return range == .day ? start.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, calendar: calendar, timeZone: calendar.timeZone)) : (start..<stop).formatted(style)
    }

    /// A touched bucket's span: its hour, day, week or month.
    func label(of start: Date) -> String {
        let format = Date.FormatStyle(calendar: calendar, timeZone: calendar.timeZone)
        switch range {
        case .day:
            let stop = calendar.date(byAdding: .hour, value: 1, to: start) ?? start
            return (start..<stop).formatted(Date.IntervalFormatStyle(date: .omitted, time: .shortened, locale: .current, calendar: calendar, timeZone: calendar.timeZone))
        case .week, .month: return start.formatted(format.weekday(.abbreviated).day().month(.abbreviated).year())
        case .sixMonths:
            let stop = calendar.date(byAdding: .day, value: 6, to: start) ?? start
            return (start..<stop).formatted(Date.IntervalFormatStyle(date: .abbreviated, time: .omitted, locale: .current, calendar: calendar, timeZone: calendar.timeZone))
        case .year: return start.formatted(format.month(.wide).year())
        }
    }
}
