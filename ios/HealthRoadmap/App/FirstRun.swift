import Foundation

/// What covers the tabs on a first run (US-25 AC10, US-54; iPhone survey S9): one named state,
/// changed only by `transition`, which names the effect RootView runs. Decided once at launch,
/// so the cover stays until the person finishes even as answers fill the record. Finishing
/// runs once: a second finish, from any source, does nothing (S9). FirstRunTests has the table.
enum Cover: Equatable {
    /// Before launch has read the keys: nothing covers the tabs yet.
    case deciding
    case welcome
    case questions(Run)
    /// No cover: the tabs.
    case none

    /// Why the questions run. `onlyMissing`: after "I already use Health Roadmap", only what the
    /// cloud record lacks (Codex re-check R1). `afterErase`: after "Delete all my data", the record
    /// keeps the units the erase kept, so the phone's region never overrides them (Codex R1).
    enum Run: Equatable { case fresh, onlyMissing, afterErase }

    /// The keys as launch read them, once (FirstRunKeys.launch).
    struct Launch: Equatable {
        var welcomed = false
        var onboarded = false
        /// Not finished, with a record that lacks sex, birth year or height, or a run already begun;
        /// nil when the record could not be read at launch (S42).
        var needsQuestions: Bool? = false
        /// The record was erased on another device since its count was taken (US-54 AC7).
        var erasedElsewhere = false
        var run = Run.fresh
    }

    enum Event: Equatable {
        case launched(Launch)
        /// The welcome screen's Start; `needs`: the record needs the questions, nil while it is unread.
        case started(needs: Bool?)
        /// The welcome screen connected a cloud that holds the person's record.
        case connected(needs: Bool?)
        /// The questions ended, or there was nothing to ask them with.
        case finished
        /// "Delete all my data", here or on another device.
        case erased
    }

    enum Effect: Equatable {
        /// The questions are done: count the record, the tour starts (RootView.finished).
        case finish
        /// The questions come back after an erase, not the welcome screen (US-54 AC7): the
        /// person is already in, and a connected cloud stays connected.
        case startOver
    }

    /// The welcome screen or the questions are on screen.
    var shown: Bool {
        switch self {
        case .welcome, .questions: true
        case .deciding, .none: false
        }
    }

    static func transition(_ cover: Cover, _ event: Event) -> (Cover, Effect?) {
        switch cover {
        case .deciding:
            switch event {
            // A launch mid-questions resumes them (AC7); a skipped user lands in needsQuestions.
            case .launched(let l) where l.welcomed && l.onboarded && l.erasedElsewhere: return (.questions(.afterErase), .startOver)
            case .launched(let l) where !l.welcomed: return (.welcome, nil)
            // Past the welcome screen with a full record but never finished (an unread Start, or
            // before S34): it finishes now, so its saves count (S34, S42). Unread: decide next launch.
            case .launched(let l) where l.needsQuestions == false && !l.onboarded: return (.none, .finish)
            case .launched(let l): return (l.needsQuestions == true ? .questions(l.run) : .none, nil)
            case .started, .connected, .finished, .erased: return (cover, nil)
            }
        case .welcome:
            switch event {
            // An unread record is not a full one: the cover closes unfinished, so `onboarded` stays
            // false and the next launch decides again (S42). The questions would finish at once.
            case .started(nil), .connected(nil): return (.none, nil)
            // A record that needs nothing finishes here, so its saves count toward the backup offer (S34).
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
            // A late or second finish never finishes again (S9).
            case .launched, .started, .connected, .finished: return (cover, nil)
            }
        }
    }

    /// A drawn copy still belongs to the cloud whose count we took before Disconnect (S71).
    static func erasedElsewhere(connection: CloudConnection, open: Bool, countedSource: String,
                                countedEpoch: Int, epoch: Int?, profile: MyData.Profile) -> Bool {
        if (connection.provider?.rawValue ?? "") != countedSource {
            guard open, case .phone(_, let copiedFrom) = connection, copiedFrom?.rawValue == countedSource else { return false }
        }
        return OnboardingSteps.erasedSince(countedEpoch, epoch: epoch, profile: profile)
    }

    /// What a record change asks of RootView (S48).
    enum RecordChange: Equatable {
        /// Raise the questions: send `.erased`.
        case erase
        /// Close the backup prompt or Sync sheet first; its onDismiss asks again.
        case closeOffer
        /// Take the count of a record not yet counted (RootView.takeCount).
        case takeCount
        /// The questions wait: another sheet is up, and its close asks again (S16, S65).
        case waitForSheets
    }

