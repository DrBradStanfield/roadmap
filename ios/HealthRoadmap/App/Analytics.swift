import SwiftUI
import UIKit
#if canImport(Clarity)
import Clarity
#endif

/// Usage analytics (ios/architecture.md D9, amended 2026-10-22; US-25 AC19): Microsoft
/// Clarity's session replays, taps and rage taps, as the website has, with every screen
/// masked. The whole window is masked BEFORE Clarity starts, so every tab, sheet, cover
/// and alert in it is masked too. Text inputs are masked one by one as well
/// (`analyticsMasked()`), because Clarity's docs say a parent's mask does not force an
/// input's. Screen names are fixed words, never a title that could carry a value. Nothing
/// is ever unmasked; AnalyticsMaskingTests holds all of this. The dashboard's masking
/// mode is Strict as a second layer.
@MainActor
final class Analytics {
    /// The app's own Clarity project (a mobile project, not the website's; Brad created
    /// it 2026-10-22 with Strict masking). A public id, not a secret.
    static let clarityProjectId: String? = "z1kbjvj8u6"

    /// Launch argument the UI tests pass, so their sessions never reach Clarity.
    nonisolated static let uiTestingArgument = "--ui-testing"

    private let sdk: AnalyticsSDK
    private let projectId: String?
    private let testing: Bool
    /// Before Clarity starts, events wait in `early` (fixed words only, the newest
    /// `earlyLimit`), so a launch's own event is not lost to the start's timing (S44).
    /// They reach Clarity only once it starts; under the tests or without an id they never do.
    enum Phase: Equatable { case waiting(early: [Event]), started }
    enum Step { case fired(Event), started }
    private var phase: Phase = .waiting(early: [])
    nonisolated static let earlyLimit = 20

    /// The one way `phase` changes: a fired event waits (the newest `earlyLimit`) until Clarity starts.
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

    /// Masks `window`, then starts Clarity. Once; never under XCTest or the UI tests.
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

    /// Names the screen in fixed words (US-25 AC19). A no-op until started.
    func screen(_ screen: Screen) {
        if case .started = phase { sdk.screen(screen.rawValue) }
    }

    /// Sends one of the fixed events (US-57's usage signal); before Clarity starts, it waits.
    func event(_ event: Event) {
        if case .started = phase { sdk.event(event.rawValue) } else { phase = Self.transition(phase, .fired(event)) }
    }

    /// The only events Clarity ever gets (D9, Brad 2026-10-25): fixed words, never a value,
    /// a tile's name or a guide's. AnalyticsMaskingTests pins the list.
    enum Event: String, CaseIterable {
        case tourStarted = "Tour started"
        case tourTipClosed1 = "Tour tip closed 1", tourTipClosed2 = "Tour tip closed 2", tourTipClosed3 = "Tour tip closed 3"
        case tourSkipped1 = "Tour skipped 1", tourSkipped2 = "Tour skipped 2", tourSkipped3 = "Tour skipped 3"
        case cloudPromptShown = "Cloud prompt shown", cloudPromptBackUp = "Cloud prompt back up", cloudPromptNotNow = "Cloud prompt not now"
        /// A metric page's About section shown, or a medicine's guide opened from its info
        /// button (US-58); never which one.
        case guideSeen = "Guide seen", guideOpened = "Guide opened"
        /// A library page or question card opened, never which one (US-77).
        case libraryPageOpened = "Library page opened"
        /// US-77's usage signal: My health showed the record plan's cards, once a session. Nothing with it.
        case recordPlanShown = "Record plan shown"
        /// "Do you drink alcohol?" answered from the plan card's Dismiss (US-60); never the answer.
        case alcoholAnswered = "Alcohol answered"
        /// A chat reply showed an edit banner; a chat edit was written (US-67 AC6). Never a
        /// value or a field's name.
        case chatEditProposed = "Chat edit proposed", chatEditSaved = "Chat edit saved"
        /// US-72: Health showed its lab results sheet (HealthKit said it was needed), and a
        /// batch of lab results landed at least one row. Never a value, a test's name or a count.
        case healthRecordsAsked = "Health Records asked", healthRecordsImported = "Health Records imported"
        case medicineListImported = "Medicine list imported", medicinesReviewed = "Medicines reviewed and saved"
        /// US-73: one of My health's jump pills tapped, and a save from the Add blood test sheet.
        /// Never which pill, which test or a value.
        case jumpPillTapped = "Jump pill tapped", bloodTestAdded = "Blood test added"
        /// US-52 AC8b, AC8c: the one Save of an upload of two or more files, or of one file; once a
        /// pick. Never a count, a report's name or a value.
        case labSaveAll = "Lab save all", labSaveOne = "Lab save one"
        /// US-13 AC13: the review's Show all opened, its not-saved detail opened, and a value
        /// unticked. Never a value, a test's name or a count.
        case labReviewShowAll = "Lab review show all", labReviewNotSavedOpened = "Lab review not saved opened", labReviewUntick = "Lab review untick"
        /// US-12 AC30: an upload skipped a file already in the record, and its first file was read
        /// within 30 seconds of the pick. Once a pick; never a count, a name or a hash.
        case labUploadKnownSkipped = "Lab upload known skipped", labUploadFirstReadUnder30s = "Lab upload first read under 30 s"
        /// US-73 AC14: a heading's "Upload labs" pressed, naming the heading (`HealthTopic.uploadLabsEvent`). Never a value.
        case uploadLabsWeight = "Upload labs weight", uploadLabsCholesterol = "Upload labs cholesterol", uploadLabsBloodTests = "Upload labs blood tests"

        /// A tour tip closed (its Next or Done, a tap outside it, leaving it, its action, or no anchor) or skipped.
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

    /// The only screen names Clarity ever gets.
    enum Screen: String {
        case welcome = "Welcome", onboarding = "Onboarding", myHealth = "My health", chat = "Chat"
        /// A US-56 metric page: the screen only, never which metric or a value.
        case appleHealthMetric = "Apple Health metric"
        /// The Library tab and every library page, from any tab: one name, never which page (US-77).
        case library = "Library"
    }

    /// Under XCTest, or launched by the UI tests (a separate process without XCTest's variable).
    nonisolated static func isTesting(environment: [String: String], arguments: [String]) -> Bool {
        environment["XCTestConfigurationFilePath"] != nil || arguments.contains(uiTestingArgument)
    }
}

/// The calls the app makes, behind a protocol so the order is tested on a fake.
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
    /// The app's one Analytics, for views that send a fixed event (RootView sets it).
    @Entry var analytics: Analytics? = nil
}

extension View {
    /// Masks a text input for Clarity on its own (US-25 AC19). Every TextField,
    /// TextEditor and SecureField carries it; AnalyticsMaskingTests counts them.
    func analyticsMasked() -> some View {
        #if canImport(Clarity)
        clarityMask()
        #else
        self
        #endif
    }
}

/// Hands over the window a view lands in, once it has one: the window Clarity masks.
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
