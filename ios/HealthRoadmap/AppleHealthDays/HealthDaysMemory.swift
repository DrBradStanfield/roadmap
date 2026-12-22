import Foundation

/// The person's yes on this phone (US-81 AC5), and when days were last saved. No health value.
struct HealthDaysMemory {
    /// Whose file, and at which erase: a change of either asks again.
    struct Consent: Codable, Equatable {
        let account: String
        let erase: String
    }

    var defaults: UserDefaults = .app

    var consent: Consent? {
        get { defaults.data(forKey: "appleHealthDays.consent").flatMap { try? JSONDecoder().decode(Consent.self, from: $0) } }
        nonmutating set { defaults.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: "appleHealthDays.consent") }
    }

    var lastSave: Date? {
        get { defaults.object(forKey: "appleHealthDays.lastSave") as? Date }
        nonmutating set { defaults.set(newValue, forKey: "appleHealthDays.lastSave") }
    }

    /// AC4: at most one save an hour. A clock set back does not hold the next one.
    func due(_ now: Date) -> Bool {
        guard let lastSave else { return true }
        return now < lastSave || now.timeIntervalSince(lastSave) >= 3600
    }
}
