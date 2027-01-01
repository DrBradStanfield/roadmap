import Foundation

/// Record days are YYYY-MM-DD calendar dates, never shifted by time zone.
/// Use Gregorian so iOS never saves a Japanese era year or Buddhist year.
enum DayText {
    static var gregorian: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        calendar.locale = .current
        return calendar
    }

    static let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        return calendar
    }()

    static func iso(_ date: Date, calendar: Calendar = .current) -> String {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        let parts = gregorian.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func short(_ day: String, locale: Locale = .autoupdatingCurrent) -> String {
        date(day)?.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, locale: locale, timeZone: .gmt)) ?? day
    }

    static func monthYear(_ day: String, locale: Locale = .autoupdatingCurrent) -> String {
        date(day)?.formatted(Date.FormatStyle(locale: locale, timeZone: .gmt).month(.abbreviated).year()) ?? day
    }

    static func when(_ date: Date, time: Bool = false, now: Date, calendar: Calendar, words: ResolvedWords) -> String {
        if calendar.isDate(date, inSameDayAs: now) {
            return time ? date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, calendar: calendar, timeZone: calendar.timeZone)) : words.history.today
        }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) { return words.history.yesterday }
        return date.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, calendar: calendar, timeZone: calendar.timeZone))
    }

    static func when(day: String, now: Date, calendar: Calendar, words: ResolvedWords) -> String {
        noon(day, timeZone: calendar.timeZone).map { when($0, now: now, calendar: calendar, words: words) } ?? day
    }

    /// Charts place record days at midnight UTC.
    static func date(_ day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return utc.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    /// Local noon is least likely to show on another day.
    static func noon(_ day: String, timeZone: TimeZone = .current) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    /// Screening dates can be YYYY-MM or a stored full day (YYYY-MM-DD).
    static func month(_ month: String, locale: Locale = .autoupdatingCurrent) -> String {
        let day = month.count == 7 ? "\(month)-01" : month
        guard [7, 10].contains(month.count), let date = date(day), iso(date, calendar: utc) == day else { return month }
        let style = Date.FormatStyle(locale: locale, timeZone: .gmt)
        return date.formatted(month.count == 10 ? style.day().month(.wide).year() : style.month(.wide).year())
    }

    /// `month` is 1-based (1 = January). A synced record can hold any number, which shows as itself.
    static func monthName(_ month: Int) -> String {
        (1...12).contains(month) ? gregorian.monthSymbols[month - 1] : String(month)
    }

    /// Uses UTC+14 to match merge.ts latestDayOnEarth, so the UI never clamps a month the engine accepts.
    static func latestBirthMonth(year: Int, now: Date) -> Int {
        year == latestBirthYear(now: now) ? furthestAhead.component(.month, from: now) : 12
    }

    static func latestBirthYear(now: Date) -> Int { furthestAhead.component(.year, from: now) }

    private static let furthestAhead: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 14 * 3600)!
        return calendar
    }()

    /// Keep a stored future month, or one that is no month, visible in the picker.
    static func birthMonths(year: Int, now: Date, keeping stored: Int? = nil) -> [Int] {
        let latest = latestBirthMonth(year: year, now: now)
        return Array(1...latest) + (stored.map { (1...latest).contains($0) ? [] : [$0] } ?? [])
    }

    static func birthYears(now: Date) -> [Int] {
        Array((earliestBirthYear...gregorian.component(.year, from: now)).reversed())
    }

    static let earliestBirthYear = 1900
}
