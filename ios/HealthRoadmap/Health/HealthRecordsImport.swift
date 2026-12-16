import Accessibility
import SwiftUI

/// The Apple Health page's import (US-72 AC20) as one named state, changed only by `transition`:
/// Health's lab results sheet asked when needed, then the import, then what it brought.
/// Apple never tells an app that reading was refused, so none found covers that too.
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
        /// Health's sheet was answered, or none was needed: the import runs.
        case answered
        case ended(Ended)
        case erased
    }

    struct Ended: Equatable, Sendable {
        var found = false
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

    /// Only a finished run has a sentence for VoiceOver to announce.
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

    /// A page keeps the same observable summary through completion, even if it joined mid-read.
    @MainActor @Observable final class Summary {
        @ObservationIgnored private weak var health: AppleHealthSync?
        fileprivate var target: AppleHealthSync.ClinicalTarget
        private(set) var phase = HealthRecordsImport.idle
        @ObservationIgnored private var ids = Set<String>()

        init(_ health: AppleHealthSync) {
            self.health = health
            target = health.clinicalTarget
        }

        var isCurrent: Bool {
            // A cloud opened during permission becomes the destination. Once reading, even a queued save must still belong to it.
            phase == .asking ? health?.labIdentity == target.identity : health?.clinicalTarget == target
        }
        // Hide the old result even during the frame before onChange delivers the erase.
        var state: HealthRecordsImport { isCurrent ? phase : .idle }

        fileprivate func send(_ event: Event) {
            phase = HealthRecordsImport.transition(phase, event).state
            if event == .erased { ids.removeAll() }
        }

        /// MyData gives each test one label but only its latest date. The saved rows give every
        /// draw, including older results and corrections. Read no values or provider payloads.
        private struct Record: Decodable {
            struct Lab: Decodable, Sendable {
                let id, metricName, recordedAt, source: String
                let core: Bool?
                let status: String?
            }
            let labValues: [Lenient<Lab>]

            static func labs(_ json: String) -> [Lab] {
                let record = try? JSONDecoder().decode(Self.self, from: Data(json.utf8))
                return record?.labValues.compactMap(\.value).filter { $0.source == "health_records" && ($0.status ?? "active") == "active" } ?? []
            }
        }

        /// Both snapshots belong to the same ordered save. A later edit cannot add to this set.
        func saved(before: String?, revision: Int) {
            guard let health else { return }
            let store = health.store
            if store.revision == revision + 1 { health.manualClinicalRevision = store.revision }
            guard let before, let after = store.readable, before != after.json else { return }
            ids = Set(Record.labs(after.json).map(\.id)).subtracting(Record.labs(before).map(\.id))
        }

        func finish(failure: String? = nil) -> Ended {
            guard let after = health?.store.readable else { return Ended(found: true, failure: failure) }
            let active = Record.labs(after.json)
            var remaining = ids.intersection(active.map(\.id))
            var end = Ended(found: true, active: !active.isEmpty, rows: remaining.count, failure: failure)
            guard let data = after.drawn?.myData else { return end }
            let core = data.bloodTests + [data.psa]
            for lab in active where remaining.remove(lab.id) != nil {
                let tests = lab.core == true ? core : (data.labTests ?? [])
                guard let test = tests.first(where: { $0.metric == lab.metricName }) else { continue }
                end.names.append("\(test.label) · \(DayText.short(String(lab.recordedAt.prefix(10))))")
                if end.names.count == HealthRecordsImport.limit { break }
            }
            return end
        }
    }
}

/// The words Health Records is named with (US-72 AC20, the owner's).
enum HealthRecordsText {
    /// The source row in Add medical records, and the page it opens.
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
    /// The app's name as the Health app lists it, the one the Settings path in LiveFooter names.
    static let appName = "Dr Brad"
    static let howToAdd = "To add your provider: open the Health app, tap Browse, then Health Records, then Add Account. To let this app read them: Health app › Sharing › Apps › \(appName)."
    /// The engine's generic failure words (HealthEngine.Failure), for a HealthKit error.
    static let failed = "Something went wrong inside the app."
    /// "In your own cloud": onboarding's words for where the record lives.
    static let footnote = "Health Records is offered by Apple in the US, Canada and the UK. Results stay in your record, on this iPhone or in your own cloud."
    /// Settings' row.
    static let settingsRow = "Health Records"
    static let settingsStatus = "Lab results and medicines"
    /// Onboarding's Apple Health page, where Health Records works.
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

    /// Connect covers every kind. Foreground can also join a combined clinical sheet.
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
            let due: Set<ClinicalKind>
            if let kinds { due = try await client.requestRecords(kinds) }
            else { due = try await client.requestAuthorization() }
            if due.contains(.medicines) { medicationMemory.asked = .now }
            if due.contains(.labs) {
                memory.labResultsAsked = .now
                analytics?.event(.healthRecordsAsked)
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

    var importPage: HealthRecordsImport.Summary {
        if let labImport, labImport.summary.isCurrent { return labImport.summary }
        return HealthRecordsImport.Summary(self)
    }

    typealias RecordsPermission = Task<ClinicalTarget, Error>

    // Capture the destination once after Apple's sheet, even if one reader resumes later.
    func permission(for kinds: Set<ClinicalKind>) -> RecordsPermission {
        let identity = labIdentity
        return Task { @MainActor in
            guard identity == labIdentity else { throw CancellationError() }
            try await askForRecords(kinds)
            return clinicalTarget
        }
    }

    func recordsDisplay(labs: HealthRecordsImport, medicine: MedicationImport?) -> HealthRecordsDisplay {
        offersHealthRecords ? .available(labs, medicine) : .unavailable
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
        let task = Task { @MainActor in
            let end = await readHealthRecords(summary, request: request)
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
                return summary.finish(failure: HealthRecordsText.failed)
            }
            if counts?.landed == true { analytics?.event(.healthRecordsImported) }
            return summary.finish()
        } catch HealthStoreError.locked {
            return HealthRecordsImport.Ended(failure: HealthStoreError.locked.localizedDescription)
        } catch {
            return failed
        }
    }
}

