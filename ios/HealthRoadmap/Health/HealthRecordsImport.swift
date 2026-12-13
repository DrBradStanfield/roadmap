import Accessibility
import SwiftUI

/// The Apple Health page's import (US-72 AC20) as one named state, changed only by `transition`:
/// Health's lab results sheet asked when needed, then the import, then what it brought.
/// Apple never tells an app that reading was refused, so none found covers that too.
enum HealthRecordsImport: Equatable {
    case idle
    /// Health's own lab results sheet may be up.
    case asking
    case importing
    case imported(Int, names: [String])
    case upToDate
    case nothingFound
    case failed(String)

    enum Event: Equatable {
        /// "Import lab results" tapped.
        case tapped
        /// Health's sheet was answered, or none was needed: the import runs.
        case answered
        case ended(Ended)
    }

    enum Ended: Equatable, Sendable {
        case read(rows: Int, already: Int, names: [String])
        case failed(String)
    }

    static func transition(_ state: Self, _ event: Event) -> (state: Self, started: Bool) {
        switch (state, event) {
        case (.idle, .tapped), (.nothingFound, .tapped), (.failed, .tapped), (.upToDate, .tapped):
            return (.asking, true)
        case (.asking, .answered): return (.importing, false)
        case (.asking, .ended(let end)), (.importing, .ended(let end)):
            switch end {
            case .failed(let words): return (.failed(words), false)
            case .read(let rows, let already, let names):
                if rows > 0 { return (.imported(rows, names: names), false) }
                return (already > 0 ? .upToDate : .nothingFound, false)
            }
        default: return (state, false)
        }
    }

    var complete: Bool {
        switch self {
        case .imported, .upToDate: true
        default: false
        }
    }

    var button: (title: String, enabled: Bool) {
        switch self {
        case .idle, .nothingFound, .failed: (HealthRecordsText.importButton, true)
        case .asking, .importing: (HealthRecordsText.importButton, false)
        case .imported, .upToDate: (HealthRecordsText.done, true)
        }
    }

