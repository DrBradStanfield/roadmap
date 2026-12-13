/// Cloud evidence for the reminders mode (US-25 AC12b, AC16j, lead H200): what the shown
/// session's open and its later news say about the cloud record's schema and erase count.
extension CloudSync {
    /// After a handed-over open: the shown session's held schema refusal, or a compatible read.
    func remindersOpened(session: Int, accepted: Bool) {
        guard accepted, connection.shownSession == session else { return }
        reminders?.cloudRead(connection.reminderOpen)
    }

    /// A session's news, when it is evidence for reminders.
    func remindersHeard(_ news: HealthEngine.CloudNews, session: Int) {
        if let event = connection.reminderEvent(news, session: session) { reminders?.cloudRead(event) }
    }
}
