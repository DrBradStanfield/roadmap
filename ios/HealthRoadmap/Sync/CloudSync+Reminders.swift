extension CloudSync {
    func remindersOpened(session: Int, accepted: Bool) {
        guard accepted, connection.shownSession == session else { return }
        reminders?.cloudRead(connection.reminderOpen)
    }

    func remindersHeard(_ news: HealthEngine.CloudNews, session: Int) {
        if let event = connection.reminderEvent(news, session: session) { reminders?.cloudRead(event) }
    }
}
