import SwiftUI

/// Keep only a count and a done flag in UserDefaults, never a health value.
final class CloudPrompt {
    private let defaults: UserDefaults
    private static let savesKey = "backup.saves"
    private static let shownKey = "backup.promptShown"
    /// RecordStore's `ownSaves` already taken into account, counted or ignored.
    private var seen = 0

    init(defaults: UserDefaults = .app) {
        self.defaults = defaults
    }

    /// Pass RecordStore's running total of the person's saves.
    func ownSaves(_ total: Int) {
        for _ in seen..<max(seen, total) { saved() }
        seen = max(seen, total)
    }

    /// Onboarding's answers through `total` never count, including the last one.
    func ignoreSaves(upTo total: Int) {
        seen = max(seen, total)
    }

    /// The person's own saves so far, at most 3.
    var saves: Int { defaults.integer(forKey: Self.savesKey) }

    var endsTour: Bool { saves >= 3 }

    var isSpent: Bool { defaults.bool(forKey: Self.shownKey) }

    /// The caller decides which saves count.
    func saved() {
        let saves = defaults.integer(forKey: Self.savesKey)
        if saves < 3 { defaults.set(saves + 1, forKey: Self.savesKey) }
    }

    func isDue(connected: Bool) -> Bool {
        !connected && !isSpent && saves >= 3
    }

    func shown() {
        defaults.set(true, forKey: Self.shownKey)
    }
}

/// The caller marks the prompt shown even if the person swipes it away.
struct CloudPromptView: View {
    let backUp: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                Image(systemName: "externaldrive.badge.icloud")
                    .font(.system(size: 44))
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                Text("Back up your record")
                    .font(.title2.bold())
                    .multilineTextAlignment(.center)
                Text("Your record is only on this iPhone. Keep a copy in your own Dropbox or Google Drive, so a lost phone does not lose it. Dr Brad's server never sees it.")
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
                // The caller closes the prompt, then opens Sync once it has gone.
                Button("Back up", action: backUp)
                .buttonStyle(.accent)
                .accessibilityIdentifier("backup.backUp")
                Button("Not now") { dismiss() }
                    .accessibilityIdentifier("backup.notNow")
            }
            .padding(24)
        }
        .scrollBounceBehavior(.basedOnSize)
        .partSheetDetents([.medium, .large])
    }
}
