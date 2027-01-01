import Foundation
import Observation

/// HealthKit never reports read refusal, so nothingFound covers that too.
enum HealthRecordsImport: Equatable, Sendable {
    case idle
    /// Health's own lab results sheet may be up.
    case asking
    case importing
    case imported(Int, names: [String])
    case upToDate
    case noneAdded
    case nothingFound
    case failed(String)

    enum Event: Equatable {
        case tapped
        case answered
        case ended(Ended)
        case erased
    }

    struct Ended: Equatable, Sendable {
        var found = false
        // Whether the record holds any of these results.
        var active = false
        var rows = 0
        var names: [String] = []
        var failure: String?

        var outcome: HealthRecordsImport {
            if rows > 0 { return .imported(rows, names: names) }
            if let failure { return .failed(failure) }
            if !found { return .nothingFound }
            return active ? .upToDate : .noneAdded
        }
    }

    static func transition(_ state: Self, _ event: Event) -> (state: Self, started: Bool) {
        switch (state, event) {
        case (_, .erased): return (.idle, false)
        case (.idle, .tapped), (.nothingFound, .tapped), (.failed, .tapped):
            return (.asking, true)
        case (.asking, .answered): return (.importing, false)
        case (.asking, .ended(let end)), (.importing, .ended(let end)):
            return (end.outcome, false)
        default: return (state, false)
        }
    }

    var complete: Bool {
        switch self {
        case .imported, .upToDate, .noneAdded: true
        default: false
        }
    }

    var outcome: (headline: String, detail: String?)? {
        switch self {
        case .idle, .asking, .importing: nil
        case .imported(let rows, _): (HealthRecordsText.imported(rows), nil)
        case .upToDate: (HealthRecordsText.upToDate, nil)
        case .noneAdded: (HealthRecordsText.noneAdded, HealthRecordsText.unreadable)
        case .nothingFound: (HealthRecordsText.nothingFound, HealthRecordsText.howToAdd)
        case .failed(let words): (words, nil)
        }
    }

    private static let limit = 6

    var lines: [String] {
        guard case .imported(let rows, let names) = self, !names.isEmpty else { return [] }
        let shown = Array(names.prefix(Self.limit))
        return rows > shown.count ? shown + ["and \(rows - shown.count) more"] : shown
    }

    @MainActor @Observable final class Summary {
        @ObservationIgnored private weak var health: AppleHealthSync?
        fileprivate var target: AppleHealthSync.ClinicalTarget
        private(set) var phase = HealthRecordsImport.idle

        init(_ health: AppleHealthSync) {
            self.health = health
            target = health.clinicalTarget
        }

        var isCurrent: Bool {
            // A cloud opened during permission becomes the destination.
            // Once reading, even a queued save must still belong to it.
            phase == .asking ? health?.labIdentity == target.identity : health?.clinicalTarget == target
        }
        // Hide the old result even during the frame before onChange delivers the erase.
        var state: HealthRecordsImport { isCurrent ? phase : .idle }

        func send(_ event: Event) {
            phase = HealthRecordsImport.transition(phase, event).state
        }

        // A manual save after the import's ordered save is not the import's.
        func saved(revision: Int) {
            guard let health else { return }
            let store = health.store
            if store.revision == revision + 1 { health.manualClinicalRevision = store.revision }
        }
    }
}

extension HealthRecordsImport.Ended {
    init(saved counts: HealthRecordCounts?) {
        // Missing or unreadable lines leave the count without names.
        let lines = counts?.lines?.value
        self.init(found: true, active: counts?.held?.value ?? false,
                  rows: lines?.count ?? counts.map { $0.added + $0.corrected } ?? 0, names: lines ?? [])
    }
}

