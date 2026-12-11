/// The app's education lines (App Review 1.4.1), each in one place so every screen that shows
/// one says the same thing. `text`: the welcome screen and Chat's empty state (US-25 AC10b).
enum EducationNote {
    static let text = "For education only, not medical advice. Talk to your doctor before you change anything about your health or medicines."
    /// The chat consent screen's first paragraph (US-52 AC6h). Words: Brad, 2026-11-15.
    /// Under Chat's question box on every turn, the web's words (ChatPanel.tsx; Brad, 2026-12-11; US-52 AC22).
    static let chatDoctor = "Always discuss with your doctor"
    static let chatConsent = "This app is educational and is not medical advice. Always discuss your health with your doctor."
}
