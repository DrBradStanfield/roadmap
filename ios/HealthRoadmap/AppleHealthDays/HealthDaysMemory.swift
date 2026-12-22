import Foundation

/// The person's yes on this phone (US-81 AC5), when days were last saved, the zones they are dated in, and the
/// emptying an erase still owes. No health value.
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

    /// Kept from the first yes until an erase empties the file: this phone has saved days there.
    var zones: HealthZones? {
        get { defaults.data(forKey: "appleHealthDays.zones").flatMap { try? JSONDecoder().decode(HealthZones.self, from: $0) } }
        nonmutating set { defaults.set(newValue.flatMap { try? JSONEncoder().encode($0) }, forKey: "appleHealthDays.zones") }
    }

    /// Accounts whose file an erase has yet to empty (AC6), each with that erase's epoch.
    private var owed: [String: Int] {
        get { defaults.dictionary(forKey: "appleHealthDays.owed") as? [String: Int] ?? [:] }
        nonmutating set { defaults.set(newValue.isEmpty ? nil : newValue, forKey: "appleHealthDays.owed") }
    }

    func owes(_ account: String) -> Int? { owed[account] }

    func owe(_ account: String, epoch: Int) { owed[account] = max(epoch, owed[account] ?? 0) }

    /// The account's file is empty at `erase`: what was kept for the days before it goes. A yes given since stays.
    func emptied(_ account: String, at erase: String?) {
        owed[account] = nil
        if let consent, consent.account != account || consent.erase == erase { return }
        consent = nil
        zones = nil
        lastSave = nil
    }

    /// AC4: at most one save an hour. A clock set back does not hold the next one.
    func due(_ now: Date) -> Bool {
        guard let lastSave else { return true }
        return now < lastSave || now.timeIntervalSince(lastSave) >= 3600
    }
}
