import SwiftUI

/// Keep Export, Delete all my data and Disconnect reachable even when the record cannot be drawn.
/// Keep erase in the same Settings sheet so its lock and `settingsClosed` hand-off still apply.
enum UndrawnRecord {
    static func text(hold: RecordStore.Hold, problem: RecordProblem?) -> (heading: String, words: String)? {
        switch hold {
        case .readable: nil
        case .heldUndrawn, .empty, .unreadable, .predatesErase: (problem?.heading ?? "Your record did not load", problem?.words ?? "")
        }
    }
}

extension MyDataView {
    func undrawnPage(_ text: (heading: String, words: String)) -> some View {
        ContentUnavailableView {
            Label(text.heading, systemImage: "exclamationmark.triangle")
        } description: {
            Text(text.words)
        } actions: {
            settingsButton
            syncButton
        }
    }

    @ViewBuilder
    var undrawnSection: some View {
        if let text = UndrawnRecord.text(hold: store.hold, problem: store.problem) {
            Section {
                ContentUnavailableView(text.heading, systemImage: "exclamationmark.triangle", description: Text(text.words))
            }
        }
    }
}
