import Foundation
import Observation

/// Apple hides read refusal. An empty answer cannot say why nothing came back.
enum MedicationImport: Equatable, Sendable {
    case idle, asking, importing, imported(Int), updated, upToDate, nothingFound, failed

    typealias Target = AppleHealthSync.ClinicalTarget

    enum Phase: Equatable {
        case idle, asking, refused
        case importing(Target), finished(Target, MedicationImportCounts?)

        var state: MedicationImport {
            switch self {
            case .idle: return .idle
            case .asking: return .asking
            case .refused: return .failed
            case .importing: return .importing
            case .finished(_, let counts):
                guard let counts else { return .failed }
                if counts.medicines > 0 { return .imported(counts.medicines) }
                if counts.withdrawn > 0 { return .updated }
                if counts.notRead > 0 { return .failed }
                return counts.alreadyInRecord > 0 ? .upToDate : .nothingFound
            }
        }
    }

    enum Event: Equatable {
        case tapped, answered(Target), ended(Target, MedicationImportCounts), failed, erased
    }

    static func transition(_ phase: Phase, _ event: Event) -> Phase {
        switch (phase, event) {
        case (_, .erased): return .idle
        case (_, .tapped): return phase.state.complete || phase.state == .importing ? phase : .asking
        case (.asking, .answered(let target)): return .importing(target)
        case (.asking, .failed): return .refused
        case (.importing(let target), .failed): return .finished(target, nil)
        case (.asking, .ended(let target, let counts)): return .finished(target, counts)
        case (.importing(let target), .ended(let reply, let counts)) where target == reply: return .finished(target, counts)
        default: return phase
        }
    }

    @MainActor @Observable final class Summary {
        @ObservationIgnored private weak var health: AppleHealthSync?
        private let identity: AppleHealthSync.LabIdentity
        private(set) var phase = Phase.idle

        init(_ health: AppleHealthSync) {
            self.health = health
            identity = health.labIdentity
        }

        var isCurrent: Bool {
            guard let health, health.labIdentity == identity else { return false }
            switch phase {
            case .importing(let target), .finished(let target, _): return target == health.clinicalTarget
            case .idle, .asking, .refused: return true
            }
        }
        var state: MedicationImport { isCurrent ? phase.state : .idle }

        func send(_ event: Event) {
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
    // Manual reads can change completeness without advancing the automatic cursor.
    var incomplete: Bool {
        get { defaults.bool(forKey: key + ".incomplete") }
        nonmutating set { defaults.set(newValue, forKey: key + ".incomplete") }
    }

    func advance(_ anchor: Data, rules: Int) {
        defaults.set(["anchor": anchor, "rules": rules] as [String: Any], forKey: key)
    }

    /// Only a full read can clear a gap. An empty first query may hide read refusal.
    func finish(_ mode: MedicationRead, batch: HealthRecordBatch, notRead: Int) {
        if mode.anchor == nil || notRead > 0 { incomplete = notRead > 0 }
        guard case .automatic(let rules, _) = mode, let next = batch.anchor,
              mode.anchor != nil || !batch.records.isEmpty || notRead > 0 else { return }
        advance(next, rules: rules)
    }

    func reset() {
        defaults.removeObject(forKey: key)
        incomplete = false
    }
}

enum MedicationFailure: LocalizedError {
    case unavailable, moved, stale, invalid(MedicationProblem), save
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

    func importMedicines(_ request: RecordsPermission? = nil) -> MedicationRun {
        if let medicationImport, medicationImport.summary.isCurrent { return medicationImport }
        let summary = MedicationImport.Summary(self)
        summary.send(.tapped)
        let task = Task { @MainActor in
            do {
                try await readMedicines(summary, request: request)
            } catch MedicationFailure.moved {
                summary.send(.erased)
            } catch {
                summary.send(summary.isCurrent ? .failed : .erased)
            }
            if medicationImport?.summary === summary { medicationImport = nil }
            return summary.state
        }
        medicationImport = (summary, task)
        return (summary, task)
    }

    private func readMedicines(_ summary: MedicationImport.Summary, request: RecordsPermission?) async throws {
        guard summary.isCurrent, offersHealthRecords else { throw MedicationFailure.unavailable }
        let target = try await (request ?? permission(for: [.medicines])).value
        guard summary.isCurrent, target == clinicalTarget else { throw MedicationFailure.moved }
        summary.send(.answered(target))
        let counts = try await readMedicineBatch(on: target, mode: .manual)
        summary.send(summary.isCurrent ? .ended(target, counts) : .erased)
    }