    /// Only a finished run has a sentence for VoiceOver to announce.
    var outcome: (headline: String, detail: String?)? {
        switch self {
        case .idle, .asking, .importing: nil
        case .imported(let rows, _): (HealthRecordsText.imported(rows), nil)
        case .upToDate: (HealthRecordsText.upToDate, nil)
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
        private(set) var state = HealthRecordsImport.idle
        var savedRevision: Int?
        private var ids = Set<String>()
        private var already = 0
        private var names: [String] = []
        var end: Ended { .read(rows: ids.count, already: already, names: names) }
        var landed: Bool { !ids.isEmpty }

        func tap(in health: AppleHealthSync) -> AppleHealthSync.LabImport? {
            guard HealthRecordsImport.transition(state, .tapped).started else { return nil }
            return health.importHealthRecords()
        }

        fileprivate func send(_ event: Event) {
            state = HealthRecordsImport.transition(state, event).state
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

        func include(_ counts: HealthRecordCounts, before: String?, after: RecordStore.Readable?) {
            already += counts.alreadyInRecord
            guard counts.landed || counts.withdrawn > 0, let before, let after else { return }
            // A correction retires its predecessor. Withdrawals and version markers are inactive.
            let known = Set(Record.labs(before).map(\.id))
            let active = Record.labs(after.json)
            let current = Set(active.map(\.id))
            ids.formIntersection(current)
            ids.formUnion(current.subtracting(known))
            names = []
            guard let data = after.drawn?.myData else { return }
            let core = data.bloodTests + [data.psa]
            var remaining = ids
            for lab in active where remaining.remove(lab.id) != nil {
                let tests = lab.core == true ? core : (data.labTests ?? [])
                guard let test = tests.first(where: { $0.metric == lab.metricName }) else { continue }
                names.append("\(test.label) · \(DayText.short(String(lab.recordedAt.prefix(10))))")
                if names.count == HealthRecordsImport.limit { break }
            }
        }
    }
}

/// The words Health Records is named with (US-72 AC20, the owner's).
enum HealthRecordsText {
    /// The source row in Add medical records, and the page it opens.
    static let source = "Apple Health"
    static let sourceDetail = "Lab results from Health Records"
    static let sourceFooter = "Lab results your healthcare provider sent to the Health app. The app reads those and nothing else from your health records."
    static let about = "Your healthcare provider can send lab results to the Health app on this iPhone. This app reads those lab results, and nothing else from your health records, and adds the ones it recognises to your blood tests."
    static let importButton = "Import lab results"
    static let done = "Done"
    static let reading = "Reading Health Records…"
    static func imported(_ rows: Int) -> String { rows == 1 ? "Imported 1 lab result." : "Imported \(rows) lab results." }
    static let upToDate = "Your lab results from Health Records are already in your blood tests."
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
    static let settingsStatus = "Lab results"
    /// Onboarding's Apple Health page, where Health Records works.
    static let onboarding = "Lab results your healthcare provider sent to Health Records come in too, so your blood tests fill in by themselves."
}

extension AppleHealthSync {
    typealias LabImport = (summary: HealthRecordsImport.Summary, task: Task<HealthRecordsImport.Ended, Never>)

    var importPage: HealthRecordsImport.Summary { labImport?.summary ?? HealthRecordsImport.Summary() }

    /// Claim the work synchronously. Back and sheet dismissal leave the sync's task running.
    func importHealthRecords() -> LabImport {
        if let labImport { return labImport }
        let summary = HealthRecordsImport.Summary()
        summary.send(.tapped)
        let task = Task { [generation] in
            let end = await self.readHealthRecords(summary, started: generation)
            summary.send(.ended(end))
            self.labImport = nil
            return end
        }
        let work = (summary, task)
        labImport = work
        return work
    }

    private func readHealthRecords(_ summary: HealthRecordsImport.Summary, started: Int) async -> HealthRecordsImport.Ended {
        let failure = HealthRecordsImport.Ended.failed(HealthRecordsText.failed)
        guard offersHealthRecords, generation == started else { return failure }
        do { try await askForLabResults() } catch { return failure }
        guard generation == started else { return failure }
        summary.send(.answered)
        if everConnected {
            await refresh()
            guard generation == started else { return failure }
            // Settings still reports a later write failure. The saved labs are already visible.
            if summary.landed { return summary.end }
            switch status {
            case .failed: return failure
            case .waitingForUnlock: return .failed(HealthStoreError.locked.localizedDescription)
            default: return summary.end
            }
        }
        do {
            try await importLabResultsAlone()
            return generation == started ? summary.end : failure
        } catch HealthStoreError.locked {
            return .failed(HealthStoreError.locked.localizedDescription)
        } catch {
            return failure
        }
    }
}

struct HealthRecordsPage: View {
    let health: AppleHealthSync
    /// Add medical records closes its sheet. Settings pops just this page.
    let done: (() -> Void)?
    @Environment(\.dismiss) private var dismiss
    @State private var summary: HealthRecordsImport.Summary

    init(health: AppleHealthSync, done: (() -> Void)?) {
        self.health = health
        self.done = done
        _summary = State(initialValue: health.importPage)
    }

    var body: some View {
        HealthRecordsList(state: summary.state) {
            if summary.state.complete {
                if let done { done() } else { dismiss() }
            } else if let run = summary.tap(in: health) {
                summary = run.summary
            }
        }
        .onChange(of: summary.state) {
            if let outcome = summary.state.outcome { AccessibilityNotification.Announcement(outcome.headline).post() }
        }
    }
}

/// The page as drawn for one state, apart so TextSizeLayoutTests lays out every state.
struct HealthRecordsList: View {
    let state: HealthRecordsImport
    let tapped: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                LabUploadExplainer(healthRecords: state)
                    .padding()
                    .background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 14))
                    .accessibilityIdentifier("healthRecords.picture")
                if let outcome = state.outcome {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .firstTextBaseline) {
                            if state.complete {
                                Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.accentColor).accessibilityHidden(true)
                            }
                            Text(outcome.headline).font(.headline)
                        }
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
                Button(state.button.title, action: tapped)
                    .buttonStyle(.accent)
                    .disabled(!state.button.enabled)
                    .accessibilityIdentifier("healthRecords.button")
                Text(HealthRecordsText.footnote).font(.footnote).foregroundStyle(.secondary)
            }
            .padding()
        }
        .background(Color(.systemGroupedBackground))
        .navigationTitle(HealthRecordsText.source)
        .navigationBarTitleDisplayMode(.inline)
    }
}

#Preview {
    NavigationStack { HealthRecordsList(state: .nothingFound) {} }
}
