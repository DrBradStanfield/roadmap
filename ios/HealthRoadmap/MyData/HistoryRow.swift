import SwiftUI

/// Without `move`, the page must wrap the whole row in its correction button.
struct HistoryRow: View {
    /// The date control's title is for VoiceOver.
    struct Move {
        let title: String
        let open: () -> Void
    }

    let row: MetricHistory.Row
    let unit: String
    /// The plan set the current value aside.
    let excluded: Bool
    var move: Move?
    /// Supply the value's correction when the date is the move control.
    var correct: () -> Void = {}
    /// Where VoiceOver lands when a sheet closes, when `move` is set.
    var focus: AccessibilityFocusState<String?>.Binding?
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        if let move {
            LabelValue.layout(textSize).callAsFunction {
                VStack(alignment: .leading, spacing: 2) {
                    Button(action: move.open) {
                        HStack(spacing: 4) {
                            Text(day)
                            Image(systemName: "calendar").font(.footnote).accessibilityHidden(true)
                        }
                        // A 44 pt target that keeps the row's height.
                        .padding(.vertical, 11)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .padding(.vertical, -11)
                    .tint(.accentColor)
                    .accessibilityLabel(move.title)
                    .accessibilityValue(day)
                    note.tint(.primary)
                }
                Button(action: correct) {
                    HStack(spacing: 0) {
                        Spacer(minLength: 0)
                        value
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .tint(.primary)
                .accessibilityLabel("\(row.value) \(shownUnit), \(day)")
                .accessibilityHint("Opens a correction")
                .modifier(Focus(focus: focus, id: row.id))
            }
            .accessibilityElement(children: .contain)
        } else {
            LabelValue.layout(textSize).callAsFunction {
                VStack(alignment: .leading, spacing: 2) {
                    Text(day)
                    note
                }
                Spacer(minLength: 0)
                value
            }
            .contentShape(Rectangle())
            .accessibilityElement(children: .combine)
            .accessibilityLabel(row.isActive ? "\(row.value) \(shownUnit), \(day)" : "Kept as a mistake: \(row.value) \(shownUnit), \(day)")
        }
    }

    private var day: String { DayText.short(row.day) }

    @ViewBuilder private var note: some View {
        if !row.isActive {
            Text("Kept as a mistake").font(.caption).foregroundStyle(.secondary)
        } else if row.current && excluded {
            Text("Not used: outside the range the app accepts").font(.caption).foregroundStyle(.orange)
        } else if row.current {
            Text("Shown on My health").font(.caption).foregroundStyle(.tint)
        } else if row.correction {
            Text("Corrected").font(.caption).foregroundStyle(.secondary)
        }
    }

    private var value: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(row.value)
                .font(.body.weight(row.isActive ? .semibold : .regular))
                .monospacedDigit()
                .strikethrough(!row.isActive)
                .foregroundStyle(row.isActive ? .primary : .secondary)
            Text(shownUnit).font(.subheadline).foregroundStyle(.secondary)
        }
    }

    /// The row's own unit in a lab series reported in more than one, else the page's.
    private var shownUnit: String {
        row.unit ?? unit
    }

    private struct Focus: ViewModifier {
        let focus: AccessibilityFocusState<String?>.Binding?
        let id: String
        func body(content: Content) -> some View {
            if let focus { content.accessibilityFocused(focus, equals: id) } else { content }
        }
    }
}
