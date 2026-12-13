import Foundation
import Observation

/// Apple hides read refusal. An empty answer cannot say why nothing came back.
enum MedicationImport: Equatable, Sendable {
    case idle, asking, importing, imported(Int), upToDate, nothingFound, failed

    enum Event: Equatable {
        case tapped, answered, ended(MedicationImportCounts?), erased
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        case (_, .erased): return .idle
        case (.idle, .tapped), (.nothingFound, .tapped), (.failed, .tapped): return .asking
        case (.asking, .answered): return .importing
        case (.asking, .ended(let counts)), (.importing, .ended(let counts)):
            guard let counts else { return .failed }
            let added = counts.added + counts.withdrawn
            if added > 0 { return .imported(added) }
            if counts.notRead > 0 { return .failed }
            return counts.alreadyInRecord > 0 ? .upToDate : .nothingFound
        default: return state
        }
    }

    @MainActor @Observable final class Summary {
        @ObservationIgnored private weak var health: AppleHealthSync?
        let target: AppleHealthSync.ClinicalTarget
        private var phase = MedicationImport.idle

        init(_ health: AppleHealthSync) {
            self.health = health
            target = health.clinicalTarget
        }

        var isCurrent: Bool { health?.clinicalTarget == target }
        var state: MedicationImport { isCurrent ? phase : .idle }

        func tap(in health: AppleHealthSync) -> AppleHealthSync.MedicationRun? {
            guard MedicationImport.transition(state, .tapped) != state else { return nil }
            return health.importMedicines()
        }

        fileprivate func send(_ event: Event) {
            phase = MedicationImport.transition(phase, event)
        }
    }
}

/// Phone-local HealthKit bookkeeping. Keep the rules and anchor together so a
/// relaunch cannot use an old cursor with a new parser.
struct MedicationMemory {
    private let defaults: UserDefaults
    private let key = "appleHealth.medicationRecords"

    init(defaults: UserDefaults = .app) { self.defaults = defaults }

    var asked: Date? {
        get { defaults.object(forKey: key + ".asked") as? Date }
        nonmutating set { defaults.set(newValue, forKey: key + ".asked") }
    }

    var anchor: Data? { defaults.dictionary(forKey: key)?["anchor"] as? Data }
    var rules: Int? { defaults.dictionary(forKey: key)?["rules"] as? Int }
    var incomplete: Bool {
        get { defaults.bool(forKey: key + ".incomplete") }
        nonmutating set { defaults.set(newValue, forKey: key + ".incomplete") }
    }

    func advance(_ anchor: Data, rules: Int) {
        defaults.set(["anchor": anchor, "rules": rules] as [String: Any], forKey: key)
    }

    func reset() {
        defaults.removeObject(forKey: key)
        incomplete = false
    }
}

enum MedicationFailure: LocalizedError {
    case unavailable, moved, unreadable, stale, save
    var errorDescription: String? { HealthRecordsText.failed }
}

extension AppleHealthSync {
    /// The erase alone cannot distinguish two cloud sessions at the same epoch.
    struct ClinicalTarget: Equatable {
        let identity: LabIdentity
        let mark: RecordStore.Mark
        let recordId: String
    }

    var clinicalTarget: ClinicalTarget {
        ClinicalTarget(identity: labIdentity, mark: store.mark, recordId: store.source.session.map { String($0) } ?? "phone")
    }

    typealias MedicationRun = (summary: MedicationImport.Summary, task: Task<MedicationImport, Never>)

    var medicineImportPage: MedicationImport.Summary {
        if let medicationImport, medicationImport.summary.isCurrent { return medicationImport.summary }
        return MedicationImport.Summary(self)
    }

    func importMedicines() -> MedicationRun {
        if let medicationImport, medicationImport.summary.isCurrent { return medicationImport }
        let summary = MedicationImport.Summary(self)
        summary.send(.tapped)
        let task = Task { @MainActor in
            let counts = try? await readMedicines(summary)
            summary.send(summary.isCurrent ? .ended(counts) : .erased)
            if medicationImport?.summary === summary { medicationImport = nil }
            return summary.state
        }
        medicationImport = (summary, task)
        return (summary, task)
    }

    private func readMedicines(_ summary: MedicationImport.Summary) async throws -> MedicationImportCounts {
        guard summary.isCurrent, offersHealthRecords else { throw MedicationFailure.unavailable }
        try await askForRecords(.medicines)
        guard summary.isCurrent else { throw MedicationFailure.moved }
        summary.send(.answered)
        return try await readMedicineBatch(on: summary.target, after: nil, mode: .manual)
    }

    /// A wake never asks or publishes a manual outcome. Missing optional doors leave
    /// both the cursor and its version alone and let the other Health kinds continue.
    func importNewMedicines(on target: ClinicalTarget) async throws {
        guard offersHealthRecords, everConnected, target == clinicalTarget,
              let rules = try? await store.engine.medicationRulesVersion() else { return }
        let anchor = medicationMemory.rules == rules && !medicationMemory.incomplete ? medicationMemory.anchor : nil
        do {
            _ = try await readMedicineBatch(on: target, after: anchor, mode: .automatic(rules: rules))
        } catch MedicationFailure.unavailable {
            return
        } catch MedicationFailure.moved {
            return
        } catch HealthStoreError.locked {
            throw HealthStoreError.locked
        } catch {
            throw MedicationFailure.save
        }
    }

