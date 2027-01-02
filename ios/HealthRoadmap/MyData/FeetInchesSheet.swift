import SwiftUI

struct FeetInchesSheet: View {
    @Environment(\.phoneWords) private var phoneWords
    let current: MyData.FeetInches?
    /// The engine's heightText for display. VoiceOver uses feet and inches.
    var currentText: String? = nil
    let save: (MyData.FeetInches) async -> RecordStore.ApplyResult
    // The engine stores centimetres and enforces the 50 to 250 cm range.
    static let feetRange = 1...8
    static let inchesRange = 0...11

    @Environment(\.dismiss) private var dismiss
    @State private var feet = 5
    @State private var inches = 7
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 0) {
                        wheel("Feet", selection: $feet, values: Self.feetRange, unit: "ft")
                        wheel("Inches", selection: $inches, values: Self.inchesRange, unit: "in")
                    }
                } footer: {
                    if let message = state.message {
                        Text(message).foregroundStyle(.red)
                    } else if let current {
                        Text("Now \(currentText ?? current.text)").accessibilityLabel("Now \(current.text)")
                    }
                }
            }
            .navigationTitle("Height")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(phoneWords.common.cancel) { dismiss() }.disabled(state.busy) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(phoneWords.common.save, action: submit).disabled(state.busy)
                }
            }
            .onAppear {
                if let current {
                    feet = current.feet
                    inches = current.inches
                }
            }
            .onChange(of: feet) { SheetSave.send(&state, .wordsStale) }
            .onChange(of: inches) { SheetSave.send(&state, .wordsStale) }
        }
        .announces(state.message)
        .interactiveDismissDisabled(state.busy)
        .pinsRecord()
    }

    private func submit() {
        let height = MyData.FeetInches(feet: feet, inches: inches)
        SheetSave.submit($state, dismiss: { dismiss() }) { await save(height) }
    }

    private func wheel(_ label: String, selection: Binding<Int>, values: ClosedRange<Int>, unit: String) -> some View {
        Picker(label, selection: selection) {
            ForEach(values, id: \.self) { Text("\($0) \(unit)").tag($0) }
        }
        .pickerStyle(.wheel)
        .frame(maxWidth: .infinity)
        .accessibilityLabel(label)
    }
}
