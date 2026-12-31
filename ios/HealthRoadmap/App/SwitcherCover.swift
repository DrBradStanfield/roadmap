import SwiftUI
import UIKit

/// When the plain cover is over the app (US-25 AC88).
enum SwitcherCoverState: Equatable {
    /// `expectsPrompt`: the app has just asked iOS for a pop-up of its own, such as permission for notifications.
    case front(expectsPrompt: Bool)
    /// Inactive under that pop-up, with the app still showing behind it.
    case behindPrompt
    case covered

    enum Event: CaseIterable { case promptAsked, promptEnded, inactive, background, active }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        case (_, .active): .front(expectsPrompt: false)
        case (_, .background): .covered
        case (.front(expectsPrompt: true), .inactive): .behindPrompt
        case (.front, .inactive): .covered
        case (.front, .promptAsked): .front(expectsPrompt: true)
        case (.front, .promptEnded): .front(expectsPrompt: false)
        case (.behindPrompt, _), (.covered, _): state
        }
    }
}

/// Covers the app's picture in the app switcher. A window of its own, so it lies over sheets too.
/// It never becomes key, so the box being typed in keeps its text and its cursor.
@MainActor
final class SwitcherCover {
    static let shared = SwitcherCover()

    private(set) var state = SwitcherCoverState.front(expectsPrompt: false)
    private(set) var window: UIWindow?
    private var observers: [NSObjectProtocol] = []

    /// The scene's notifications arrive before iOS takes its picture. A SwiftUI `scenePhase` change can be drawn after it.
    func start(center: NotificationCenter = .default) {
        let events: [(Notification.Name, SwitcherCoverState.Event)] = [
            (UIScene.willDeactivateNotification, .inactive), (UIScene.didEnterBackgroundNotification, .background), (UIScene.didActivateNotification, .active),
        ]
        // Apple Health can start the app in the background, where none of the three may come.
        let started = center.addObserver(forName: UIScene.willConnectNotification, object: nil, queue: nil) { [weak self] note in
            nonisolated(unsafe) let scene = note.object as? UIWindowScene
            MainActor.assumeIsolated { if UIApplication.shared.applicationState == .background { self?.send(.background, in: scene) } }
        }
        observers = [started] + events.map { name, event in
            center.addObserver(forName: name, object: nil, queue: nil) { [weak self] note in
                nonisolated(unsafe) let scene = note.object as? UIWindowScene
                // UIKit posts these on the main thread.
                MainActor.assumeIsolated { self?.send(event, in: scene) }
            }
        }
    }

    /// Around a request that can bring up iOS's own pop-up.
    func expectingPrompt<Answer>(_ ask: () async throws -> Answer) async rethrows -> Answer {
        send(.promptAsked)
        defer { send(.promptEnded) }
        return try await ask()
    }

    func send(_ event: SwitcherCoverState.Event, in scene: UIWindowScene? = nil) {
        state = SwitcherCoverState.transition(state, event)
        guard state == .covered else {
            // Taken off the scene now. Letting go of it alone can leave it up a moment longer.
            window?.windowScene = nil
            return window = nil
        }
        guard window == nil, let scene else { return }
        let cover = CoverWindow(windowScene: scene)
        cover.windowLevel = .alert + 1
        cover.isUserInteractionEnabled = false
        cover.accessibilityElementsHidden = true
        cover.backgroundColor = .systemGroupedBackground
        cover.rootViewController = UIViewController()
        cover.isHidden = false
        window = cover
    }

    private final class CoverWindow: UIWindow {
        override var canBecomeKey: Bool { false }
    }
}
