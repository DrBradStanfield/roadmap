import Foundation
import HealthKit

@MainActor
final class HealthKitClient: HealthStoreClient {
    /// Prefix on our writes' sync identifiers so they are never read back.
    nonisolated static let syncPrefix = "healthroadmap:"

    private let store = HKHealthStore.app
    private var observers: [HKObserverQuery] = []

    var isAvailable: Bool { HKHealthStore.isHealthDataAvailable() }

    /// HealthKit checks the phone’s region or records already downloaded.
    var supportsHealthRecords: Bool { store.supportsHealthRecords() }

    func requestAuthorization() async throws -> Set<ClinicalKind> {
        let (share, read) = Self.requested
        guard supportsHealthRecords else {
            try await store.requestAuthorization(toShare: share, read: read)
            return []
        }
        let due = try await dueRecords([.labs, .medicines])
        try await store.requestAuthorization(toShare: share, read: read.union([Self.labResults, Self.medicationRecords]))
        return due
    }

    // Once the sheet closes HealthKit no longer says which types were due.
    private func dueRecords(_ kinds: Set<ClinicalKind>) async throws -> Set<ClinicalKind> {
        var due = Set<ClinicalKind>()
        for kind in kinds {
            if try await store.statusForAuthorizationRequest(toShare: [], read: [Self.type(for: kind)]) == .shouldRequest {
                due.insert(kind)
            }
        }
        return due
    }

    func requestRecords(_ kinds: Set<ClinicalKind>) async throws -> Set<ClinicalKind> {
        guard supportsHealthRecords else { return [] }
        let due = try await dueRecords(kinds)
        guard !due.isEmpty else { return [] }
        let read: Set<HKObjectType> = Set(kinds.map { Self.type(for: $0) })
        try await store.requestAuthorization(toShare: [], read: read)
        return due
    }

    /// iOS shows only the types not yet asked.
    static let requested: (share: Set<HKSampleType>, read: Set<HKObjectType>) = {
        let characteristics: Set<HKObjectType> = [HKCharacteristicType(.biologicalSex), HKCharacteristicType(.dateOfBirth)]
        let read = Set<HKObjectType>(HealthKind.allCases.flatMap(quantityTypes)).union(characteristics).union(LiveHealthKitStore.readTypes)
        let share = Set<HKSampleType>(HealthKind.allCases.filter { $0 != .height }.flatMap(quantityTypes))
        return (share, read)
    }()

    func samples(of kind: HealthKind, after anchor: Data?) async throws -> HealthBatch {
        let (added, data) = try await addedSamples(Self.predicate(kind), after: anchor)
        // Deletions are ignored: a reading deleted in Health stays in the record.
        let ownBundle = Bundle.main.bundleIdentifier ?? ""
        let samples = added
            .filter { !Self.isOwn(bundleIdentifier: $0.sourceRevision.source.bundleIdentifier, syncIdentifier: $0.metadata?[HKMetadataKeySyncIdentifier] as? String, ownBundle: ownBundle) }
            .flatMap { Self.readings(from: $0, kind: kind) }
        return HealthBatch(samples: samples, anchor: data)
    }

    func records(_ kind: ClinicalKind, after anchor: Data?) async throws -> HealthRecordBatch {
        let (added, data) = try await addedSamples(.clinicalRecord(type: Self.type(for: kind)), after: anchor)
        // Deletions are ignored; the engine decides what an amendment does.
        let records = added.map { sample -> HealthRecord? in
            guard let resource = sample.fhirResource, let json = String(data: resource.data, encoding: .utf8) else { return nil }
            // A FHIR id is unique only within a resource type and source.
            // Use the account’s bundle id alone. Keep the institution name out of the source id.
            return HealthRecord(sourceId: sample.sourceRevision.source.bundleIdentifier,
                                resourceType: resource.resourceType.rawValue, fhirVersion: resource.fhirVersion.stringRepresentation, json: json)
        }
        if kind == .medicines { return HealthRecordBatch(medicineSamples: records, anchor: data) }
        return HealthRecordBatch(records: records.compactMap { $0 }, anchor: data)
    }

