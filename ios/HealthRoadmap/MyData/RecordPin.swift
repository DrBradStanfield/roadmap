import SwiftUI

/// RecordStore.apply refuses edits if sync brought in an erase or a unit change
/// while the sheet was open.
private struct PinsRecord: ViewModifier {
    @Environment(RecordStore.self) private var store: RecordStore?

    func body(content: Content) -> some View {
        content
            .onAppear { store?.pinScreen() }
            .onDisappear { store?.unpinScreen() }
    }
}

extension View {
    /// Put on the root of every sheet that edits the record.
    func pinsRecord() -> some View {
        modifier(PinsRecord())
    }
}
