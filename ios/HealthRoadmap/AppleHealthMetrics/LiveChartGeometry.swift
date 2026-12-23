import Foundation

struct LiveChartGeometry {
    let range: LiveRange
    let calendar: Calendar
    /// End of the current day for short ranges, otherwise the current bucket's end.
    let end: Date
    /// Length of the visible range in seconds.
    let window: TimeInterval
    let domain: ClosedRange<Date>

    init(range: LiveRange, now: Date, calendar: Calendar, first: Date?) {
        self.range = range
        self.calendar = calendar
        let today = calendar.dateInterval(of: .day, for: now)?.end ?? now
        end = range.isShort ? today : calendar.dateInterval(of: range.bucket, for: now)?.end ?? today
        let start = range.start(ending: end, calendar: calendar)
        window = end.timeIntervalSince(start)
        let oldest = first.map { calendar.dateInterval(of: range.bucket, for: $0)?.start ?? $0 } ?? start
        domain = min(oldest, start)...end
    }

    var axisFormat: Date.FormatStyle {
        let format = Date.FormatStyle(calendar: calendar, timeZone: calendar.timeZone)
        return switch range {
        case .day: format.hour()
        case .week: format.weekday(.abbreviated)
        case .month: format.day()
        case .sixMonths, .year: format.month(.abbreviated)
        }
    }

    var windowStart: Date { end.addingTimeInterval(-window) }

    func opening(showing reading: Date?) -> Date {
        guard let reading, reading < windowStart else { return windowStart }
        let close = calendar.dateInterval(of: range == .day ? .day : range.bucket, for: reading)?.end ?? reading
        // Uses the window's own length so the reading's bar stays inside it when month lengths differ.
        return max(domain.lowerBound, close.addingTimeInterval(-window))
    }

    /// Pass the previous start of today as wasToday. Keep scrolled-back days in place.
    func following(_ scrolledTo: Date, wasToday: Date) -> Date? {
        let shown = calendar.startOfDay(for: max(scrolledTo, domain.lowerBound))
        guard range == .day, shown == wasToday, wasToday != calendar.startOfDay(for: windowStart) else { return nil }
        return windowStart
    }

    /// Pass the bar start for bars and the day for nights.
    func inView<Item>(_ items: [Item], by date: KeyPath<Item, Date>, from start: Date) -> [Item] {
        let start = max(start, domain.lowerBound)
        let stop = start.addingTimeInterval(window)
        return items.filter { $0[keyPath: date] >= start && $0[keyPath: date] < stop }
    }

    func daysInView(from start: Date) -> [Date] {
        let start = max(start, domain.lowerBound)
        let (first, last) = (calendar.startOfDay(for: start), calendar.startOfDay(for: start.addingTimeInterval(window - 1)))
        return first == last ? [first] : [first, last]
    }

    func label(from start: Date) -> String {
        let start = max(start, domain.lowerBound)
        let stop = start.addingTimeInterval(window - 1)
        let style = Date.IntervalFormatStyle(date: .abbreviated, time: .omitted, locale: .current, calendar: calendar, timeZone: calendar.timeZone)
        return range == .day ? start.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, calendar: calendar, timeZone: calendar.timeZone)) : (start..<stop).formatted(style)
    }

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
