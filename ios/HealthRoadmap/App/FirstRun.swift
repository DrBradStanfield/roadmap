import Foundation

enum Cover: Equatable {
    /// Nothing covers the tabs until launch reads the keys.
    case deciding
    case welcome
    case questions(Run)
    case none

    /// `onlyMissing` asks only what the cloud record lacks.
    /// With `afterErase`, the phone's region must never override the units the erase kept,
    /// and the questions leave out the Apple Health page (US-72 AC10a).
    enum Run: Equatable { case fresh, onlyMissing, afterErase }

    struct Launch: Equatable {
        var welcomed = false
        var onboarded = false
        /// nil when the record could not be read at launch.
        var needsQuestions: Bool? = false
        /// Erased on another device since the last count.
        var erasedElsewhere = false
        var run = Run.fresh
    }

    enum Event: Equatable {
        case launched(Launch)
        /// `needs` is nil while the record is unread.
        case started(needs: Bool?)
        case connected(needs: Bool?)
        case finished
        case erased
    }

    enum Effect: Equatable {
        case finish
        case startOver
    }

    var shown: Bool {
        switch self {
        case .welcome, .questions: true
        case .deciding, .none: false
        }
    }

    /// Decide once at launch so filling the record doesn't close the questions early.
    static func transition(_ cover: Cover, _ event: Event) -> (Cover, Effect?) {
        switch cover {
        case .deciding:
            switch event {
            case .launched(let l) where l.welcomed && l.onboarded && l.erasedElsewhere: return (.questions(.afterErase), .startOver)
            case .launched(let l) where !l.welcomed: return (.welcome, nil)
            case .launched(let l) where l.needsQuestions == false && !l.onboarded: return (.none, .finish)
            case .launched(let l): return (l.needsQuestions == true ? .questions(l.run) : .none, nil)
            case .started, .connected, .finished, .erased: return (cover, nil)
            }
        case .welcome:
            switch event {
            // An unread record must stay unfinished so the next launch decides again.
            case .started(nil), .connected(nil): return (.none, nil)
            case .started(let needs?): return needs ? (.questions(.fresh), nil) : (.none, .finish)
            case .connected(let needs?): return needs ? (.questions(.onlyMissing), nil) : (.none, .finish)
            case .launched, .finished, .erased: return (cover, nil)
            }
        case .questions:
            switch event {
            case .finished: return (.none, .finish)
            case .launched, .started, .connected, .erased: return (cover, nil)
            }
        case .none:
            switch event {
            case .erased: return (.questions(.afterErase), .startOver)
            case .launched, .started, .connected, .finished: return (cover, nil)
            }
        }
    }

    /// A drawn copy still belongs to the cloud whose count we took before Disconnect.
    static func erasedElsewhere(connection: CloudConnection, open: Bool, countedSource: String,
                                countedEpoch: Int, epoch: Int?, profile: MyData.Profile) -> Bool {
        if (connection.provider?.rawValue ?? "") != countedSource {
            guard open, case .phone(_, let copiedFrom) = connection, copiedFrom?.rawValue == countedSource else { return false }
        }
        return OnboardingSteps.erasedSince(countedEpoch, epoch: epoch, profile: profile)
    }

    enum RecordChange: Equatable {
        case erase
        case closeOffer
        case takeCount
        case waitForSheets
    }

    /// Recheck for an erase when a sheet closes, before taking a new count.
    /// The cover must never present under a sheet. `holding` is for this phone's own erase.
    static func onRecordChange(cover: Cover, offer: Offer, holding: Bool, sheetUp: Bool, erasedElsewhere: Bool, uncounted: Bool) -> RecordChange? {
        guard cover == .none, !holding else { return nil }
        if erasedElsewhere { return offer.up ? .closeOffer : sheetUp ? .waitForSheets : .erase }
        return uncounted ? .takeCount : nil
    }
}

