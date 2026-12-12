import SwiftUI

/// Cancer screening and bone density on My health (US-25 AC8): one compact row per screening the engine's form
/// shows for the record's age and sex (`recordScreeningForms`), the test recorded or a quiet "Add", and under it
/// the plan's due line with the authority it follows. A row opens the screening's sheet (`ScreeningSheet`, held by
/// MyDataView), where a new test is recorded and every answer goes through the engine's `applyFormEdit`. Cancer screening
/// and bone density are a section each. Under My health's own heading, so no title of its own.
struct ScreeningsSection: View {
    let data: MyData
    /// The plan's screening suggestions by group id (`HealthPage.screenings`).
    var grouped: [String: [Suggestion]] = [:]
    /// Opens a screening's sheet, by its id.
    let show: (String) -> Void

    var body: some View {
        if let note = data.screeningNote {
            Section {
                Label(note, systemImage: "stethoscope")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        } else {
            ForEach(ScreeningRecord.sections(data.screenings), id: \.section.id) { section, records in
                Section {
                    ForEach(records) { record in
                        Button { show(record.id) } label: {
                            ScreeningRow(record: record, summary: record.summary(data.screeningHistory?.value?[record.id] ?? []),
                                         plan: grouped[record.id]?.first)
                        }
                        .tint(.primary)
                    }
                } footer: {
                    Text(section.intro)
                }
                .listSectionSpacing(.compact)
            }
        }
    }
}

/// A screening's row: its name, the test recorded on one quiet line ("FIT test (annual) · Sep 2025 · Normal"),
/// or "Add" when nothing is; the plan's due line beneath, calm, with its authority.
private struct ScreeningRow: View {
    let record: ScreeningRecord
    /// The record's one line (`ScreeningRecord.summary`); nil when nothing is recorded.
    let summary: String?
    let plan: Suggestion?

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(record.title).font(.body)
                if let summary {
                    Text(summary).font(.subheadline).foregroundStyle(.secondary)
                }
                if let plan { ScreeningPlanLine(suggestion: plan) }
            }
            Spacer(minLength: 8)
            if summary == nil, !record.fields.isEmpty {
                Text("Add").foregroundStyle(Color.accentColor)
            }
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}