    /// Only over the bare tabs, with no hold from this phone's own erase. An erase from elsewhere
    /// closes the backup offer's sheet first; with any other sheet up (`sheetUp`) it waits, so the
    /// cover never presents under a sheet (S48, S65). Each sheet's close works the erase out
    /// again before taking the count of a newly drawn record. `uncounted`: the record shown is one
    /// the phone has not counted yet.
    static func onRecordChange(cover: Cover, offer: Offer, holding: Bool, sheetUp: Bool, erasedElsewhere: Bool, uncounted: Bool) -> RecordChange? {
        guard cover == .none, !holding else { return nil }
        if erasedElsewhere { return offer.up ? .closeOffer : sheetUp ? .waitForSheets : .erase }
        return uncounted ? .takeCount : nil
    }
}

/// The backup offer after the person's third save (US-57 AC8; iPhone survey S16): idle, the
/// one wait before it (`ask` counts the asks, so a newer ask restarts the wait), the prompt on
/// screen (`backUp`: its Back up was tapped), or Sync open after it. Idle keeps the asks so far,
/// so a wait that ends and an ask in the same pass still give the wait a new id; the count starts
/// again only after the prompt was offered, when it is spent and no wait offers anything. Back up opens Sync only once
/// the prompt has gone, so two sheets never overlap. The wait lets the sheet that saved, or the
/// tip that closed, go first; an ask while the offer is up asks for nothing, since the prompt is
/// then spent.
enum Offer: Hashable {
    case idle(asks: Int)
    case waiting(ask: Int)
    case offering(backUp: Bool)
    case sync

    enum Event: Hashable {
        /// A save, a closed sheet or the tour's end asks for the offer: the wait starts again.
        case asked
        /// The wait ran out without the offer (it was not due, or not at a quiet moment).
        case waited
        /// The offer is due at a quiet moment (RootView.offerCloud's guards passed).
        case due
        case backUpTapped
        case promptClosed
        case syncClosed
    }

    /// The prompt is on screen: not once Back up has closed it.
    var prompting: Bool { self == .offering(backUp: false) }

    /// The prompt or Sync is up.
    var up: Bool {
        switch self {
        case .idle, .waiting: false
        case .offering, .sync: true
        }
    }

    /// The ask the wait under way belongs to; nil when nothing waits.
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

/// The first run's keys: settings, not health data. The same names as ever, so an update or a
/// downgrade decides as before. `persist` is the one writer of the cover's keys; the record's
/// erase count and source (`onboardedEpoch`, `onboardedSource`) stay with RootView.takeCount.
struct FirstRunKeys {
    var defaults: UserDefaults = .app

    /// Set once the welcome screen is done.
    var welcomed: Bool { defaults.bool(forKey: "welcomed") }
    /// Set once the new-user questions are done (US-54); never shown again after.
    var onboarded: Bool { defaults.bool(forKey: "onboarded") }

    /// A phone that has not finished the questions, with a record that lacks sex, birth year or
    /// height (`needsFlow`), or one that began them (quit at weight resumes there; review R2, AC7).
    /// OnboardingView sets `onboardingHealthAsked` when the first question screen is reached.
    /// nil while the record is unread (`needsFlow` nil): it cannot say (S42).
    func needsQuestions(needsFlow: Bool?) -> Bool? {
        needsFlow.map { !onboarded && (defaults.bool(forKey: "onboardingHealthAsked") || $0) }
    }

    func launch(needsFlow: Bool?, erasedElsewhere: Bool) -> Cover.Launch {
        let run: Cover.Run = defaults.bool(forKey: "onboardingOnlyMissing") ? .onlyMissing
            : defaults.bool(forKey: "onboardingAfterErase") ? .afterErase : .fresh
        return .init(welcomed: welcomed, onboarded: onboarded, needsQuestions: needsQuestions(needsFlow: needsFlow),
                     erasedElsewhere: erasedElsewhere, run: run)
    }

    /// Writes what a transition came to. Past the welcome screen it is done; a run writes why it
    /// runs, so a relaunch resumes it the same way. Finishing forgets the run (S9 fault 2); an erase
    /// starts it again. Only finish and startOver touch what OnboardingView also writes, and its
    /// last write lands before it calls finish.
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
        // Which questions Apple Health answered, by name (US-54 AC3b): forgotten with the run.
        defaults.set("", forKey: "onboardingFromHealth")
        if effect == .finish {
            defaults.set(false, forKey: "onboardingOnlyMissing")
            defaults.set(false, forKey: "onboardingAfterErase")
        }
    }
}
