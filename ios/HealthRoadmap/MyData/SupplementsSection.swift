import SwiftUI

struct SupplementsSection: View {
    let store: RecordStore
    let supplements: SupplementsView
    var heading: String?
    var add = SupplementParts.earlierAdd
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult
    let show: (MyDataView.Up) -> Void
    /// Only one “Taking again” save at a time. The alert shows any refusal.
    @State private var state: SheetSave.State<SheetSave.NoHeld> = .editing(message: nil)

    var body: some View {
        Section {
            ForEach(supplements.active) { row in
                Button { show(.supplement(row)) } label: { SupplementRow(row: row) }
                    .tint(.primary)
            }
            Button { show(.sheet(.addSupplement)) } label: { Label(add, systemImage: "plus.circle.fill") }
        } header: {
            if let heading { PartHeading(text: heading) }
        }
        .refusalAlert(Binding(get: { state.message }, set: { if $0 == nil { SheetSave.send(&state, .wordsStale) } }))

        // Stopping keeps the history row so the supplement can be taken again.
        if !supplements.stopped.isEmpty {
            StoppedSupplements(rows: supplements.stopped, busy: state.busy, take: take)
        }
    }

    // The section stays open, so a save goes back to editing.
    static let closes = false

    private func take(_ row: SupplementsView.Row) {
        guard SheetSave.send(&state, .tapped) else { return }
        Task {
            let result = saved(await store.apply(.form(.supplement(key: row.key, name: row.name, dose: row.dose, unit: row.unit, stopped: false))))
            SheetSave.send(&state, .landed(result, closes: Self.closes, asks: .never))
        }
    }
}

struct SupplementRow: View {
    let row: SupplementsView.Row
    var stopped = false

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.name)
                Text(row.dayLine(stopped: stopped)).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            if let dose = row.dose {
                Text(SupplementSheet.doseText(dose)).font(.body.weight(.semibold)).monospacedDigit()
                Text(row.unit ?? "").font(.subheadline).foregroundStyle(.secondary)
            } else {
                Text("Add dose").foregroundStyle(Color.accentColor)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// Uses `Color.primary`: a section header turns the hierarchical `.primary` grey.
struct PartHeading: View {
    let text: String

    var body: some View {
        Text(text).font(.headline).foregroundStyle(Color.primary).textCase(nil).accessibilityAddTraits(.isHeader)
    }
}

struct SupplementParts: Equatable {
    static let earlierAdd = "Add another supplement"
    let takingFirst: Bool
    let takingHeading: String?
    let cardsHeading: String?
    let add: String

    init(_ layout: SupplementLayout?) {
        takingFirst = layout?.order.first == "taking"
        (takingHeading, cardsHeading) = (layout?.taking, layout?.cards)
        add = layout?.add ?? Self.earlierAdd
    }
}
