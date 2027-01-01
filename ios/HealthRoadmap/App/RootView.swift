import StoreKit
import UIKit
import SwiftUI

struct RootView: View {
    @Environment(\.phoneWords) private var phoneWords
    enum Tab: Hashable { case health, chat }

    let engine: HealthEngine
    let store: RecordStore
    let sync: CloudSync
    let chat: ChatHistoryStore
    let analytics: Analytics
    let open: OpenWork
    /// Counts the relaunches given up: what the freeze refused is asked for again.
    let putBacks: Int
    @State private var tab = Tab.health
    @State private var reviewPrompt = ReviewPrompt()
    @State private var planCards = PlanCardsOnScreen()
    @State private var libraryPresence = LibraryPresence()
    @State private var cloudPrompt = CloudPrompt()
    @State private var tour = TourGuide()
    @State private var offer = Offer.idle(asks: 0)
    @State private var window: UIWindow?
    @Environment(\.requestReview) private var requestReview
    @Environment(\.scenePhase) private var scenePhase
    @Environment(ReminderScheduler.self) private var reminders
    @Environment(ReminderTaps.self) private var reminderTaps
    @Environment(AppleHealthSync.self) private var health: AppleHealthSync?
    @Environment(LiveHealth.self) private var live: LiveHealth?
    @Environment(DataEraser.self) private var eraser
    @Environment(Inbox.self) private var inbox: Inbox?
    /// Write first-run keys only through send.
    private let keys = FirstRunKeys()
    /// Erase count at the last finish or first count of this source.
    @AppStorage("onboardedEpoch") private var onboardedEpoch = 0
    /// "" for the phone’s own record, else the cloud provider. Never compare counts across sources.
    @AppStorage("onboardedSource") private var onboardedSource = ""
    @State private var cover = Cover.deciding

