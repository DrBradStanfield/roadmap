import SwiftUI
import UIKit

/// SwiftUI's graphical DatePicker always shows a selection and ignores a tap on that day.
struct DayCalendar: UIViewRepresentable {
    /// Tapped day as Gregorian YYYY-MM-DD.
    let picked: (String) -> Void
    /// Spoken name for the calendar.
    let label: String

    func makeCoordinator() -> Coordinator { Coordinator(picked: picked) }

    // Use Gregorian. A phone set to the Japanese or Buddhist calendar could otherwise send year 0008 or 2569.
    func makeUIView(context: Context) -> UICalendarView {
        let view = Self.calendar(delegate: context.coordinator)
        view.accessibilityLabel = label
        return view
    }

    func updateUIView(_ view: UICalendarView, context: Context) {
        context.coordinator.picked = picked
    }

    static func calendar(delegate: Coordinator, now: Date = .now, calendar: Calendar = DayText.gregorian) -> UICalendarView {
        let view = UICalendarView()
        view.calendar = calendar
        view.availableDateRange = DateInterval(start: .distantPast, end: now)
        delegate.calendar = calendar
        let selection = UICalendarSelectionSingleDate(delegate: delegate)
        selection.selectedDate = nil
        view.selectionBehavior = selection
        return view
    }

    final class Coordinator: NSObject, UICalendarSelectionSingleDateDelegate {
        var picked: (String) -> Void
        /// The displayed calendar, used when the selection has none.
        var calendar = DayText.gregorian
        init(picked: @escaping (String) -> Void) { self.picked = picked }

        func dateSelection(_ selection: UICalendarSelectionSingleDate, didSelectDate components: DateComponents?) {
            guard var components else { return }
            let source = components.calendar ?? calendar
            components.hour = 12
            guard let date = source.date(from: components) else { return }
            picked(DayText.iso(date, calendar: source))
        }
    }
}
