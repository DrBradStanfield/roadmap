import SwiftUI

/// The Apple Health page's import (US-72 AC20) as one named state, changed only by `transition`:
/// Health's lab results sheet asked when needed, then the import, then what it brought.
/// Apple never tells an app that reading was refused, so none found covers that too.
enum HealthRecordsImport: Equatable {
    case idle
    /// Health's own lab results sheet may be up.
    case asking
    case importing
    case imported(Int)
    case nothingFound
    case failed(String)

    enum Event: Equatable {
        /// "Import lab results" tapped.
        case tapped
        /// Health's sheet was answered, or none was needed: the import runs.
        case answered
        case ended(Ended)
    }

    enum Ended: Equatable {
        /// The rows the import landed, 0 for none.
        case landed(Int)
        case failed(String)
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        case (.idle, .tapped), (.nothingFound, .tapped), (.failed, .tapped): .asking
        case (.asking, .answered): .importing
        case (.asking, .ended(.failed(let words))), (.importing, .ended(.failed(let words))): .failed(words)
        case (.importing, .ended(.landed(let rows))): rows > 0 ? Self.imported(rows) : Self.nothingFound
        default: state
        }
    }

    /// The button: Import, again after none found or a failure; Done once rows came; held while it runs.
    var button: (title: String, enabled: Bool) {
        switch self {
        case .idle, .nothingFound, .failed: return (HealthRecordsText.importButton, true)
        case .asking, .importing: return (HealthRecordsText.importButton, false)
        case .imported: return (HealthRecordsText.done, true)
        }
    }

    /// The outcome's line and any words under it; nil before the import has anything to say.
    var outcome: (headline: String, detail: String?)? {
        switch self {
        case .idle, .asking: return nil
        case .importing: return (HealthRecordsText.reading, nil)
        case .imported(let rows): return (HealthRecordsText.imported(rows), nil)
        case .nothingFound: return (HealthRecordsText.nothingFound, HealthRecordsText.howToAdd)
        case .failed(let words): return (words, nil)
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
    /// The Apple Health page's import (US-72 AC20), through the paths imports already take. Connected
    /// (a "Don't Allow" included: Connect connects whatever the answer): Health's lab results sheet when
    /// HealthKit says one is needed (AC1, AC14), then a refresh. Not connected (never, or after an erase):
    /// that sheet alone, then lab results alone; Apple Health stays not connected (`importLabResultsAlone`).
    /// `answered` runs once the sheet is done. The rows are the rise in `labResultsLanded`; a pass
    /// running meanwhile counts too, as its rows show.
    func importHealthRecords(answered: () -> Void) async -> HealthRecordsImport.Ended {
        let before = labResultsLanded
        guard everConnected else {
            do {
                try await importLabResultsAlone(answered: answered)
            } catch HealthStoreError.locked {
                return .failed(HealthStoreError.locked.localizedDescription)
            } catch {
                return .failed(HealthRecordsText.failed)
            }
            return .landed(labResultsLanded - before)
        }
        _ = await askForLabResults()
        answered()
        await refresh()
        switch status {
        case .failed: return .failed(HealthRecordsText.failed)
        case .waitingForUnlock: return .failed(HealthStoreError.locked.localizedDescription)
        default: return .landed(labResultsLanded - before)
        }
    }
}

/// The page "Apple Health" opens in Add medical records (US-72 AC20): what is read, Import, what came.
struct HealthRecordsPage: View {
    let health: AppleHealthSync
    /// Done: closes Add medical records, so Blood tests shows the new rows.
    let done: () -> Void
    @State private var state = HealthRecordsImport.idle

    var body: some View {
        HealthRecordsList(state: state) {
            if case .imported = state { return done() }
            send(.tapped)
            guard state == .asking else { return }
            Task {
                let ended = await health.importHealthRecords { send(.answered) }
                send(.ended(ended))
            }
        }
    }

    private func send(_ event: HealthRecordsImport.Event) { state = HealthRecordsImport.transition(state, event) }
}

/// The page as drawn for one state, apart so TextSizeLayoutTests lays out every state.
struct HealthRecordsList: View {
    let state: HealthRecordsImport
    let tapped: () -> Void

    var body: some View {
        List {
            Section {
                Text(HealthRecordsText.about)
            }
            Section {
                // Health's sheet may be up: no words of ours yet.
                if state == .asking { ProgressView().frame(maxWidth: .infinity) }
                if let outcome = state.outcome {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            if state == .importing {
                                ProgressView()
                            } else if case .imported = state {
                                Image(systemName: "checkmark.circle.fill").foregroundStyle(Color.accentColor).accessibilityHidden(true)
                            }
                            Text(outcome.headline).font(.headline)
                        }
                        if let detail = outcome.detail { Text(detail).foregroundStyle(.secondary) }
                    }
                }
                Button(action: tapped) {
                    Text(state.button.title).frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .disabled(!state.button.enabled)
                .accessibilityIdentifier("healthRecords.button")
            } footer: {
                Text(HealthRecordsText.footnote)
            }
        }
        .navigationTitle(HealthRecordsText.source)
        .navigationBarTitleDisplayMode(.inline)
    }
}

#Preview {
    NavigationStack { HealthRecordsList(state: .nothingFound) {} }
}