    var body: some View {
        TabView(selection: $tab) {
            NavigationStack { MyDataView(engine: engine, store: store, sync: sync, planCard: { event in
                planCards.send(event)
                if case .cardAppeared = event { analytics.planShown() }
            }).firmTopEdge() }
                .tabItem { Label("My health", systemImage: "heart.text.square") }
                .tag(Tab.health)
            ChatView(engine: engine, store: store, history: chat)
                .tabItem { Label(phoneWords.chat.chat, systemImage: "bubble.left.and.text.bubble.right") }
                .tag(Tab.chat)
        }
        .environment(libraryPresence)
        .sensoryFeedback(.selection, trigger: tab)
        // Re-check for a remote erase after sheets that do not report their close.
        .onChange(of: tab) { recordChanged(); offerCloud() }
        // Clarity starts only once the whole window is masked.
        .background(WindowReader {
            window = $0
            analytics.start(in: $0, on: screenName)
            tour.presenting = { [weak window = $0] in TourGuide.presenting(over: window) }
        })
        .background(TouchReader(open: open))
        .onChange(of: screenName, initial: true) { analytics.screen(screenName) }
        .environment(store)
        .environment(tour)
        .environment(\.analytics, analytics)
        .environment(open)
        .environment(\.figureEngine, engine)
        .environment(\.sheetClosed, SheetClosed(run: closed))
        .onAppear {
            open.seen()
            tour.analytics = analytics
            tour.ended = { send(.asked) }
            health?.analytics = analytics
            inbox?.analytics = analytics
            open.quiet = {
                if case .idle = offer, cover == .none, tab == .health { quiet && !tour.state.isRunning && !Self.typing(in: window) } else { false }
            }
        }
        // VoiceOver reads and scrolls without a touch the window sees.
        .onReceive(NotificationCenter.default.publisher(for: UIAccessibility.elementFocusedNotification)) { _ in open.touched() }
        .onDisappear {
            open.forget()
            tour.forget()
        }
        .sheet(isPresented: Binding(get: { offer.prompting }, set: { if !$0 { send(.promptClosed) } }), onDismiss: { send(.promptClosed); recordChanged() }) {
            CloudPromptView { send(.backUpTapped) }
                .onAppear {
                    // Mark the offer spent only once it is on screen.
                    cloudPrompt.shown()
                    analytics.event(.cloudPromptShown)
                }
        }
        .sheet(isPresented: Binding(get: { offer == .sync }, set: { if !$0 { send(.syncClosed) } }), onDismiss: recordChanged) { SyncView(sync: sync) }
        .task(id: store.ownSaves) {
            guard keys.onboarded, !cover.shown else { return cloudPrompt.ignoreSaves(upTo: store.ownSaves) }
            cloudPrompt.ownSaves(store.ownSaves)
            if cloudPrompt.endsTour { tour.send(.ended) }
            send(.asked)
        }
        .task(id: offer.waiting) {
            guard offer.waiting != nil else { return }
            if !cloudPrompt.isSpent {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled else { return }
                offerCloud()
            }
            send(.waited)
        }
        .fullScreenCover(isPresented: Binding(get: { cover.shown }, set: { _ in })) {
            firstRunCover
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color(.systemGroupedBackground), ignoresSafeAreaEdges: .all)
                // Tour tips wait until the cover is gone; a scroll during dismiss does nothing.
                .onAppear { tour.coverUp(true) }
                .onDisappear { tour.coverUp(false) }
        }
        .onAppear(perform: decideFirstRun)
        .onChange(of: eraser.startsOver) { send(.erased) }
        .onChange(of: eraser.holdLifts) { recordChanged() }
        .alert(EraseText.title, isPresented: Binding(get: { eraser.held != nil }, set: { if !$0 { eraser.seen() } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(eraser.held?.words ?? "")
        }
        // A change to the drawn erase epoch counts as a record switch for reminders.
        .onChange(of: shownRecord) { reminders.recordSourceChanged(); recordChanged() }
        .onChange(of: store.readable?.json) { reviewPrompt.recordChanged() }
        .task(id: store.readable?.json) { await reminders.refresh() }
        .onChange(of: scenePhase) {
            if scenePhase == .active { catchUp() }
        }
        .onChange(of: putBacks) { catchUp() }
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged).receive(on: RunLoop.main)) { _ in
            if scenePhase == .active { store.redraw() }
        }
        .onChange(of: reminderTaps.planRequests, initial: true) { if reminderTaps.planRequests > 0 { tab = .health } }
        .modifier(ReviewAsk(cards: planCards, tab: tab, scene: scenePhase) {
            // Never use up the ask while a sheet or tour is up.
            guard !offer.up, quiet, !tour.state.isRunning else { return }
            if reviewPrompt.planOpened() { requestReview() }
        })
    }

    @ViewBuilder private var firstRunCover: some View {
        switch cover {
        case .welcome:
            WelcomeView(sync: sync) {
                send(.started(needs: needsQuestions))
            } connected: {
                send(.connected(needs: needsQuestions))
            } regionUnits: {
                await store.regionUnits()
            }
        case .questions(let run):
            if let health {
                OnboardingView(store: store, health: health, onlyMissing: run == .onlyMissing, afterErase: run == .afterErase) { send(.finished) }
            } else {
                Color.clear.onAppear { send(.finished) }
            }
        case .deciding, .none:
            EmptyView()
        }
    }

    private var needsQuestions: Bool? { keys.needsQuestions(needsFlow: needsFlow) }

    /// nil while the record is unread. Leave onboarding unfinished for the next launch.
    private var needsFlow: Bool? { store.myData.map { OnboardingSteps.needsFlow($0.profile) } }

    private var screenName: Analytics.Screen {
        switch cover {
        case .welcome: .welcome
        case .questions: .onboarding
        // Fixed screen names only: never send which metric or library page is open.
        case .deciding, .none:
            if libraryPresence.pagesOpen > 0 { .library } else {
                switch tab { case .health: (live?.pagesOpen ?? 0) > 0 ? .appleHealthMetric : .myHealth; case .chat: .chat }
            }
        }
    }

    private var shownRecord: ShownRecord {
        ShownRecord(source: source, shownSession: sync.connection.shownSession, store: store)
    }

    private var source: String { sync.provider?.rawValue ?? "" }

    private var erasedElsewhere: Bool {
        guard let data = store.myData else { return false }
        return Cover.erasedElsewhere(connection: sync.connection, open: countable, countedSource: onboardedSource,
                                     countedEpoch: onboardedEpoch, epoch: data.eraseEpoch, profile: data.profile)
    }

    private func recordChanged() {
        followChatErase()
        let uncounted = source != onboardedSource && countable
        switch Cover.onRecordChange(cover: cover, offer: offer, holding: eraser.holdsRemoteErases,
                                    sheetUp: TourGuide.presenting(over: window), erasedElsewhere: erasedElsewhere, uncounted: uncounted) {
        case .erase?: send(.erased)
        case .closeOffer?: send(.promptClosed); send(.syncClosed)
        case .takeCount?: takeCount()
        case .waitForSheets?, nil: break
        }
    }

    /// A remote erase clears saved conversations too. A connect or switch only takes the count.
    /// Wait until this phone’s own erase and its message are finished.
    private func followChatErase() {
        guard !eraser.holdsRemoteErases else { return }
        // Use the account-scoped source. A nil source during a switch is never open.
        let (shown, source) = (shownRecord, store.source.recordSource)
        let copiedFrom = if case .phone(_, let from) = sync.connection { from?.rawValue } else { String?.none }
        Task { await chat.followErase(source: source ?? "", copiedFrom: copiedFrom, epoch: shown.epoch, open: shown.open && source != nil) }
    }

    /// Count only the source’s own drawn record, never a phone copy while connecting
    /// or the cloud record still shown after disconnecting.
    private var countable: Bool { shownRecord.open }

    private func takeCount() {
        guard countable, let data = store.myData else { return }
        (onboardedEpoch, onboardedSource) = (data.eraseEpoch ?? 0, source)
    }

    private func decideFirstRun() {
        var now = Transaction()
        now.disablesAnimations = true
        withTransaction(now) { send(.launched(keys.launch(needsFlow: needsFlow, erasedElsewhere: erasedElsewhere))) }
        followChatErase()
    }

    private func send(_ event: Cover.Event) {
        let (next, effect) = Cover.transition(cover, event)
        keys.persist(next, effect)
        cover = next
        if effect == .finish { finished() }
    }

    private func finished() {
        takeCount()
        tab = .health
        // Onboarding answers, including the last one, do not count as the person’s own saves.
        cloudPrompt.ignoreSaves(upTo: store.ownSaves)
        if tour.start() { analytics.event(.tourStarted) }
    }

    private func catchUp() {
        recordChanged()
        Task { await reminders.refresh() }
        store.redraw()
    }

    private static func typing(in view: UIView?) -> Bool {
        view.map { $0.isFirstResponder && $0 is UIKeyInput || $0.subviews.contains(where: typing) } ?? false
    }

    private var quiet: Bool { window?.rootViewController?.presentedViewController == nil }

    /// Sheets must report their close so a waiting remote erase can bring back the questions.
    private func closed(asksOffer: Bool) {
        recordChanged()
        if asksOffer { send(.asked) }
    }

    private func offerCloud() {
        guard !cover.shown, quiet, cloudPrompt.isDue(connected: sync.provider != nil) else { return }
        send(.due)
    }

    private func send(_ event: Offer.Event) {
        if event == .promptClosed, case .offering(let backUp) = offer {
            analytics.event(backUp ? .cloudPromptBackUp : .cloudPromptNotNow)
        }
        offer = Offer.transition(offer, event)
    }
}

extension View {
    /// iOS 26 leaves faint rows behind the clock and bar buttons without a hard edge.
    @ViewBuilder func firmTopEdge() -> some View {
        if #available(iOS 26, *) {
            scrollEdgeEffectStyle(.hard, for: .top)
        } else {
            self
        }
    }
}
