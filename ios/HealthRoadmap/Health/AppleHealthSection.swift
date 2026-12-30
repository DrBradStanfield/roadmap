import SwiftUI

/// The Apple Health section of My health's settings sheet (US-25 AC15): one row to connect,
/// then the sync's state. Readings land in My health's rows; typed values go to Health.
/// The sync comes from the environment (HealthRoadmapApp), so the sheet needs one line.
struct AppleHealthSection: View {
    @Environment(AppleHealthSync.self) private var health: AppleHealthSync?
    /// US-56: the live cards' disclosure lives here now (My health, round 4), said once.
    @Environment(LiveHealth.self) private var live: LiveHealth?
    @Environment(AppleHealthDays.self) private var days: AppleHealthDays?

    var body: some View {
        if let health, health.status != .unavailable {
            Section {
                if health.connected {
                    Label(Self.text(health.status), systemImage: "heart.text.square")
                        .foregroundStyle(.secondary)
                } else {
                    Button {
                        Task { await health.connect() }
                    } label: {
                        Label("Connect Apple Health", systemImage: "heart.text.square")
                    }
                }
                daysRow(connected: health.connected)
                recordsRow(health)
            } header: {
                SectionTitle.appleHealth()
            } footer: {
                VStack(alignment: .leading, spacing: 4) {
                    if case .failed(let why) = health.status { Text(why).foregroundStyle(.red) }
                    if health.status == .notAllowed { Text(LiveFooter.access) }
                    if health.owedFooter { Text(EraseText.healthOwed) }
                    // Seen once it was drawn and the person leaves (US-72 AC18).
                    if health.undatedFooter { Text(Self.undated).onDisappear { health.undatedSeen() } }
                    Text("Weight, height, waist and blood pressure come in from Apple Health. Values you type here go to Apple Health. \(Self.typedKept) Deleting a reading in Apple Health leaves it here.")
                    if live?.available == true { Text(cardsLine) }
                }
            }
        } else if health != nil || live?.available == true {
            Section {
                daysRow(connected: false)
                if let health { recordsRow(health) }
            } header: {
                SectionTitle.appleHealth()
            } footer: {
                if live?.available == true { Text(cardsLine) }
            }
        }
    }

    /// Off is never out of reach: a switch that is on shows even while Apple Health is not connected (US-81 AC7).
    static func showsDays(connected: Bool, isOn: Bool) -> Bool { connected || isOn }

    @ViewBuilder
    private func daysRow(connected: Bool) -> some View {
        if let days, let provider = days.provider, Self.showsDays(connected: connected, isOn: days.isOn) {
            HealthDaysRow(days: days, provider: provider)
        }
    }

    private var cardsLine: String {
        guard let days, days.isOn, let provider = days.provider else { return LiveFooter.cards }
        return "\(HealthDaysText.kept(provider.label)) \(LiveFooter.access)"
    }

    private func recordsRow(_ health: AppleHealthSync) -> some View {
        NavigationLink {
            HealthRecordsPage(health: health, done: nil)
        } label: {
            LabeledContent {
                Text(health.offersHealthRecords ? HealthRecordsText.settingsStatus : HealthRecordsText.settingsUnavailable)
            } label: {
                Label(HealthRecordsText.settingsRow, systemImage: "list.clipboard").labelStyle(BesideIcon())
            }
        }
        .accessibilityIdentifier("settings.healthRecords")
    }

    /// TYPED_VALUE_KEPT in health-core.
    static let typedKept = "A value you typed is kept, unless Apple Health has a very high blood pressure for that day."

    /// A lab result was skipped for a bad date (US-72 AC18, the owner's words).
    static let undated = "Some results could not be read."

    static func text(_ status: AppleHealthSync.Status) -> String {
        switch status {
        case .working: "Reading Apple Health…"
        case .upToDate(let at): "Up to date, checked \(at.formatted(date: .omitted, time: .shortened))"
        case .waitingForUnlock: "Waiting for the iPhone to be unlocked"
        case .notAllowed: "Apple Health isn't connected"
        default: ""
        }
    }
}
