import SwiftUI

/// The user's agreement to send data to Anthropic through Brad's server (App Review
/// 5.1.2(i), US-52 AC6/AC7). Kept on the phone with a version: changed wording asks again.
enum AIConsent: String {
    case chat = "consent.chat.v2"
    case labUpload = "consent.labUpload.v1"

    var given: Bool { UserDefaults.app.bool(forKey: rawValue) }
    func give() { UserDefaults.app.set(true, forKey: rawValue) }
    /// "Stop sharing": nothing is sent again until the user agrees again.
    func withdraw() { UserDefaults.app.removeObject(forKey: rawValue) }
}

/// The consent screen shown before the first message or upload. Nothing is sent
/// until the user taps Agree.
struct AIConsentView: View {
    let consent: AIConsent
    let onAgree: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Image(systemName: consent == .chat ? "bubble.left.and.text.bubble.right" : "doc.text.magnifyingglass")
                    .font(.largeTitle)
                    .foregroundStyle(.tint)
                Text(consent == .chat ? "Before you chat" : "Before you upload")
                    .font(.title2.bold())
                if consent == .chat {
                    // Brad's approved words (2026-12-10), asked again under consent.chat.v2. App Review 1.4.1 (US-52 AC6h).
                    Text(EducationNote.chatConsent)
                    Text(Self.chatSharing)
                } else {
                    Text("When you upload a lab report, the app sends the report's text, or a picture of each page that has no text, to read the values on it.")
                    Text("They go through Dr Brad's server to **Anthropic**, the company that makes the Claude AI, which writes the answer. Dr Brad's server keeps none of it.")
                    Text("Anthropic handles it under its terms for business customers: it does not train its AI on it, and it may keep it for a limited time for safety checks.")
                    Text("The values you confirm are saved in your record. If your record syncs with Dropbox or Google Drive, a report you pick from Files is also saved there.")
                    Text("You can stop sharing at any time from this screen's menu.")
                        .foregroundStyle(.secondary)
                }
                Button(action: agree) {
                    Text("Agree and continue").frame(maxWidth: .infinity).onAccentLabel()
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
            }
            .padding()
        }
    }

    /// What chat sends, where it goes and what is kept (Brad 2026-12-10).
    static let chatSharing = "Your questions, the earlier messages in the chat and a summary of your health record go through Dr Brad's server to Anthropic (Claude AI), which writes the replies. Our servers do not store your chats; they are saved on this iPhone. Anthropic does not train its AI on them, and may keep them for a limited time for safety checks. You can stop sharing anytime from the menu."

    private func agree() {
        consent.give()
        onAgree()
    }
}
