import SwiftUI

struct ScreeningsSection: View {
    let data: MyData
    /// The plan's screening suggestions by group id (`HealthPage.screenings`).
    var grouped: [String: [Suggestion]] = [:]
    @Binding var pendingScreening: String?
    @AccessibilityFocusState private var focus: String?
    /// Opens a screening's sheet by screening id.
    let show: (String) -> Void

    var body: some View {
        if let note = data.screeningNote {
            Label(note, systemImage: "stethoscope")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .bandRow(.whole)
        } else {
            ForEach(ScreeningRecord.sections(data.screenings), id: \.section.id) { section, records in
                BandCard(records) { record in
                    Button { show(record.id) } label: {
                        ScreeningRow(record: record, summary: record.summary(data.screeningHistory?.value?[record.id] ?? []),
                                     plan: grouped[record.id]?.first, due: data.testDates?[record.id])
                    }
                    .buttonStyle(CardRowStyle())
                    .id(record.id)
                    .accessibilityFocused($focus, equals: record.id)
                    .onChange(of: pendingScreening, initial: true) { _, target in
                        guard target == record.id else { return }
                        focus = record.id
                        pendingScreening = nil
                    }
                }
                BandNote { Text(section.intro) }
            }
        }
    }
}

private struct ScreeningRow: View {
    @Environment(\.phoneWords) private var phoneWords
    let record: ScreeningRecord
    let summary: String?
    let plan: Suggestion?
    let due: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            LabelValue.layout(typeSize).callAsFunction {
                VStack(alignment: .leading, spacing: 3) {
                    Text(record.title).font(.body)
                    if let summary {
                        Text(summary).font(.footnote).foregroundStyle(.secondary)
                    }
                    if let due { Text(due).font(.footnote).foregroundStyle(.secondary) }
                    if let plan { ScreeningPlanLine(suggestion: plan) }
                }
                Spacer(minLength: typeSize.isAccessibilitySize ? 0 : 12)
                if summary == nil, !record.fields.isEmpty {
                    Text(phoneWords.screening.add).foregroundStyle(Color.accentColor)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}