    /// A manual read has no rules stamp and never changes the automatic cursor.
    private func readMedicineBatch(on target: ClinicalTarget, after anchor: Data?, mode: MedicationRead) async throws -> MedicationImportCounts {
        let batch: HealthRecordBatch
        do {
            batch = try await readRecords(.medicines, after: anchor) {
                guard target == self.clinicalTarget else { throw MedicationFailure.moved }
            }
        } catch MedicationFailure.unreadable {
            if target == clinicalTarget { medicationMemory.incomplete = true }
            throw MedicationFailure.unreadable
        }
        guard target == clinicalTarget else { throw MedicationFailure.moved }
        if batch.records.isEmpty {
            return MedicationImportCounts(added: 0, withdrawn: 0, alreadyInRecord: 0, notRead: 0)
        }
        let result = await saveMedicines(.batch(batch, mode), on: target)
        guard target == clinicalTarget else { throw MedicationFailure.moved }
        guard case .imported(let counts) = try result.get() else { throw MedicationFailure.save }
        return counts
    }

    /// The review must keep this target through Save. A missing optional door
    /// cannot be interpreted as an empty list or a review with no proposals.
    enum MedicationView { case list, review }

    func medicationView(_ view: MedicationView, on target: ClinicalTarget) async throws -> String {
        guard target == clinicalTarget, let record = store.readable else { throw MedicationFailure.moved }
        let now = Date.now.formatted(HealthEngine.iso)
        let json: String?
        switch view {
        case .review:
            json = try await store.engine.doorMedicationReviewJson(recordJson: record.json, recordId: target.recordId,
                incomplete: medicationMemory.incomplete, nowIso: now, deviceId: store.deviceId)
        case .list:
            json = try await store.engine.doorMedicationListJson(recordJson: record.json, nowIso: now, deviceId: store.deviceId)
        }
        guard target == clinicalTarget else { throw MedicationFailure.moved }
        guard let json else { throw MedicationFailure.unavailable }
        return json
    }

    /// A review keeps the target it opened on. Check completeness in the same
    /// ordered turn as the save so an intervening unread withdrawal blocks it.
    func saveMedicines(_ edit: MedicationEdit, on target: ClinicalTarget) async -> Result<MedicationOutcome, MedicationFailure> {
        await store.chain { () -> Result<MedicationOutcome, MedicationFailure> in
            guard self.clinicalTarget == target else { return .failure(.moved) }
            let revision = self.store.revision
            do {
                let saved = try await self.store.saveMedicationInTurn(edit, on: target, incomplete: self.medicationMemory.incomplete)
                guard self.clinicalTarget == target else { return .failure(.moved) }
                if case .batch(let batch, let mode) = edit, case .imported(let counts) = saved.outcome {
                    self.medicationMemory.incomplete = counts.notRead > 0
                    switch mode {
                    case .manual:
                        if self.store.revision == revision + 1 { self.manualClinicalRevision = self.store.revision }
                    case .automatic(let rules):
                        if counts.notRead == 0, let anchor = batch.anchor { self.medicationMemory.advance(anchor, rules: rules) }
                    }
                }
                return .success(saved.outcome)
            } catch let failure as MedicationFailure {
                return .failure(failure)
            } catch HealthEngine.EngineError.refused(_, .recordChanged?, _) {
                return .failure(.stale)
            } catch {
                return .failure(.save)
            }
        }.value
    }
}

enum MedicationRead: Sendable {
    case manual, automatic(rules: Int)
}

enum MedicationEdit: Sendable {
    case batch(HealthRecordBatch, MedicationRead)
    case review(String)
}

enum MedicationOutcome: Equatable, Sendable {
    case imported(MedicationImportCounts)
    case reviewed(MedicationReviewCounts)
}

extension HealthEngine {
    func medicationRulesVersion() throws -> Int? {
        struct Rules: Decodable { let version: Int }
        guard let json = try doorMedicationRecordsRulesJson() else { return nil }
        return try JSONDecoder().decode(Rules.self, from: Data(json.utf8)).version
    }

    struct MedicationSave: Sendable {
        let record: String
        let erase: String?
        let outcome: MedicationOutcome
        let order: Int
    }

    func medicationSave(_ edit: MedicationEdit, record: String, recordId: String, erase: String, deviceId: String, incomplete: Bool) async throws -> MedicationSave {
        let now = Date.now.formatted(Self.iso)
        switch edit {
        case .batch(let read, _):
            let batch = String(decoding: try JSONEncoder().encode(read.records), as: UTF8.self)
            guard let (json, order) = try await doorMedicationImportJson(recordsJson: batch, recordJson: record, recordId: recordId,
                erase: erase, nowIso: now, deviceId: deviceId, read: stamped) else { throw MedicationFailure.unavailable }
            let answer = try Self.readMedicationImportJson(json)
            guard answer.ok else { throw MedicationFailure.save }
            return MedicationSave(record: answer.record, erase: answer.erase, outcome: .imported(answer.outcome), order: order)
        case .review(let draft):
            guard let (json, order) = try await doorMedicationReviewSaveJson(draftJson: draft, incomplete: incomplete, recordJson: record,
                recordId: recordId, erase: erase, nowIso: now, deviceId: deviceId, read: stamped) else { throw MedicationFailure.unavailable }
            let answer = try Self.readMedicationReviewSaveJson(json)
            guard answer.ok else { throw MedicationFailure.save }
            return MedicationSave(record: answer.record, erase: answer.erase, outcome: .reviewed(answer.outcome), order: order)
        }
    }
}