    private func addedSamples<Sample: HKSample>(_ predicate: HKSamplePredicate<Sample>, after anchor: Data?) async throws -> (added: [Sample], anchor: Data) {
        let previous = anchor.flatMap { try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: $0) }
        let descriptor = HKAnchoredObjectQueryDescriptor(predicates: [predicate], anchor: previous)
        let result: HKAnchoredObjectQueryDescriptor<Sample>.Result
        do {
            result = try await descriptor.result(for: store)
        } catch let error as HKError where error.code == .errorDatabaseInaccessible {
            throw HealthStoreError.locked
        }
        return (result.addedSamples, try NSKeyedArchiver.archivedData(withRootObject: result.newAnchor, requiringSecureCoding: true))
    }

    func deleteOwnSamples() async throws -> Set<HealthKind> {
        let mine = HKQuery.predicateForObjects(from: HKSource.default())
        var asked: Set<HealthKind> = []
        for kind in HealthKind.allCases where kind != .height && canWrite(kind) {
            // Deleting our systolic and diastolic halves by source also removes their HKCorrelation.
            for type in Self.quantityTypes(kind) {
                _ = try await store.deleteObjects(of: type, predicate: mine)
            }
            asked.insert(kind)
        }
        return asked
    }

    func deleteSamples(syncIds: [String]) async throws -> HealthDeletion {
        guard !syncIds.isEmpty else { return HealthDeletion(deleted: [], asked: []) }
        let ours = Self.deletePredicate(syncIds: syncIds)
        let types: [(HealthKind, HKSampleType)] = [(.weight, HKQuantityType(.bodyMass)), (.waist, HKQuantityType(.waistCircumference)),
                                                   (.bloodPressure, HKCorrelationType(.bloodPressure))]
        var deleted: Set<String> = []
        var asked: Set<HealthKind> = []
        do {
            for (kind, type) in types {
                guard canWrite(kind) else { continue }
                var found: [HKObject] = []
                for sample in try await HKSampleQueryDescriptor(predicates: [.sample(type: type, predicate: ours)], sortDescriptors: []).result(for: store) {
                    found.append(sample)
                    // Sync id matches the HKCorrelation, so add its halves to delete them too.
                    if let pair = sample as? HKCorrelation { found += pair.objects }
                }
                if !found.isEmpty { try await store.delete(found) }
                deleted.formUnion(found.compactMap { ($0.metadata?[HKMetadataKeySyncIdentifier] as? String)?.dropFirst(Self.syncPrefix.count) }.map(String.init))
                asked.insert(kind)
            }
        } catch let error as HKError where error.code == .errorDatabaseInaccessible {
            throw HealthStoreError.locked
        }
        // Count a kind only after its query and any required deletion succeed.
        // Treat a missing id as gone only for a queried kind. Keep ids when write access is off.
        return HealthDeletion(deleted: deleted, asked: asked)
    }

    /// Match both our sync ids and this app's source so another app's samples stay.
    static func deletePredicate(syncIds: [String]) -> NSPredicate {
        NSCompoundPredicate(andPredicateWithSubpredicates: [
            HKQuery.predicateForObjects(withMetadataKey: HKMetadataKeySyncIdentifier, allowedValues: syncIds.map { syncPrefix + $0 }),
            HKQuery.predicateForObjects(from: HKSource.default()),
        ])
    }

    func characteristics() -> HealthCharacteristics {
        // Each throws when not allowed; iOS never says which.
        let sex = (try? store.biologicalSex().biologicalSex).map { value -> String in
            switch value {
            case .female: "female"
            case .male: "male"
            case .other: "other"
            default: "notSet"
            }
        }
        return HealthCharacteristics(sex: sex, birth: try? store.dateOfBirthComponents())
    }

    func canWrite(_ kind: HealthKind) -> Bool {
        Self.quantityTypes(kind).allSatisfy { store.authorizationStatus(for: $0) == .sharingAuthorized }
    }

    func save(_ write: HealthWrite) async throws {
        guard let kind = write.kind, let date = write.date() else { return }
        let metadata: [String: Any] = [
            HKMetadataKeySyncIdentifier: Self.syncPrefix + write.syncId,
            HKMetadataKeySyncVersion: NSNumber(value: write.version),
        ]
        let object: HKObject
        switch kind {
        case .weight, .waist:
            let metric = kind == .weight ? "weight" : "waist"
            guard let value = write.values[metric] else { return }
            object = HKQuantitySample(type: HKQuantityType(Self.identifier(kind)), quantity: HKQuantity(unit: Self.unit(kind), doubleValue: value), start: date, end: date, metadata: metadata)
        case .bloodPressure:
            guard let systolic = write.values["systolic_bp"], let diastolic = write.values["diastolic_bp"] else { return }
            let mmHg = HKUnit.millimeterOfMercury()
            let halves: Set<HKSample> = [
                HKQuantitySample(type: HKQuantityType(.bloodPressureSystolic), quantity: HKQuantity(unit: mmHg, doubleValue: systolic), start: date, end: date),
                HKQuantitySample(type: HKQuantityType(.bloodPressureDiastolic), quantity: HKQuantity(unit: mmHg, doubleValue: diastolic), start: date, end: date),
            ]
            object = HKCorrelation(type: HKCorrelationType(.bloodPressure), start: date, end: date, objects: halves, metadata: metadata)
        case .height:
            return // Not written: the profile has no source, so an imported height would echo.
        }
        do {
            try await store.save(object)
        } catch let error as HKError where error.code == .errorDatabaseInaccessible {
            throw HealthStoreError.locked
        }
    }

    /// Launch and sync must share one set of observers.
    func observe(_ kinds: [HealthKind], onChange: @escaping @MainActor () async -> Void) {
        guard observers.isEmpty else { return }
        for type in Self.observedTypes(kinds, labResults: supportsHealthRecords) {
            // Needs the background-delivery entitlement; fails quietly without it.
            store.enableBackgroundDelivery(for: type, frequency: .immediate) { _, _ in }
            let query = HKObserverQuery(sampleType: type, predicate: nil) { _, completion, error in
                guard error == nil else { completion(); return }
                // HealthKit accepts completion on any thread. It tells iOS the work is done, so wait for the save.
                nonisolated(unsafe) let completion = completion
                Task { @MainActor in
                    await onChange()
                    completion()
                }
            }
            store.execute(query)
            observers.append(query)
        }
    }

    func stopObserving() {
        observers.forEach(store.stop)
        observers = []
        store.disableAllBackgroundDelivery { _, _ in }
    }

    /// Health syncs between devices. Exclude our writes from the person’s other phones too.
    nonisolated static func isOwn(bundleIdentifier: String?, syncIdentifier: String?, ownBundle: String) -> Bool {
        bundleIdentifier == ownBundle || syncIdentifier?.hasPrefix(syncPrefix) == true
    }

    /// Both clinical types are read-only.
    nonisolated static let labResults = HKClinicalType(.labResultRecord)

    nonisolated static let medicationRecords = HKClinicalType(.medicationRecord)

    private static func type(for kind: ClinicalKind) -> HKClinicalType {
        kind == .labs ? labResults : medicationRecords
    }

    private nonisolated static func identifier(_ kind: HealthKind) -> HKQuantityTypeIdentifier {
        switch kind {
        case .weight: .bodyMass
        case .height: .height
        case .waist: .waistCircumference
        case .bloodPressure: .bloodPressureSystolic
        }
    }

    private static func unit(_ kind: HealthKind) -> HKUnit {
        switch kind {
        case .weight: .gramUnit(with: .kilo)
        case .height, .waist: .meterUnit(with: .centi)
        case .bloodPressure: .millimeterOfMercury()
        }
    }

    /// Blood pressure is requested as its two halves because iOS does not authorise correlation types.
    nonisolated static func quantityTypes(_ kind: HealthKind) -> [HKQuantityType] {
        kind == .bloodPressure
            ? [HKQuantityType(.bloodPressureSystolic), HKQuantityType(.bloodPressureDiastolic)]
            : [HKQuantityType(identifier(kind))]
    }

    /// Apple refuses HKCorrelationType for background delivery. One reading fires both observers.
    nonisolated static func observedTypes(_ kinds: [HealthKind], labResults: Bool) -> [HKSampleType] {
        let vitals: [HKSampleType] = kinds.flatMap(quantityTypes)
        return labResults ? vitals + [Self.labResults, Self.medicationRecords] : vitals
    }

    private static func predicate(_ kind: HealthKind) -> HKSamplePredicate<HKSample> {
        kind == .bloodPressure
            ? .sample(type: HKCorrelationType(.bloodPressure))
            : .sample(type: HKQuantityType(identifier(kind)))
    }

    /// Keep each pressure half’s own UUID so each row has its own externalId.
    private static func readings(from sample: HKSample, kind: HealthKind) -> [HealthSample] {
        if let correlation = sample as? HKCorrelation {
            let mmHg = HKUnit.millimeterOfMercury()
            return correlation.objects.compactMap { $0 as? HKQuantitySample }.compactMap { half in
                let metric: String? = switch half.quantityType {
                case HKQuantityType(.bloodPressureSystolic): "systolic_bp"
                case HKQuantityType(.bloodPressureDiastolic): "diastolic_bp"
                default: nil
                }
                guard let metric else { return nil }
                return HealthSample(id: half.uuid, metric: metric, value: half.quantity.doubleValue(for: mmHg), at: correlation.startDate, timeZone: zone(of: correlation), pairId: correlation.uuid)
            }
        }
        guard let quantity = sample as? HKQuantitySample else { return [] }
        let metric = switch kind {
        case .weight: "weight"
        case .height: "height"
        case .waist: "waist"
        case .bloodPressure: ""
        }
        guard !metric.isEmpty else { return [] }
        return [HealthSample(id: quantity.uuid, metric: metric, value: quantity.quantity.doubleValue(for: unit(kind)), at: quantity.startDate, timeZone: zone(of: quantity))]
    }

    /// Use the recorded zone so importing while travelling does not shift historical days.
    private static func zone(of sample: HKSample) -> TimeZone {
        (sample.metadata?[HKMetadataKeyTimeZone] as? String).flatMap(TimeZone.init(identifier:)) ?? .current
    }
}

extension HKHealthStore {
    /// Apple recommends one shared HKHealthStore per app.
    static let app = HKHealthStore()
}
