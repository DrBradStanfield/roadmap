import SwiftUI
import UIKit
#if canImport(Clarity)
import Clarity
#endif

/// Mask the whole window before Clarity starts. Never unmask anything.
@MainActor
final class Analytics {
    /// Public Clarity mobile project id, not a secret (dashboard masking is set to Strict).
    static let clarityProjectId: String? = "z1kbjvj8u6"

    nonisolated static let uiTestingArgument = "--ui-testing"

    private let sdk: AnalyticsSDK
    private let projectId: String?
    private let testing: Bool
    enum Phase: Equatable { case waiting(early: [Event]), started }
    enum Step { case fired(Event), started }
    private var phase: Phase = .waiting(early: [])
    private var planSent = false
    nonisolated static let earlyLimit = 20

    nonisolated static func transition(_ phase: Phase, _ step: Step) -> Phase {
        switch (phase, step) {
        case (.waiting(let early), .fired(let event)): .waiting(early: Array((early + [event]).suffix(earlyLimit)))
        case (_, .started), (.started, _): .started
        }
    }

    init(sdk: AnalyticsSDK = ClarityAnalytics(), projectId: String? = Analytics.clarityProjectId,
         testing: Bool = Analytics.isTesting(environment: ProcessInfo.processInfo.environment, arguments: ProcessInfo.processInfo.arguments)) {
        self.sdk = sdk
        self.projectId = projectId
        self.testing = testing
    }

    @discardableResult
    func start(in window: UIWindow, on screen: Screen = .welcome) -> Bool {
        guard case .waiting(let early) = phase, let projectId, !projectId.isEmpty, !testing else { return false }
        sdk.mask(window)
        guard sdk.start(projectId: projectId) else { return false }
        phase = Self.transition(phase, .started)
        sdk.screen(screen.rawValue)
        early.forEach { sdk.event($0.rawValue) }
        return true
    }

    func screen(_ screen: Screen) {
        if case .started = phase { sdk.screen(screen.rawValue) }
    }

    /// Once per app open, across a change of engine.
    func planShown() {
        guard !planSent else { return }
        planSent = true
        event(.recordPlanShown)
    }

    func event(_ event: Event) {
        if case .started = phase { sdk.event(event.rawValue) } else { phase = Self.transition(phase, .fired(event)) }
    }

    /// Use fixed events only. Never send values, answers, counts, filenames or hashes.
    /// Never identify the metric, pill, guide, library page, test or edited field.
    enum Event: String, CaseIterable {
        case tourStarted = "Tour started"
        // A tip can close without a tap, including when its anchor is missing.
        case tourTipClosed1 = "Tour tip closed 1", tourTipClosed2 = "Tour tip closed 2", tourTipClosed3 = "Tour tip closed 3"
        case tourSkipped1 = "Tour skipped 1", tourSkipped2 = "Tour skipped 2", tourSkipped3 = "Tour skipped 3"
        case cloudPromptShown = "Cloud prompt shown", cloudPromptBackUp = "Cloud prompt back up", cloudPromptNotNow = "Cloud prompt not now"
        case guideSeen = "Guide seen", guideOpened = "Guide opened"
        case libraryPageOpened = "Library page opened"
        // Once per session.
        case recordPlanShown = "Record plan shown"
        // Includes answering the alcohol question from the plan card's Dismiss.
        case alcoholAnswered = "Alcohol answered"
        case chatEditProposed = "Chat edit proposed", chatEditSaved = "Chat edit saved"
        case healthRecordsAsked = "Health Records asked", healthRecordsImported = "Health Records imported"
        case medicineListImported = "Medicine list imported", medicinesReviewed = "Medicines reviewed and saved"
        case jumpPillTapped = "Jump pill tapped", bloodTestAdded = "Blood test added"
        case valueRemoved = "Value removed"
        case myHealthPulled = "My health refreshed by hand"
        // A newer engine took over with the app open. Never which.
        case engineChanged = "New engine without restart"
        // Once per pick. Save all means two or more files.
        case labSaveAll = "Lab save all", labSaveOne = "Lab save one"
        case labReviewShowAll = "Lab review show all", labReviewNotSavedOpened = "Lab review not saved opened", labReviewUntick = "Lab review untick"
        // Once per pick. Measure the first read from the pick.
        case labUploadKnownSkipped = "Lab upload known skipped", labUploadFirstReadUnder30s = "Lab upload first read under 30 s"
        case uploadLabsWeight = "Upload labs weight", uploadLabsCholesterol = "Upload labs cholesterol", uploadLabsBloodTests = "Upload labs blood tests"
        case inboxTurnedOn = "Inbox turned on", inboxFileRead = "Inbox file read", inboxResultsSaved = "Inbox results saved"

