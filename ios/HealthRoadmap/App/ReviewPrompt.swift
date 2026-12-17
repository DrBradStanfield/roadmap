import SwiftUI

/// When to ask for an App Store rating (US-25 AC8). Apple's advice: ask at a moment
/// of success, never on first use, and not often. Ours: once values were saved on
/// three separate days, at the next opening of the plan, once per app version.
/// iOS itself shows the prompt at most three times a year and may skip it.
///
/// Only counts and day stamps are kept, in UserDefaults; never a health value.
final class ReviewPrompt {
    private let defaults: UserDefaults
    private let version: String
    private static let daysKey = "review.daysWithSaves"
    private static let askedKey = "review.askedVersion"

    init(defaults: UserDefaults = .app, version: String = Bundle.main.appVersion) {
        self.defaults = defaults
        self.version = version
    }

    /// The record changed: a day with saves.
    func recordChanged(at now: Date = .now) {
        var days = Set(defaults.stringArray(forKey: Self.daysKey) ?? [])
        guard days.count < 3 else { return }
        days.insert(DayText.iso(now))
        defaults.set(Array(days), forKey: Self.daysKey)
    }

    /// The plan opened. True when this is the moment to ask; asking is then recorded.
    func planOpened() -> Bool {
        let days = defaults.stringArray(forKey: Self.daysKey) ?? []
        guard days.count >= 3, defaults.string(forKey: Self.askedKey) != version else { return false }
        defaults.set(version, forKey: Self.askedKey)
        return true
    }
}

/// Which plan cards are on screen now, by anchor, as they come and go (US-25 AC10, AC77), so a card that reports
/// appearing twice is still one card. The rating request asks only while one is, on My health, with the app
/// active; the once-a-session analytics event is kept apart from it.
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

    /// The ask may come: a plan card is on screen, My health is the shown tab and the app is active.
    func asks(on tab: RootView.Tab, scene: ScenePhase) -> Bool { tab == .health && scene == .active && self != .noPlan }
}

extension Bundle {
    /// "1.0", from the app's Info.plist.
    var appVersion: String { object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0" }
}
