import Observation
import UserNotifications

/// Set as the notification center's delegate before launch finishes
/// so cold-start taps still land.
@MainActor
@Observable
final class ReminderTaps: NSObject, UNUserNotificationCenterDelegate {
    /// Counts reminder taps. RootView watches for changes.
    private(set) var planRequests = 0

    // The async forms have been reported to finish off the main thread,
    // which UIKit refuses. Answer the completion handlers at once.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let ours = response.notification.request.identifier.hasPrefix(ReminderScheduler.prefix)
        if ours { Task { @MainActor in self.planRequests += 1 } }
        completionHandler()
    }

    // Keep the wording generic. Banners also appear while the app is open.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }
}
