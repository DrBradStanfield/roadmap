/// US-72 AC21. An unavailable page cannot carry an earlier import's results.
enum HealthRecordsDisplay {
    case unavailable
    case available(HealthRecordsImport, MedicationImport?)

    var labs: HealthRecordsImport {
        switch self {
        case .unavailable: .idle
        case .available(let labs, _): labs
        }
    }

    var medicine: MedicationImport? {
        switch self {
        case .unavailable: nil
        case .available(_, let medicine): medicine
        }
    }

    var message: String? {
        switch self {
        case .unavailable: HealthRecordsText.unavailable
        case .available: nil
        }
    }

    var buttons: HealthRecordsButtons {
        switch self {
        case .unavailable: HealthRecordsButtons(start: .hidden, done: .enabled)
        case .available(let labs, let medicine): HealthRecordsButtons.buttons(for: labs, medicine: medicine)
        }
    }
}

struct HealthRecordsButtons {
    enum Availability { case hidden, enabled, disabled }
    let start, done: Availability

    static func buttons(for labs: HealthRecordsImport, medicine: MedicationImport?) -> Self {
        let busy = labs == .asking || labs == .importing || medicine == .asking || medicine == .importing
        let visible: Availability = busy ? .disabled : .enabled
        return Self(start: labs.complete && (medicine?.complete ?? true) ? .hidden : visible,
                    done: labs.complete || medicine?.complete == true ? visible : .hidden)
    }
}

extension AppleHealthSync {
    func recordsDisplay(labs: HealthRecordsImport, medicine: MedicationImport?) -> HealthRecordsDisplay {
        offersHealthRecords ? .available(labs, medicine) : .unavailable
    }
}
