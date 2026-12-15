import Foundation

enum ClinicalKind: Hashable, Sendable { case labs, medicines }

/// What the app needs from HealthKit, behind a protocol so tests run on a fake
/// (AppleHealthSyncTests) and the sync logic never touches HealthKit types.
/// The real one is `HealthKitClient`.
@MainActor
protocol HealthStoreClient: AnyObject {
    /// False where the device has no Health database.
    var isAvailable: Bool { get }
    /// Where Health Records works (US-72 AC1): `HKHealthStore.supportsHealthRecords()`.
    var supportsHealthRecords: Bool { get }
    /// Connect asks once for everything supported. Remember which sheets were due separately.
    func requestAuthorization() async throws -> Set<ClinicalKind>
    /// Return the types due before the single clinical sheet closed.
    func requestRecords(_ kinds: Set<ClinicalKind>) async throws -> Set<ClinicalKind>
    /// Readings added since `anchor` (nil: all of them), our own writes left out.
    /// Deletions are not returned: the record is append-only (D6).
    func samples(of kind: HealthKind, after anchor: Data?) async throws -> HealthBatch
    /// Clinical records added since `anchor` (nil: all of them), US-72.
    /// Deletions are not returned: an amended or withdrawn result arrives as a new version.
    func records(_ kind: ClinicalKind, after anchor: Data?) async throws -> HealthRecordBatch
    /// Whether the person let the app write this kind. iOS never reveals read permission.
    func canWrite(_ kind: HealthKind) -> Bool
    /// Saves one value, replacing our earlier sample with the same sync id and a lower version.
    func save(_ write: HealthWrite) async throws
    /// Calls `onChange` whenever Health gets new data of these kinds, and new clinical records
    /// where `supportsHealthRecords`, in the background too.
    func observe(_ kinds: [HealthKind], onChange: @escaping @MainActor () async -> Void)
    /// An erase disconnected Apple Health (US-72 AC10): stops every observer query and background delivery.
    func stopObserving()
    /// "Delete all my data" (US-25 AC16): deletes every sample this app wrote to Health.
    /// Readings other apps and devices wrote stay: they are not ours to delete. Returns the kinds
    /// asked: a kind whose write access is off is skipped and keeps its samples (US-72 AC16).
    func deleteOwnSamples() async throws -> Set<HealthKind>
    /// An erase (US-72 AC10): deletes the samples with these sync ids, the delete this phone
    /// still owes (`HealthSyncMemory.owed`), and only where this app is their source: never a
    /// query by source alone. A kind whose write access is off is not asked (edge 2).
    func deleteSamples(syncIds: [String]) async throws -> HealthDeletion
    /// Sex and birth month and year for onboarding to preselect (US-54 AC3); `.none`
    /// when not allowed or not set. Read on demand, never stored by this call.
    func characteristics() -> HealthCharacteristics
}

/// What a delete by sync id did (lead H29): the ids whose samples went, and the kinds Health was
/// asked about. An id absent from a kind asked about has no sample left of that kind.
struct HealthDeletion: Equatable {
    /// The kinds the app writes, so the kinds a delete by sync id can ask about.
    static let kinds: Set<HealthKind> = [.weight, .waist, .bloodPressure]
    let deleted: Set<String>
    let asked: Set<HealthKind>
}

enum HealthStoreError: LocalizedError {
    /// The phone is locked: Health's database is encrypted until it is unlocked.
    case locked

    var errorDescription: String? { "Apple Health can be read once the iPhone is unlocked." }
}
