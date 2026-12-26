import SwiftUI

struct ScreeningsSection: View {
    let data: MyData
    /// The plan's screening suggestions by group id (`HealthPage.screenings`).
    var grouped: [String: [Suggestion]] = [:]
    /// Opens a screening's sheet by screening id.
    let show: (String) -> Void

    var body: some View {
        if let note = data.screeningNote {
            Label(note, systemImage: "stethoscope")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        } else {
            ForEach(ScreeningRecord.sections(data.screenings), id: \.section.id) { section, records in
                ForEach(records) { record in
                    Button { show(record.id) } label: {
                        ScreeningRow(record: record, summary: record.summary(data.screeningHistory?.value?[record.id] ?? []),
                                     plan: grouped[record.id]?.first)
                    }
                    .tint(.primary)
                    .listRowSeparator(record.id == records.last?.id ? .hidden : .automatic, edges: .bottom)
                }
                Text(section.intro).font(.footnote).foregroundStyle(.secondary)
                    .listRowSeparator(.hidden, edges: .top)
            }
        }
    }
}

private struct ScreeningRow: View {
    let record: ScreeningRecord
    let summary: String?
    let plan: Suggestion?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            LabelValue.layout(typeSize).callAsFunction {
                VStack(alignment: .leading, spacing: 3) {
                    Text(record.title).font(.body)
                    if let summary {
                        Text(summary).font(.subheadline).foregroundStyle(.secondary)
                    }
                    if let plan { ScreeningPlanLine(suggestion: plan) }
                }
                Spacer(minLength: typeSize.isAccessibilitySize ? 0 : 12)
                if summary == nil, !record.fields.isEmpty {
                    Text("Add").foregroundStyle(Color.accentColor)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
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
