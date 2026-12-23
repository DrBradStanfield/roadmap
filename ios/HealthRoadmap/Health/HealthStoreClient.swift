import Foundation

enum ClinicalKind: Hashable, Sendable { case labs, medicines }

@MainActor
protocol HealthStoreClient: AnyObject {
    var isAvailable: Bool { get }
    var supportsHealthRecords: Bool { get }
    /// Connect asks once for everything supported. Remember which sheets were due separately.
    func requestAuthorization() async throws -> Set<ClinicalKind>
    /// Return the types due before the single clinical sheet closed.
    func requestRecords(_ kinds: Set<ClinicalKind>) async throws -> Set<ClinicalKind>
    /// Readings added since `anchor` (nil: all of them), our own writes left out.
    /// Deletions are not returned. The record is append-only.
    func samples(of kind: HealthKind, after anchor: Data?) async throws -> HealthBatch
    /// Clinical records added since `anchor` (nil means all).
    /// Deletions are not returned. An amended or withdrawn result arrives as a new version.
    func records(_ kind: ClinicalKind, after anchor: Data?) async throws -> HealthRecordBatch
    /// iOS never reveals read permission.
    func canWrite(_ kind: HealthKind) -> Bool
    /// Saves one value, replacing our earlier sample with the same sync id and a lower version.
    func save(_ write: HealthWrite) async throws
    /// Include new clinical records where `supportsHealthRecords`, in the background too.
    func observe(_ kinds: [HealthKind], onChange: @escaping @MainActor () async -> Void)
    /// An erase must stop every observer query and background delivery.
    func stopObserving()
    /// Delete only samples this app wrote. Return the kinds asked.
    /// Skip kinds with write access off. They keep their samples.
    func deleteOwnSamples() async throws -> Set<HealthKind>
    /// Delete only this app's samples with these sync ids, never by source alone.
    /// Skip kinds with write access off.
    func deleteSamples(syncIds: [String]) async throws -> HealthDeletion
    /// Sex and birth month and year. Use `.none` when not allowed or not set.
    /// Read on demand, never stored by this call.
    func characteristics() -> HealthCharacteristics
}

/// `deleted` holds the ids whose samples went. `asked` holds the kinds Health was asked about.
/// An id absent from a kind asked about has no sample left of that kind.
struct HealthDeletion: Equatable {
    static let kinds: Set<HealthKind> = [.weight, .waist, .bloodPressure]
    let deleted: Set<String>
    let asked: Set<HealthKind>
}

enum HealthStoreError: LocalizedError {
    /// Health's database is encrypted until the phone is unlocked.
    case locked

    var errorDescription: String? { "Apple Health can be read once the iPhone is unlocked." }
}