    /// A wake never asks or publishes a manual outcome. Missing optional doors leave
    /// both the cursor and its version alone and let the other Health kinds continue.
    func importNewMedicines(on target: ClinicalTarget) async throws {
        guard offersHealthRecords, everConnected else { return }
        let rules = try? await store.engine.medicationRulesVersion()
        guard target == clinicalTarget else { throw MedicationFailure.moved }
        guard let rules else { return }
        let anchor = medicationMemory.rules == rules ? medicationMemory.anchor : nil
        do {
            _ = try await readMedicineBatch(on: target, mode: .automatic(rules: rules, after: anchor))
        } catch MedicationFailure.moved {
            throw MedicationFailure.moved
        } catch HealthStoreError.locked {
            throw HealthStoreError.locked
        } catch MedicationFailure.save {
            throw MedicationFailure.save
        } catch {
            // A refused batch can recur at the same cursor. Never starve typed writes behind it.
            return
        }
    }

    /// A manual read has no rules stamp and never changes the automatic cursor.
    private func readMedicineBatch(on target: ClinicalTarget, mode: MedicationRead) async throws -> MedicationImportCounts {
        let batch = try await readRecords(.medicines, after: mode.anchor) {
            guard target == self.clinicalTarget else { throw MedicationFailure.moved }
        }
        guard target == clinicalTarget else { throw MedicationFailure.moved }
        if batch.records.isEmpty && batch.missingResources == 0 {
            medicationMemory.finish(mode, batch: batch, notRead: 0)
            return MedicationImportCounts(medicines: 0, added: 0, withdrawn: 0, alreadyInRecord: 0, notRead: 0)
        }
        let result = await saveMedicines(.batch(batch, mode), on: target)
        guard target == clinicalTarget else { throw MedicationFailure.moved }
        guard case .imported(let counts) = try result.get() else { throw MedicationFailure.unavailable }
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
    /// ordered turn as the save so an unread order holds back stop questions.
    func saveMedicines(_ edit: MedicationEdit, on target: ClinicalTarget) async -> Result<MedicationOutcome, MedicationFailure> {
        await store.chain { () -> Result<MedicationOutcome, MedicationFailure> in
            guard self.clinicalTarget == target else { return .failure(.moved) }
            let revision = self.store.revision
            do {
                let saved = try await self.store.saveMedicationInTurn(edit, on: target, incomplete: self.medicationMemory.incomplete)
                guard self.clinicalTarget == target else { return .failure(.moved) }
                if case .batch(let batch, let mode) = edit, case .imported(let counts) = saved.outcome {
                    self.medicationMemory.finish(mode, batch: batch, notRead: counts.notRead)
                    if case .manual = mode, self.store.revision == revision + 1 {
                        self.manualClinicalRevision = self.store.revision
                    }
                }
                if let event = saved.outcome.event { self.analytics?.event(event) }
                return .success(saved.outcome)
            } catch let failure as MedicationFailure {
                return .failure(failure)
            } catch HealthEngine.EngineError.refused(_, .erased?, _), HealthEngine.EngineError.refused(_, .notOpen?, _) {
                return .failure(.moved)
            } catch HealthEngine.EngineError.refused(_, .phoneWrite?, _) {
                return .failure(.save)
            } catch HealthEngine.EngineError.refused(_, .recordChanged?, _) {
                return .failure(.stale)
            } catch is CocoaError {
                // The phone-only path writes the file with Foundation, outside the engine door.
                return .failure(.save)
            } catch {
                return .failure(.unavailable)
            }
        }.value
    }
}

enum MedicationRead: Sendable {
    case manual, automatic(rules: Int, after: Data?)

    var anchor: Data? {
        switch self {
        case .manual: nil
        case .automatic(_, let anchor): anchor
        }
    }
}

enum MedicationEdit: Sendable {
    case batch(HealthRecordBatch, MedicationRead)
    case review(String)
}

enum MedicationOutcome: Equatable, Sendable {
    case imported(MedicationImportCounts)
    case reviewed(MedicationReviewCounts)

    var event: Analytics.Event? {
        switch self {
        case .imported(let counts) where counts.medicines > 0 || counts.withdrawn > 0: .medicineListImported
        case .reviewed(let counts) where counts.confirmed > 0: .medicinesReviewed
        default: nil
        }
    }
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
            guard answer.ok else { throw MedicationFailure.unavailable }
            let counts = answer.outcome
            let total = MedicationImportCounts(medicines: counts.medicines, added: counts.added, withdrawn: counts.withdrawn,
                alreadyInRecord: counts.alreadyInRecord, notRead: counts.notRead + read.missingResources)
            return MedicationSave(record: answer.record, erase: answer.erase, outcome: .imported(total), order: order)
        case .review(let draft):
            guard let (json, order) = try await doorMedicationReviewSaveJson(draftJson: draft, incomplete: incomplete, recordJson: record,
                recordId: recordId, erase: erase, nowIso: now, deviceId: deviceId, read: stamped) else { throw MedicationFailure.unavailable }
            let answer = try Self.readMedicationReviewSaveJson(json)
            guard answer.ok else {
                if let problem = answer.problem { throw MedicationFailure.invalid(problem) }
                throw MedicationFailure.save
            }
            return MedicationSave(record: answer.record, erase: answer.erase, outcome: .reviewed(answer.outcome), order: order)
        }
    }
}
