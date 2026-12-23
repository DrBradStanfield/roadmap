import XCTest
@testable import HealthRoadmap

@MainActor
final class FakeHealthStore: HealthStoreClient {
    var pending: [HealthKind: [HealthSample]] = [:]
    var locked = false
    var authorized = false
    var writable: Set<HealthKind> = Set(HealthKind.allCases)
    /// Saves of these sync ids fail, as HealthKit can refuse one sample.
    var refusing: Set<String> = []
    var saved: [HealthWrite] = []
    private var served: [HealthKind: Int] = [:]

    var isAvailable = true
    /// Runs before an import's read returns.
    var hold: (@MainActor () async -> Void)?

    var supportsHealthRecords = false
    var medicationDue = true
    var medicationRequestError: Error?
    var medicationRequestHold: (@MainActor () async -> Void)?
    var medicationLocked = false
    var medicationHold: (@MainActor () async -> Void)?
    var pendingMedicines: [HealthRecord?] = []
    private(set) var medicationAnchors: [Data?] = []
    private(set) var medicationRequests = 0
    var recordsNotYetAsked = true
    /// HealthKit can still require a request after the sheet closes
    /// without a choice or with no Health Records account.
    var recordsStayDue = false
    /// The lab results request fails before any sheet shows.
    var labRequestError: Error?
    var authorizationHold: (@MainActor () async -> Void)?
    var requestHold: (@MainActor () async -> Void)?
    var labHold: (@MainActor () async -> Void)?
    private(set) var requestCalls = 0
    private var inFlight = 0
    private(set) var peakLabReads = 0
    var onLabRead: (@MainActor () -> Void)?
    var pendingRecords: [HealthRecord] = []
    private(set) var recordReads = 0
    /// The anchor each lab results read started from.
    private(set) var recordAnchors: [Data?] = []
    private(set) var requests = 0
    /// Lab requests that were due outside the general permission request.
    private(set) var labRequests = 0

    /// The permission request fails before any sheet shows.
    var authorizationError: Error?

    func requestAuthorization() async throws -> Set<ClinicalKind> {
        await authorizationHold?()
        if let authorizationError { throw authorizationError }
        authorized = true
        requests += 1
        let asked = supportsHealthRecords && recordsNotYetAsked
        if supportsHealthRecords { recordsNotYetAsked = recordsStayDue }
        var due: Set<ClinicalKind> = asked ? [.labs] : []
        if supportsHealthRecords && medicationDue {
            due.insert(.medicines)
            medicationDue = recordsStayDue
        }
        return due
    }

    private(set) var clinicalRequests: [Set<ClinicalKind>] = []

    func requestRecords(_ kinds: Set<ClinicalKind>) async throws -> Set<ClinicalKind> {
        clinicalRequests.append(kinds)
        var due = Set<ClinicalKind>()
        for kind in kinds {
            if try await requestDue(kind) { due.insert(kind) }
        }
        return due
    }

    private func requestDue(_ kind: ClinicalKind) async throws -> Bool {
        if kind == .medicines {
            medicationRequests += 1
            await medicationRequestHold?()
            if let medicationRequestError { throw medicationRequestError }
            guard medicationDue else { return false }
            medicationDue = recordsStayDue
            return true
        }
        requestCalls += 1
        await requestHold?()
        if let labRequestError { throw labRequestError }
        guard recordsNotYetAsked else { return false }
        labRequests += 1
        recordsNotYetAsked = recordsStayDue
        return true
    }

    func recordsAnchorData() -> Data { Data("labResults-\(recordReads)".utf8) }

    func records(_ kind: ClinicalKind, after anchor: Data?) async throws -> HealthRecordBatch {
        if locked { throw HealthStoreError.locked }
        inFlight += 1
        peakLabReads = max(peakLabReads, inFlight)
        defer { inFlight -= 1 }
        if kind == .medicines {
            medicationAnchors.append(anchor)
            if medicationLocked { throw HealthStoreError.locked }
            await medicationHold?()
            return HealthRecordBatch(medicineSamples: pendingMedicines, anchor: Data("medicines-\(medicationAnchors.count)".utf8))
        }
        await labHold?()
        await Task.yield()
        onLabRead?()
        recordReads += 1
        recordAnchors.append(anchor)
        defer { pendingRecords = [] }
        return HealthRecordBatch(records: pendingRecords, anchor: recordsAnchorData())
    }

    func anchorData(_ kind: HealthKind) -> Data { Data("\(kind.rawValue)-\(served[kind] ?? 0)".utf8) }

