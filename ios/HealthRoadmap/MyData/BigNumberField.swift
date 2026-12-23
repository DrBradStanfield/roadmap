import SwiftUI

struct BigNumberField<Focus: Hashable>: View {
    let placeholder: String
    @Binding var text: String
    var unit: String?
    var kind: TypedNumber = .value
    let focus: FocusState<Focus>.Binding
    /// The focus value for this box.
    let field: Focus
    /// What VoiceOver reads.
    let label: String
    var id = ""

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            TextField(placeholder, text: $text)
                .analyticsMasked()
                .keyboardType(kind.decimals > 0 ? .decimalPad : .numberPad)
                .typedNumber($text, kind, editing: focus.wrappedValue == field)
                .font(.system(size: 44, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .focused(focus, equals: field)
                .accessibilityLabel(label)
                .accessibilityIdentifier(id)
            if let unit { Text(unit).font(.title3).foregroundStyle(.secondary) }
        }
    }
}