        /// The shared engine's name for an Inbox step.
        nonisolated static func inbox(_ name: String) -> Event? {
            switch name {
            case "inbox_enabled": .inboxTurnedOn
            case "inbox_read": .inboxFileRead
            case "inbox_saved": .inboxResultsSaved
            default: nil
            }
        }

        static func tip(_ step: TourStep, skipped: Bool) -> Event? {
            switch (step, skipped) {
            case (.snapshot, false): .tourTipClosed1
            case (.foundation, false): .tourTipClosed2
            case (.bloodTests, false): .tourTipClosed3
            case (.snapshot, true): .tourSkipped1
            case (.foundation, true): .tourSkipped2
            case (.bloodTests, true): .tourSkipped3
            default: nil
            }
        }
    }

    /// Fixed screen names only. Never include a value, metric name or library page title.
    enum Screen: String {
        case welcome = "Welcome", onboarding = "Onboarding", myHealth = "My health", chat = "Chat"
        case appleHealthMetric = "Apple Health metric"
        case library = "Library"
    }

    /// UI tests run without XCTestConfigurationFilePath. Check uiTestingArgument to keep them out of Clarity.
    nonisolated static func isTesting(environment: [String: String], arguments: [String]) -> Bool {
        environment["XCTestConfigurationFilePath"] != nil || arguments.contains(uiTestingArgument)
    }
}

@MainActor
protocol AnalyticsSDK {
    func mask(_ view: UIView)
    func start(projectId: String) -> Bool
    func screen(_ name: String)
    func event(_ name: String)
}

struct ClarityAnalytics: AnalyticsSDK {
    func mask(_ view: UIView) {
        #if canImport(Clarity)
        ClaritySDK.maskView(view)
        #endif
    }

    func start(projectId: String) -> Bool {
        #if canImport(Clarity)
        ClaritySDK.initialize(config: ClarityConfig(projectId: projectId))
        #else
        false
        #endif
    }

    func screen(_ name: String) {
        #if canImport(Clarity)
        _ = ClaritySDK.setCurrentScreenName(name)
        #endif
    }

    func event(_ name: String) {
        #if canImport(Clarity)
        _ = ClaritySDK.sendCustomEvent(value: name)
        #endif
    }
}

extension EnvironmentValues {
    @Entry var analytics: Analytics? = nil
}

extension View {
    /// Mask every TextField, TextEditor and SecureField individually.
    /// Clarity's parent mask does not guarantee input masking.
    func analyticsMasked() -> some View {
        #if canImport(Clarity)
        clarityMask()
        #else
        self
        #endif
    }
}

struct WindowReader: UIViewRepresentable {
    let found: (UIWindow) -> Void

    func makeUIView(context: Context) -> Probe { Probe(found: found) }
    func updateUIView(_ uiView: Probe, context: Context) {}

    final class Probe: UIView {
        let found: (UIWindow) -> Void

        init(found: @escaping (UIWindow) -> Void) {
            self.found = found
            super.init(frame: .zero)
            isHidden = true
            isUserInteractionEnabled = false
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            if let window { found(window) }
        }
    }
}