enum HealthRecordsText {
    static let source = "Apple Health"
    static let sourceDetail = "Lab results and medicines from Health Records"
    static let sourceFooter = "Lab results and medicines your healthcare provider sent to the Health app. The app reads those and nothing else from your health records."
    static let about = "Your healthcare provider can send lab results and medicines to the Health app on this iPhone. This app reads those lab results and medicines, and nothing else from your health records. It adds the lab results it recognises to your blood tests, and lists your medicines for you to review."
    static let unavailable = "Health Records is not available on this iPhone. Apple offers it in the US, Canada and the UK."
    static let settingsUnavailable = "Not available on this iPhone"
    static let importButton = "Import lab results"
    static let importRecords = "Import from Health Records"
    static func importedMedicines(_ count: Int) -> String {
        count == 1 ? "Imported 1 medicine." : "Imported \(count) medicines."
    }
    static let medicinesUpdated = "Updated your medicines from Health Records."
    static let medicinesUpToDate = "Your medicines from Health Records are already in your record."
    static let noMedicines = "No medicines found in Health Records."
    static let done = "Done"
    static let reading = "Reading Health Records…"
    static func imported(_ rows: Int) -> String { rows == 1 ? "Imported 1 lab result." : "Imported \(rows) lab results." }
    static let upToDate = "Your lab results from Health Records are already in your blood tests."
    static let noneAdded = "No new lab results to add."
    static let unreadable = "The results in Health Records are already in your record, or are not ones this app reads yet."
    static let nothingFound = "No lab results found in Health Records."
    // Use the app's name as the Health app lists it.
    static let appName = "Dr Brad"
    static let howToAdd = "To add your provider: open the Health app, tap Browse, then Health Records, then Add Account. To let this app read them: Health app › Sharing › Apps › \(appName)."
    static let failed = "Something went wrong inside the app."
    static let footnote = "Health Records is offered by Apple in the US, Canada and the UK. Results stay in your record, on this iPhone or in your own cloud."
    static let settingsRow = "Health Records"
    static let settingsStatus = "Lab results and medicines"
    static let onboarding = "Lab results and medicines your healthcare provider sent to Health Records come in too, so your blood tests fill in and your medicines are ready for you to check."
}

extension MedicationImport {
    var complete: Bool {
        switch self {
        case .imported, .updated, .upToDate: true
        default: false
        }
    }

    var outcome: String? {
        switch self {
        case .idle, .asking, .importing: nil
        case .imported(let count): HealthRecordsText.importedMedicines(count)
        case .updated: HealthRecordsText.medicinesUpdated
        case .upToDate: HealthRecordsText.medicinesUpToDate
        case .nothingFound: HealthRecordsText.noMedicines
        case .failed: HealthRecordsText.failed
        }
    }
}

extension AppleHealthSync {
    var availableMedicinePage: MedicationImport.Summary? {
        guard offersHealthRecords, store.engine.hasMedicineDoors else { return nil }
        return medicineImportPage
    }

    struct LabIdentity: Equatable {
        let generation, erasures: Int
    }

    var labIdentity: LabIdentity { LabIdentity(generation: generation, erasures: store.erasures) }

    // nil means Connect, which covers every kind.
    func askForRecords(_ kinds: Set<ClinicalKind>?) async throws {
        if let pending = requests[nil] { return try await pending.value }
        if let kinds, let pending = requests[kinds] ?? requests[[.labs, .medicines]] {
            return try await pending.value
        }
        guard kinds == nil || offersHealthRecords else { return }
        let started = labIdentity
        let request = Task { @MainActor [requests] in
            defer { self.requests[kinds] = nil }
            for earlier in requests.values { _ = await earlier.result }
            guard started == labIdentity else { throw CancellationError() }
            try await store.engine.gate.run {
                let due: Set<ClinicalKind>
                if let kinds { due = try await client.requestRecords(kinds) }
                else { due = try await client.requestAuthorization() }
                if due.contains(.medicines) { medicationMemory.asked = .now }
                if due.contains(.labs) {
                    memory.labResultsAsked = .now
                    analytics?.event(.healthRecordsAsked)
                }
            }
        }
        requests[kinds] = request
        try await request.value
    }

    /// Only the query is exclusive. Each caller checks its own erase guard after waiting.
    func readRecords(_ kind: ClinicalKind, after anchor: Data?, check: @escaping @MainActor () throws -> Void) async throws -> HealthRecordBatch {
        let query = Task { @MainActor [labTurn] in
            await labTurn?.value
            try check()
            return try await client.records(kind, after: anchor)
        }
        labTurn = Task { _ = await query.result }
        return try await query.value
    }

