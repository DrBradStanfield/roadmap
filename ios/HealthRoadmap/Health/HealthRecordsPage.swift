import Accessibility
import SwiftUI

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
