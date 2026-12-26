import SwiftUI
import UIKit

/// Ask iOS for permission with no message of ours first (App Review 5.1.1(iv)).
struct RemindersSection: View {
    @Environment(ReminderScheduler.self) private var scheduler
    @State private var refused = false

    var body: some View {
        Section {
            Toggle("Remind me when something is due", isOn: Binding(
                get: { scheduler.optedIn },
                set: { on in
                    Task { if on { await ask() } else { await scheduler.optOut() } }
                }
            ))
            switch Self.permissionRow(optedIn: scheduler.optedIn, permission: scheduler.permission) {
            case .openSettings: Button("Notifications are off in iPhone Settings. Turn them on") { openSettings() }
            case .allow: Button("Allow notifications") { Task { await ask() } }
            case nil: EmptyView()
            }
            ForEach(scheduler.reminders?.upcoming ?? [], id: \.category) { item in
                HStack(alignment: .firstTextBaseline) {
                    Text(item.label)
                    Spacer()
                    Text(item.overdue ? "Due now" : item.dueText)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                }
            }
        } header: {
            SectionTitle.reminders()
        } footer: {
            Text("Worked out on this iPhone from your record, with nothing sent anywhere. The lock screen says only that a check-up is due, never which one.")
        }
        .alert("Notifications are off", isPresented: $refused) {
            Button("Open Settings") { openSettings() }
            Button("OK", role: .cancel) {}
        } message: {
            Text("Allow notifications for Dr Brad in Settings to get reminders.")
        }
    }

    enum PermissionRow: Equatable { case openSettings, allow }

    /// After a refusal, iOS shows no prompt on retry. Only Settings can change it.
    nonisolated static func permissionRow(optedIn: Bool, permission: NotificationPermission?) -> PermissionRow? {
        switch permission {
        case .denied: .openSettings
        case .notAsked: optedIn ? .allow : nil
        case .allowed, nil: nil
        }
    }

    /// Only a refusal points to Settings; a grant with an unreadable record is not one.
    private func ask() async {
        _ = await scheduler.optIn()
        refused = scheduler.permission == .denied
    }

    private func openSettings() {
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
            UIApplication.shared.open(url)
        }
    }
}