    typealias LabImport = (summary: HealthRecordsImport.Summary, task: Task<HealthRecordsImport, Never>)

    // Keep the same summary through completion, even if the page joined mid-read.
    var importPage: HealthRecordsImport.Summary {
        if let labImport, labImport.summary.isCurrent { return labImport.summary }
        return HealthRecordsImport.Summary(self)
    }

    typealias RecordsPermission = Task<ClinicalTarget, Error>

    // Capture the destination once after Apple's sheet, even if one reader resumes later.
    func permission(for kinds: Set<ClinicalKind>) -> RecordsPermission {
        let identity = labIdentity
        let (gate, ticket) = (store.engine.gate, store.engine.gate.admit())
        return Task { @MainActor in
            try await gate.carry(ticket) {
                guard identity == labIdentity else { throw CancellationError() }
                try await askForRecords(kinds)
                return clinicalTarget
            }
        }
    }

    func tapRecords(labs: HealthRecordsImport, medicine: MedicationImport?) -> (labs: LabImport?, medicines: MedicationRun?)? {
        guard recordsDisplay(labs: labs, medicine: medicine).buttons.start == .enabled else { return nil }
        guard labImport?.summary.isCurrent != true, medicationImport?.summary.isCurrent != true else { return nil }
        var kinds = Set<ClinicalKind>()
        if HealthRecordsImport.transition(labs, .tapped).started { kinds.insert(.labs) }
        if let medicine, !medicine.complete { kinds.insert(.medicines) }
        let request = permission(for: kinds)
        return (kinds.contains(.labs) ? importHealthRecords(request) : nil,
                kinds.contains(.medicines) ? importMedicines(request) : nil)
    }

    /// Claim before suspension so a second page joins even if the first closed.
    func importHealthRecords(_ request: RecordsPermission? = nil) -> LabImport {
        if let labImport, labImport.summary.isCurrent { return labImport }
        let summary = HealthRecordsImport.Summary(self)
        summary.send(.tapped)
        let (gate, ticket) = (store.engine.gate, store.engine.gate.admit())
        let task = Task { @MainActor in
            let end = await gate.carry(ticket) { await readHealthRecords(summary, request: request) }
            if let end, summary.isCurrent { summary.send(.ended(end)) }
            else { summary.send(.erased) }
            if labImport?.summary === summary { labImport = nil }
            return summary.state
        }
        labImport = (summary, task)
        return (summary, task)
    }

    private func readHealthRecords(_ summary: HealthRecordsImport.Summary, request: RecordsPermission?) async -> HealthRecordsImport.Ended? {
        let failed = HealthRecordsImport.Ended(failure: HealthRecordsText.failed)
        guard summary.isCurrent else { return nil }
        guard offersHealthRecords else { return failed }
        let target: ClinicalTarget
        do { target = try await (request ?? permission(for: [.labs])).value } catch { return failed }
        guard summary.isCurrent, target == clinicalTarget else { return nil }
        summary.target = target
        summary.send(.answered)
        do {
            let batch = try await readRecords(.labs, after: nil) {
                guard summary.isCurrent else { throw CancellationError() }
            }
            guard summary.isCurrent else { return nil }
            guard !batch.records.isEmpty else { return HealthRecordsImport.Ended() }
            let result = await store.applyNow(.healthRecords(batch.records), on: target.mark, summary: summary)
            guard summary.isCurrent else { return nil }
            guard case .saved(let counts)? = result else {
                return HealthRecordsImport.Ended(found: true, failure: HealthRecordsText.failed)
            }
            if counts?.landed == true { analytics?.event(.healthRecordsImported) }
            return HealthRecordsImport.Ended(saved: counts)
        } catch HealthStoreError.locked {
            return HealthRecordsImport.Ended(failure: HealthStoreError.locked.localizedDescription)
        } catch {
            return failed
        }
    }
}