struct HealthRecordsPage: View {
    let health: AppleHealthSync
    /// Add medical records closes its sheet. Settings pops just this page.
    let done: (() -> Void)?
    @Environment(\.dismiss) private var dismiss
    @State private var summary: HealthRecordsImport.Summary
    @State private var medicines: MedicationImport.Summary?

    init(health: AppleHealthSync, done: (() -> Void)?) {
        self.health = health
        self.done = done
        _summary = State(initialValue: health.importPage)
        _medicines = State(initialValue: health.availableMedicinePage)
    }

    static func identityChanged(_ labs: HealthRecordsImport.Summary, _ medicines: MedicationImport.Summary?) {
        if !labs.isCurrent { labs.send(.erased) }
        if let medicines, !medicines.isCurrent { medicines.send(.erased) }
    }

    private func finish() {
        if let done { done() } else { dismiss() }
    }

    var body: some View {
        let page = health.recordsDisplay(labs: summary.state, medicine: medicines?.state)
        HealthRecordsList(page: page, finish: finish) {
            guard let runs = health.tapRecords(labs: summary.state, medicine: medicines?.state) else { return }
            if let labs = runs.labs { summary = labs.summary }
            if let run = runs.medicines { medicines = run.summary }
        }
        .onChange(of: page.medicine) {
            if let outcome = page.medicine?.outcome { AccessibilityNotification.Announcement(outcome).post() }
        }
        .onChange(of: health.labIdentity) {
            Self.identityChanged(summary, medicines)
        }
        .onChange(of: page.labs) {
            if let outcome = page.labs.outcome { AccessibilityNotification.Announcement(outcome.headline).post() }
        }
    }
}

/// The accent button's shape without its fill: an import still to do, beside the page's one filled Done.
private struct QuietWideButtonStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button(role: configuration.role, action: configuration.trigger) {
            configuration.label.font(.headline).frame(maxWidth: .infinity).padding(.vertical, 6)
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
    }
}

/// The page as drawn for one state, apart so TextSizeLayoutTests lays out every state.
struct HealthRecordsList: View {
    let page: HealthRecordsDisplay
    private var state: HealthRecordsImport { page.labs }
    private var medicine: MedicationImport? { page.medicine }
    let finish: () -> Void
    let tapped: () -> Void

    private func headline(_ text: String, complete: Bool, id: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            if complete {
                Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.accentColor).accessibilityHidden(true)
            }
            Text(text).font(.headline).accessibilityIdentifier(id)
        }
    }

    @ViewBuilder private func importButton(_ buttons: HealthRecordsButtons) -> some View {
        if buttons.start != .hidden {
            Button(medicine == nil ? HealthRecordsText.importButton : HealthRecordsText.importRecords, action: tapped)
                .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                .disabled(buttons.start == .disabled)
                .accessibilityIdentifier("healthRecords.button")
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                LabUploadExplainer(healthRecords: state, medicines: medicine)
                    .padding()
                    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 14))
                    .accessibilityIdentifier("healthRecords.picture")
                if let message = page.message {
                    Text(message).accessibilityIdentifier("healthRecords.unavailable")
                }
                if let outcome = state.outcome {
                    VStack(alignment: .leading, spacing: 8) {
                        headline(outcome.headline, complete: state.complete, id: "healthRecords.outcome")
                        if let detail = outcome.detail { Text(detail).foregroundStyle(.secondary) }
                        let lines = state.lines
                        if !lines.isEmpty {
                            VStack(alignment: .leading, spacing: 6) {
                                ForEach(lines.indices, id: \.self) { index in Text(lines[index]) }
                            }
                            .font(.subheadline)
                            .accessibilityElement(children: .contain)
                            .accessibilityIdentifier("healthRecords.list")
                        }
                    }
                }
                if let medicine, let outcome = medicine.outcome {
                    headline(outcome, complete: medicine.complete, id: "healthRecords.medicineOutcome")
                }
                let buttons = page.buttons
                if buttons.done == .hidden {
                    importButton(buttons).buttonStyle(.accent)
                } else {
                    importButton(buttons).buttonStyle(QuietWideButtonStyle())
                    Button(HealthRecordsText.done, action: finish)
                        .buttonStyle(.accent)
                        .disabled(buttons.done == .disabled)
                        .accessibilityIdentifier("healthRecords.done")
                }
                if case .available = page {
                    Text(HealthRecordsText.footnote).font(.footnote).foregroundStyle(.secondary)
                }
            }
            .padding()
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(HealthRecordsText.source)
        .navigationBarTitleDisplayMode(.inline)
    }
}

#Preview {
    NavigationStack { HealthRecordsList(page: .available(.nothingFound, nil), finish: {}) {} }
}
