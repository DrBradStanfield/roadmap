import UserNotifications

/// iOS Settings has no switch for the app until it has asked.
/// For `notAsked`, ask again instead of pointing there.
enum NotificationPermission: Equatable {
    case allowed, denied, notAsked
}

@MainActor
protocol NotificationScheduling {
    func requestPermission() async throws -> Bool
    func permission() async -> NotificationPermission
    func pendingIdentifiers() async -> [String]
    func removePending(_ identifiers: [String])
    func add(_ request: UNNotificationRequest) async throws
}

extension UNUserNotificationCenter: NotificationScheduling {
    func requestPermission() async throws -> Bool {
        try await SwitcherCover.shared.expectingPrompt { try await requestAuthorization(options: [.alert, .sound]) }
    }

    func permission() async -> NotificationPermission {
        switch await notificationSettings().authorizationStatus {
        case .authorized, .provisional, .ephemeral: .allowed
        case .notDetermined: .notAsked
        default: .denied
        }
    }

    func pendingIdentifiers() async -> [String] {
        await pendingNotificationRequests().map(\.identifier)
    }

    func removePending(_ identifiers: [String]) {
        removePendingNotificationRequests(withIdentifiers: identifiers)
    }
}