    /// The anchor each read started from. A Connect after an erase reads from nil.
    private(set) var sampleAnchors: [HealthKind: [Data?]] = [:]
    var reads: Int { sampleAnchors.values.reduce(0) { $0 + $1.count } + recordReads + medicationAnchors.count }

    func samples(of kind: HealthKind, after anchor: Data?) async throws -> HealthBatch {
        if locked { throw HealthStoreError.locked }
        // HealthKit answers later. Another refresh can be asked for meanwhile.
        await Task.yield()
        if let hold { await hold() }
        let batch = pending[kind] ?? []
        pending[kind] = nil
        served[kind, default: 0] += 1
        sampleAnchors[kind, default: []].append(anchor)
        return HealthBatch(samples: batch, anchor: anchorData(kind))
    }

    func canWrite(_ kind: HealthKind) -> Bool { writable.contains(kind) }

    var characteristicsGiven = HealthCharacteristics.none
    func characteristics() -> HealthCharacteristics { characteristicsGiven }

    /// Runs before a save lands.
    var saveHold: (@MainActor () async throws -> Void)?

    func save(_ write: HealthWrite) async throws {
        if locked { throw HealthStoreError.locked }
        if let saveHold { try await saveHold() }
        if refusing.contains(write.syncId) { throw CocoaError(.validationNumberTooLarge) }
        saved.append(write)
    }

    private(set) var observed: [HealthKind] = []
    private(set) var onChange: (@MainActor () async -> Void)?
    private(set) var observeCalls = 0
    func observe(_ kinds: [HealthKind], onChange: @escaping @MainActor () async -> Void) {
        observeCalls += 1
        observed = kinds
        self.onChange = onChange
    }

    /// The erase stops every observer query and background delivery.
    private(set) var stops = 0
    func stopObserving() {
        stops += 1
        observed = []
        onChange = nil
    }

    /// Counts deletes by source that passed the lock check.
    private(set) var ownDeletes = 0
    var deleteFails = false
    /// Runs before the erase's delete by source.
    var ownDeleteBegin: (@MainActor () async -> Void)?

    func deleteOwnSamples() async throws -> Set<HealthKind> {
        if let ownDeleteBegin { await ownDeleteBegin() }
        if deleteFails { throw HealthStoreError.locked }
        ownDeletes += 1
        saved.removeAll { $0.kind.map(writable.contains) ?? true }
        return HealthDeletion.kinds.intersection(writable)
    }

    /// A remote erase takes sync ids from written versions, never a query by source.
    /// Each list records ids requested, even if some samples stay.
    private(set) var deletedSyncIds: [[String]] = []
    /// Counts nonempty requests, refused or not. Never retry a refused delete in a loop.
    private(set) var deleteAttempts = 0
    /// HealthKit can refuse a delete once write access is off.
    var deleteRefusal: Error?
    /// Runs after the samples went, before the delete returns.
    var deleteHold: (@MainActor () async -> Void)?
    /// Runs before the samples go.
    var deleteBegin: (@MainActor () async -> Void)?
    /// Read write access after `deleteBegin`. A kind whose write access is off
    /// when its turn comes keeps its samples.
    func deleteSamples(syncIds: [String]) async throws -> HealthDeletion {
        guard !syncIds.isEmpty else { return HealthDeletion(deleted: [], asked: []) }
        deleteAttempts += 1
        if deleteFails { throw HealthStoreError.locked }
        if let deleteRefusal { throw deleteRefusal }
        if let deleteBegin { await deleteBegin() }
        deletedSyncIds.append(syncIds.sorted())
        let asked = HealthDeletion.kinds.intersection(writable)
        let gone = Set(saved.filter { syncIds.contains($0.syncId) && $0.kind.map(asked.contains) == true }.map(\.syncId))
        saved.removeAll { gone.contains($0.syncId) && $0.kind.map(asked.contains) == true }
        if let deleteHold { await deleteHold() }
        return HealthDeletion(deleted: gone, asked: asked)
    }
}

@MainActor final class ClinicalHold {
    private var resume: CheckedContinuation<Void, Never>?

    func pause() async {
        await withCheckedContinuation { resume = $0 }
    }

    func waitForPause() async {
        let deadline = ContinuousClock.now + .seconds(5)
        while resume == nil, ContinuousClock.now < deadline { await Task.yield() }
        XCTAssertNotNil(resume, "The clinical operation never reached its hold")
    }

    func release() {
        resume?.resume()
        resume = nil
    }
}