/// Idle keeps the count so a new wait gets a new id even in the same pass.
/// After Back up is tapped, Sync must wait for the prompt to close so sheets never overlap.
enum Offer: Hashable {
    case idle(asks: Int)
    case waiting(ask: Int)
    case offering(backUp: Bool)
    case sync

    enum Event: Hashable {
        case asked
        case waited
        case due
        case backUpTapped
        case promptClosed
        case syncClosed
    }

    var prompting: Bool { self == .offering(backUp: false) }

    var up: Bool {
        switch self {
        case .idle, .waiting: false
        case .offering, .sync: true
        }
    }

    var waiting: Int? {
        if case .waiting(let ask) = self { ask } else { nil }
    }

    static func transition(_ offer: Offer, _ event: Event) -> Offer {
        switch (offer, event) {
        case (.idle(let asks), .asked): .waiting(ask: asks + 1)
        case (.waiting(let ask), .asked): .waiting(ask: ask + 1)
        case (.waiting(let ask), .waited): .idle(asks: ask)
        case (.idle, .due), (.waiting, .due): .offering(backUp: false)
        case (.offering, .backUpTapped): .offering(backUp: true)
        case (.offering(let backUp), .promptClosed): backUp ? .sync : .idle(asks: 0)
        case (.sync, .syncClosed): .idle(asks: 0)
        case (.idle, .waited), (.idle, .backUpTapped), (.idle, .promptClosed), (.idle, .syncClosed),
             (.waiting, .backUpTapped), (.waiting, .promptClosed), (.waiting, .syncClosed),
             (.offering, .asked), (.offering, .waited), (.offering, .due), (.offering, .syncClosed),
             (.sync, .asked), (.sync, .waited), (.sync, .due), (.sync, .backUpTapped), (.sync, .promptClosed):
            offer
        }
    }
}

/// Keep key names stable across updates and downgrades. `persist` is the sole writer of cover keys.
struct FirstRunKeys {
    var defaults: UserDefaults = .app

    var welcomed: Bool { defaults.bool(forKey: "welcomed") }
    var onboarded: Bool { defaults.bool(forKey: "onboarded") }

    /// `needsFlow` means sex, birth year or height is missing. Nil means unread.
    /// OnboardingView sets `onboardingHealthAsked` at the first question so a relaunch resumes the run.
    func needsQuestions(needsFlow: Bool?) -> Bool? {
        needsFlow.map { !onboarded && (defaults.bool(forKey: "onboardingHealthAsked") || $0) }
    }

    func launch(needsFlow: Bool?, erasedElsewhere: Bool) -> Cover.Launch {
        let run: Cover.Run = defaults.bool(forKey: "onboardingOnlyMissing") ? .onlyMissing
            : defaults.bool(forKey: "onboardingAfterErase") ? .afterErase : .fresh
        return .init(welcomed: welcomed, onboarded: onboarded, needsQuestions: needsQuestions(needsFlow: needsFlow),
                     erasedElsewhere: erasedElsewhere, run: run)
    }

    /// OnboardingView must finish writing its keys before calling finish.
    /// Only finish and startOver clear the list of questions Apple Health answered.
    func persist(_ cover: Cover, _ effect: Cover.Effect?) {
        switch cover {
        case .deciding, .welcome: break
        case .questions(let run):
            defaults.set(true, forKey: "welcomed")
            defaults.set(run == .onlyMissing, forKey: "onboardingOnlyMissing")
            defaults.set(run == .afterErase, forKey: "onboardingAfterErase")
        case .none: defaults.set(true, forKey: "welcomed")
        }
        guard let effect else { return }
        defaults.set(effect == .finish, forKey: "onboarded")
        defaults.set(false, forKey: "onboardingHealthAsked")
        defaults.set("", forKey: "onboardingFromHealth")
        if effect == .finish {
            defaults.set(false, forKey: "onboardingOnlyMissing")
            defaults.set(false, forKey: "onboardingAfterErase")
        }
    }
}
