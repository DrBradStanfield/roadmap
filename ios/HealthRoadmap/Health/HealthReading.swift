import Foundation

/// Blood pressure is one reading in Health (a correlation) and two rows in the record.
enum HealthKind: String, CaseIterable, Sendable {
    case weight, height, waist, bloodPressure
}

/// Use the HealthKit sample UUID as externalId so a reading is taken once.
/// Values are in kg, cm or mmHg.
extension HealthSample {
    init(id: UUID, metric: String, value: Double, at date: Date, timeZone: TimeZone = .current, pairId: UUID? = nil) {
        externalId = id.uuidString
        // metricType must be weight, waist, systolic_bp, diastolic_bp or height.
        metricType = metric
        self.value = value
        // Both halves of a blood pressure reading share the correlation's UUID and land together.
        self.pairId = pairId?.uuidString
        // Use the zone where the reading was taken. Its Gregorian date sets the record's slot.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let p = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        let offset = timeZone.secondsFromGMT(for: date) / 60
        measuredAt = String(
            format: "%04d-%02d-%02dT%02d:%02d:%02d%@%02d:%02d",
            p.year ?? 0, p.month ?? 0, p.day ?? 0, p.hour ?? 0, p.minute ?? 0, p.second ?? 0,
            offset < 0 ? "-" : "+", abs(offset) / 60, abs(offset) % 60)
    }
}

/// Corrections share a syncId. The write time in milliseconds is the version.
extension HealthWrite {
    var kind: HealthKind? {
        if values["systolic_bp"] != nil, values["diastolic_bp"] != nil { return .bloodPressure }
        if values["weight"] != nil { return .weight }
        if values["waist"] != nil { return .waist }
        return nil
    }

    /// Local noon is least likely to fall on another day in Health's views.
    /// Health may refuse a sample in the future.
    func date(timeZone: TimeZone = .current, now: Date = .now) -> Date? {
        DayText.noon(day, timeZone: timeZone).map { min($0, now) }
    }
}

/// Keep the anchor only once the readings are saved.
struct HealthBatch: Sendable {
    let samples: [HealthSample]
    let anchor: Data?
}

// HealthRecord.sourceId identifies the FHIR endpoint within which the resource ID is unique.
// Lab results use Observation. FHIR versions are 1.0.2 (DSTU2) or 4.0.1 (R4).

/// Keep the anchor only once the clinical records are saved.
struct HealthRecordBatch: Sendable {
    let records: [HealthRecord]
    let anchor: Data?
    private(set) var missingResources = 0
}

extension HealthRecordBatch {
    init(medicineSamples: [HealthRecord?], anchor: Data?) {
        self.init(records: medicineSamples.compactMap { $0 }, anchor: anchor)
        missingResources = medicineSamples.count - records.count
    }
}

/// Counts never leave the phone, even for Clarity.
extension HealthRecordCounts {
    /// Counts import events even if a later version retires the row in this batch.
    var landed: Bool { added + corrected > 0 }
    /// At least one result was skipped for a bad date.
    var skippedUndated: Bool { (undated ?? 0) > 0 }
}
