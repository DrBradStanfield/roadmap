import SwiftUI

extension View {
    /// An alert with one OK button that shows `message` while it is set; dismissing it
    /// clears `message`. Used across the tabs (`refusalAlert`, Sync, Connect).
    func messageAlert(_ title: String, _ message: Binding<String?>) -> some View {
        alert(title, isPresented: Binding(get: { message.wrappedValue != nil }, set: { if !$0 { message.wrappedValue = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(message.wrappedValue ?? "")
        }
    }

    /// VoiceOver speaks `words` when they appear or change, wherever its focus is. Nothing changes on screen.
    /// Put it on a view that is there before the words are. An alert speaks for itself.
    func announces(_ words: String?) -> some View {
        onChange(of: words) { if let words { Announce.post(words) } }
    }
}

@MainActor
enum Announce {
    /// Tests replace it. VoiceOver is off in the simulator.
    static var post: (String) -> Void = { AccessibilityNotification.Announcement($0).post() }
}
