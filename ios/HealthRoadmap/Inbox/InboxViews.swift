import SwiftUI
import UIKit

extension InboxConsent: Identifiable { var id: String { title } }

/// The switch in Settings. Switching it on can bring up the question there.
struct InboxSection: View {
    let inbox: Inbox

    var body: some View {
        if let view = inbox.view {
            let settings = view.settings
            Section {
                Toggle(isOn: Binding(get: { settings.checked }, set: { on in Task { await inbox.run(on ? .open : .off) } })) {
                    Label {
                        Text(verbatim: settings.label)
                    } icon: {
                        if inbox.busy { ProgressView() } else { Image(systemName: "tray.and.arrow.down") }
                    }
                }
                .disabled(inbox.busy && !settings.checked)
                .accessibilityIdentifier("settings.inbox")
            } footer: {
                if let message = view.message { Text(verbatim: message).accessibilityIdentifier("settings.inbox.message") }
            }
        }
    }
}

/// The question. Every way out but Agree is a no, and whoever presents the card sends it.
struct InboxCard: View {
    let inbox: Inbox
    let consent: InboxConsent
    let agreed: () -> Void
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .body) private var square = 48.0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Image(systemName: "tray.and.arrow.down.fill")
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(Color.onAccent)
                    .frame(width: square, height: square)
                    .background(Color.accentColor.gradient, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .accessibilityHidden(true)
                Text(verbatim: consent.title)
                    .font(.title2.bold())
                    .accessibilityAddTraits(.isHeader)
                ForEach(consent.paragraphs, id: \.self) { Text(verbatim: $0) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(24)
        }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 8) {
                Button {
                    agreed()
                    Task { await inbox.run(.enable) }
                } label: { Text(verbatim: consent.accept) }
                    .buttonStyle(.accent)
                    // The engine drops an Agree sent while another step runs.
                    .disabled(inbox.busy)
                    .accessibilityIdentifier("inbox.accept")
                Button { dismiss() } label: { Text(verbatim: consent.cancel).frame(maxWidth: .infinity, minHeight: 44) }
                    .accessibilityIdentifier("inbox.cancel")
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 12)
            .background(.background)
        }
    }
}

/// The line above the plan.
struct InboxNotice: View {
    let line: InboxLine
    let busy: Bool
    let run: (Inbox.Command) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if let command = line.command, line.label == nil {
                Button { run(.line(command)) } label: {
                    Text(verbatim: line.text).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .disabled(busy)
            } else {
                (typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))) {
                    Text(verbatim: line.text)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    if let label = line.label, let command = line.command {
                        Button { run(.line(command)) } label: { Text(verbatim: label) }
                            .buttonStyle(InboxButtonStyle())
                            .disabled(busy)
                    }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 4)
        .bandRow(.whole)
    }
}

/// Small to look at, 44 points to tap.
private struct InboxButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .onAccentLabel()
            .padding(.vertical, 7)
            .padding(.horizontal, 14)
            .background(enabled ? Color.accentColor.opacity(configuration.isPressed ? 0.75 : 1) : Color(.systemFill), in: Capsule())
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
    }
}

/// Holds the line still and the question back while a review, a sheet, an alert, a cover, the tour or typing is up, so nothing moves under a finger.
struct InboxLineHold: ViewModifier {
    let inbox: Inbox?
    @Binding var shown: InboxLine?
    let question: InboxConsent?
    let presenting: () -> Bool
    let ask: (InboxConsent) -> Void
    @Environment(TourGuide.self) private var tour: TourGuide?
    @State private var typing = false

    private var latest: InboxLine? { inbox?.view?.line }
    private var busy: Bool { typing || inbox?.review != nil || tour?.presenting() == true || tour?.state.isRunning == true }

    func body(content: Content) -> some View {
        content
            .onReceive(Self.typingStarted) { _ in typing = true }
            .onReceive(Self.typingEnded) { _ in typing = false }
            .task(id: latest) {
                guard await Self.still(while: { busy }), shown != latest else { return }
                shown = latest
                if let latest { AccessibilityNotification.Announcement(latest.text).post() }
            }
            .task(id: question) {
                guard let question, await Self.still(while: { busy || presenting() || inbox?.busy == true }), inbox?.claimQuestion() == true else { return }
                ask(question)
            }
    }

    /// True once nothing is in the way; false when a newer line took this one's turn.
    static func still(checking every: Duration = .milliseconds(300), while busy: () -> Bool) async -> Bool {
        while busy() {
            do { try await Task.sleep(for: every) } catch { return false }
        }
        return !Task.isCancelled
    }

    private static let typingStarted = NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)
        .merge(with: NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification))
    private static let typingEnded = NotificationCenter.default.publisher(for: UITextField.textDidEndEditingNotification)
        .merge(with: NotificationCenter.default.publisher(for: UITextView.textDidEndEditingNotification))
}

/// Checks the Inbox each time the cloud record opens. The app's return to the foreground is `follow`'s.
struct ChecksInbox: ViewModifier {
    let inbox: Inbox
    let sync: CloudSync

    func body(content: Content) -> some View {
        content.onChange(of: sync.connection.shownSession, initial: true) { _, session in
            if session != nil { Task { await inbox.run(.auto) } }
        }
    }
}
