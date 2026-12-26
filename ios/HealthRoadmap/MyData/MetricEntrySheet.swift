import SwiftUI

struct MetricEntrySheet: View {
    let store: RecordStore
    // Start row and seen on the same screen so typed values are read in the unit shown.
    // Keep both in sync with a unit chosen in the sheet.
    @State private var row: MyData.Row
    @State private var seen: RecordStore.Screen
    let saved: (RecordStore.ApplyResult) -> RecordStore.ApplyResult

    init(store: RecordStore, row: MyData.Row, seen: RecordStore.Screen, saved: @escaping (RecordStore.ApplyResult) -> RecordStore.ApplyResult) {
        self.store = store
        _row = State(initialValue: row)
        _seen = State(initialValue: seen)
        self.saved = saved
    }

    var body: some View {
        if row.series == nil, row.metric == MyData.bloodPressure {
            BloodPressureSheet(store: store, seen: seen, saved: saved)
        } else {
            ValueEntrySheet(title: row.label, unit: store.lpaUnit(for: row) ?? row.unit, current: nil, asksForDay: true) { value, day in
                let edit: RecordEdit = row.series == "lab" ? .labAdd(series: row.metric, value: value, day: day, unit: row.unit) : .add(metric: row.metric, value: value, day: day)
                return saved(await store.apply(edit, as: seen))
            } replace: { existingId, value in
                saved(await store.apply(row.series == "lab" ? .labCorrect(id: existingId, value: value) : .correct(id: existingId, value: value), as: seen))
            }
            .lpaUnits(store, row) { seen = seen.showing(lpaUnit: $0) }
            .asksOtherUnit(store, row, seen: seen) { (row, seen) = ($0, $1) }
            .reads(in: store.inputRange(for: row, in: store.lpaUnit(for: row)))
        }
    }
}
