import SwiftUI

/// iOS may skip the prompt and shows it at most three times a year.
/// Never keep a health value in UserDefaults.
final class ReviewPrompt {
    private let defaults: UserDefaults
    private let version: String
    private static let daysKey = "review.daysWithSaves"
    private static let askedKey = "review.askedVersion"

    init(defaults: UserDefaults = .app, version: String = Bundle.main.appVersion) {
        self.defaults = defaults
        self.version = version
    }

    func recordChanged(at now: Date = .now) {
        var days = Set(defaults.stringArray(forKey: Self.daysKey) ?? [])
        guard days.count < 3 else { return }
        days.insert(DayText.iso(now))
        defaults.set(Array(days), forKey: Self.daysKey)
    }

    func planOpened() -> Bool {
        let days = defaults.stringArray(forKey: Self.daysKey) ?? []
        guard days.count >= 3, defaults.string(forKey: Self.askedKey) != version else { return false }
        defaults.set(version, forKey: Self.askedKey)
        return true
    }
}

/// Cards are identified by anchor.
enum ReviewMoment: Hashable {
    case noPlan
    case planOnScreen(cards: Set<String>)

    enum Event: Equatable { case cardAppeared(String), cardDisappeared(String) }

    static func transition(_ state: Self, _ event: Event) -> Self {
        var cards: Set<String>
        switch state {
        case .noPlan: cards = []
        case .planOnScreen(let shown): cards = shown
        }
        switch event {
        case .cardAppeared(let anchor): cards.insert(anchor)
        case .cardDisappeared(let anchor): cards.remove(anchor)
        }
        return cards.isEmpty ? .noPlan : .planOnScreen(cards: cards)
    }

    func asks(on tab: RootView.Tab, scene: ScenePhase) -> Bool { tab == .health && scene == .active && self != .noPlan }
}

extension Bundle {
    var appVersion: String { object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0" }
}
