import SwiftUI

/// Every word of US-81 on the iPhone (Brad approved them 2026-12-23).
enum HealthDaysText {
    static func title(_ provider: String) -> String { "Save your Apple Health days to \(provider)?" }
    static func body(_ provider: String) -> String {
        "Your resting heart rate, VO2 max, steps and sleep, one entry per day, for all the days Apple Health has. They go to your own \(provider), in a file called apple-health.json, and show on the website when you connect the same \(provider) there. Dr Brad's server never receives them. You can turn this off at any time, which empties the file."
    }
    static let agree = "Save them"
    static let decline = "Not now"
    static let takeOver = "Save from this iPhone from now on?"
    static let takeOverBody = "These days are already being saved, from another iPhone or from this app before it was reinstalled. Days already saved are kept."
    static let takeOverAgree = "Use this iPhone"
    /// Health-core's words (erase-outcome.ts) for a file that was not reached.
    static let eraseUnreached = "Any Apple Health data saved in your cloud folder could not be deleted just now. Delete all your data again to finish."
    static func row(_ provider: String) -> String { "Save Apple Health days to \(provider)" }
    static func kept(_ provider: String) -> String {
        "From Apple Health. Kept on this iPhone, and saved by day to your own \(provider) in apple-health.json. Not in your record."
    }
    static func problem(_ problem: AppleHealthDays.Problem, _ provider: String) -> String {
        switch problem {
        case .notRead: "\(provider) could not be read, so nothing changed. Try again."
        case .notTurnedOn: "This could not be turned on. Try again."
        case .notTurnedOff: "This could not be turned off just now, so it is still on. Try again."
        case .otherPhone: "Another iPhone saves these now, so this one stopped."
        }
    }
}

struct HealthDaysRow: View {
    let days: AppleHealthDays
    let provider: CloudProvider

    private var problem: String? {
        if case .idle(let problem?) = days.phase { HealthDaysText.problem(problem, provider.label) } else { nil }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Toggle(isOn: Binding(get: { days.isOn }, set: { on in Task { await days.turn(on) } })) {
                Label {
                    Text(HealthDaysText.row(provider.label))
                } icon: {
                    if days.phase.busy { ProgressView() } else { Image(systemName: "calendar.badge.checkmark") }
                }
            }
            .disabled(days.phase.busy)
            .accessibilityIdentifier("settings.healthDays")
            if let problem {
                Text(problem)
                    .font(.footnote)
                    .foregroundStyle(.red)
            }
        }
        .announces(problem)
        .sheet(isPresented: Binding(get: { days.phase.offer != nil }, set: { if !$0 { days.decline() } })) {
            if let offer = days.phase.offer { HealthDaysCard(days: days, offer: offer, provider: provider) }
        }
    }
}

struct HealthDaysCard: View {
    let days: AppleHealthDays
    let offer: AppleHealthDays.Offer
    let provider: CloudProvider
    @ScaledMetric(relativeTo: .body) private var square = 48.0

    private var agreeing: Bool { days.phase == .agreeing(offer) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Image(systemName: "heart.fill")
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(.white)
                    .frame(width: square, height: square)
                    .background(Color.pink.gradient, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityHidden(true)
                Text(offer == .takeOver ? HealthDaysText.takeOver : HealthDaysText.title(provider.label))
                    .font(.title2.bold())
                    .accessibilityAddTraits(.isHeader)
                Text(offer == .takeOver ? HealthDaysText.takeOverBody : HealthDaysText.body(provider.label))
                    .foregroundStyle(.secondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(24)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 8) {
                Button { Task { await days.agree() } } label: {
                    ZStack {
                        Text(offer == .takeOver ? HealthDaysText.takeOverAgree : HealthDaysText.agree).opacity(agreeing ? 0 : 1)
                        if agreeing { ProgressView() }
                    }
                    .font(.body.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 32)
                    .onAccentLabel()
                }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("healthDays.agree")
                Button(HealthDaysText.decline) { days.decline() }
                    .frame(minHeight: 44)
            }
            .controlSize(.large)
            .disabled(agreeing)
            .padding(.horizontal, 24)
            .padding(.vertical, 12)
            .background(.bar)
        }
        .interactiveDismissDisabled(agreeing)
    }
}

/// Saves when the record opens and whenever the app comes forward; a synced record pays an erase's owed emptying.
struct SavesHealthDays: ViewModifier {
    let days: AppleHealthDays
    let sync: CloudSync
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content
            .onChange(of: days.isOn, initial: true) { _, on in if on { save() } }
            .onChange(of: sync.status, initial: true) { _, status in
                if case .synced = status { Task { await sync.payHealthDaysErase() } }
            }
            .onChange(of: scenePhase) { _, phase in if phase == .active { save() } }
    }

    private func save() { Task { await days.save() } }
}
