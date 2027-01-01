import SwiftUI
import UIKit
import UserNotifications

@main
struct HealthRoadmapApp: App {
    @State private var launch = Launch()
    /// Kept across a change of engine, which is not a new session.
    @State private var analytics = Analytics()

    var body: some Scene {
        WindowGroup { LaunchScreen(launch: launch, analytics: analytics) }
    }
}

struct LaunchScreen: View {
    let launch: Launch
    let analytics: Analytics
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        switch launch.state {
        case .building:
            LaunchView()
        case .ready(let parts), .relaunching(let parts):
            RootView(engine: parts.engine, store: parts.store, sync: parts.sync, chat: parts.chat,
                     analytics: analytics, open: parts.open, putBacks: launch.putBacks)
                .environment(\.phoneWords, parts.words)
                .environment(parts.reminders).environment(parts.reminderTaps).environment(parts.health).environment(parts.eraser).environment(parts.live).environment(parts.days).environment(parts.inbox)
                .modifier(SavesHealthDays(days: parts.days, sync: parts.sync))
                .modifier(ChecksInbox(inbox: parts.inbox, sync: parts.sync))
                .task { await parts.sync.start() }
                // Initial: the app may have come on screen while its parts were built.
                .onChange(of: scenePhase, initial: true) { _, phase in follow(phase, parts, launch) }
                .task(id: scenePhase) { await launch.stayCurrent(parts, in: scenePhase) }
                .onAppear {
                    parts.open.refresh = {
                        analytics.event(.myHealthPulled)
                        await launch.refresh(parts)
                    }
                }
                .onChange(of: launch.putBacks) {
                    follow(scenePhase, parts, launch)
                    Task { await parts.days.save() }
                }
                #if DEBUG
                .onAppear { LaunchClock.mark("app shown") }
                .defaultAppStorage(.app)
                .task { await DemoRecord.remoteEraseIfAsked(parts.store) }
                #endif
                .id(ObjectIdentifier(parts.engine))
                // Over every control for as long as the engine refuses work, so no tap is lost unseen.
                .accessibilityHidden(launch.state.relaunching)
                .overlay { if launch.state.relaunching { LaunchView() } }
                .onChange(of: launch.changes) { analytics.event(.engineChanged) }
        case .failed(let error):
            // No delete or disconnect here: both need the parts that failed to start (US-25 AC69).
            ContentUnavailableView {
                Label("The app could not start", systemImage: "exclamationmark.triangle")
            } description: {
                VStack(spacing: 8) {
                    Text(error.localizedDescription)
                    Text(EraseText.deleteTheApp)
                }
            }
            // Not initial: one try per return to the foreground, never a loop while in front (US-25 AC69).
            .onChange(of: scenePhase) { _, phase in if phase == .active { launch.foreground() } }
        }
    }
}

/// Builds the app's parts as the process starts, without holding the main thread
/// (US-25 AC21): the launch view shows until they are ready. Started from the app's
/// init, not a view, so a background launch (a Health delivery) builds them too.
/// A failed build is tried again when the app next comes to the foreground (US-25 AC69).
@MainActor
@Observable
final class Launch {
    private(set) var state = LaunchState<AppParts>.building
    /// The build now running or last run: a Health delivery awaits it.
    @ObservationIgnored private var building: Task<AppParts, Error>?
    @ObservationIgnored private(set) var request = EngineRequest.none
    /// Asks while `request` waits.
    @ObservationIgnored private var asking: Task<Void, Never>?
    @ObservationIgnored private var leftAt: Date?
    /// Relaunches given up, with the same parts open again.
    private(set) var putBacks = 0
    private(set) var changes = 0
    private let inFront: @MainActor () -> Bool
    private let build: @MainActor () async throws -> AppParts

    init(deliveries: HealthDeliveries = HealthDeliveries(), inFront: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState == .active },
         build: @escaping @MainActor () async throws -> AppParts) {
        self.inFront = inFront
        self.build = build
        start()
        deliveries.current = { [weak self] in try? await self?.building?.value.health }
    }

    convenience init() {
        #if DEBUG
        MainThreadWatchdog.start()
        LaunchClock.mark("app init")
        LiveHealthSeed.runIfAsked()
        #endif
        // Before the first scene, so its first notification is heard (US-25 AC88).
        SwitcherCover.shared.start()
        // TipKit before any view asks for a tip (US-57 AC10).
        TourSetup.configure()
        // A document's original copied for Quick Look never outlives the app's run (US-73 AC12).
        DocumentPage.sweep()
        // Before launch finishes, so a tap that starts the app still reaches My health.
        let reminderTaps = ReminderTaps()
        UNUserNotificationCenter.current().delegate = reminderTaps
        #if DEBUG
        // Unavailable, so observeAtLaunch and health.start() return at their first guard; or the
        // demo's Health Records, which observes nothing (DemoRecord.health, US-72 AC20).
        let health: HealthStoreClient = DemoRecord.isOn ? DemoRecord.health() : HealthKitClient()
        #else
        let health = HealthKitClient()
        #endif
        let deliveries = HealthDeliveries()
        self.init(deliveries: deliveries) { try await AppParts.build(reminderTaps: reminderTaps, health: health, deliveries: deliveries) }
        // Apple requires observer queries before launch finishes or a background wake can be missed.
        // A delivery waits for the app parts to finish building, including a retry.
        AppleHealthSync.observeAtLaunch(client: health) { await deliveries.current?() }
    }

    /// The app came to the foreground: after a failed build, build again.
    func foreground() { send(.foreground) }

    func left(at now: Date = .now) { leftAt = leftAt ?? now }

    /// Back on screen. After five minutes away the person is not in the middle of something, so a newer engine may run.
    func returned(at now: Date = .now) {
        guard let left = leftAt else { return }
        leftAt = nil
        ask(now.timeIntervalSince(left) >= 300 ? .returned : .cameBack)
    }

    /// A pull on My health: the cloud and Apple Health are read again, then the newest engine is asked for. Returns once
    /// both are read. The engine's check and any relaunch go on alone, so the list never waits for a download.
    func refresh(_ parts: AppParts, within limit: Duration = .seconds(30)) async {
        // The limit runs from the pull: the screen is never covered long after it, so an engine that arrives later waits.
        let end = ContinuousClock.now + limit
        Task {
            await parts.updater?.checkIfDue(asked: true)
            ask(.pulled(until: end))
        }
        async let cloud: Void = parts.sync.syncNow()
        async let health: Void = parts.health.refresh()
        async let cards: Void = parts.live.refresh(force: true)
        _ = await (cloud, health, cards)
    }

    /// The checks nobody asks for (US-25 AC93): now if one is due, then each time one falls due, for as long as the app
    /// stays in front. The view's task ends it when the phase changes. Every check asks for the newest engine.
    func stayCurrent(_ parts: AppParts, in phase: ScenePhase,
                     wait: (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) async {
        guard phase == .active, let updater = parts.updater else { return }
        while !Task.isCancelled {
            let interval = EngineRelease.checkInterval(minutes: await parts.engine.updateCheckMinutes())
            let found = await updater.checkIfDue(every: interval)
            guard !Task.isCancelled else { return }
            let staged = if case .staged = found { true } else { false }
            // Also when no check was due: the last one may have brought an engine just as the app left the screen.
            if parts.mayHaveNewer { ask(.checked(staged: staged)) }
            guard (try? await wait(updater.untilDue(every: interval))) != nil else { return }
        }
    }

    /// Runs the newest engine on the phone at the first moment that suits who asked, tried each second while the app is in
    /// front. `returned` starts the tries again.
    func ask(_ event: EngineRequest.Event) {
        request = .transition(request, event)
        guard request.asker(at: .now) != nil, leftAt == nil, asking == nil else { return }
        asking = Task { [weak self] in
            while self?.tryNewest() == true { try? await Task.sleep(for: .seconds(1)) }
            self?.asking = nil
        }
    }

    /// False once nobody asks, or the app has left the front.
    private func tryNewest() -> Bool {
        guard leftAt == nil else { return false }
        guard case .ready(let parts) = state, let asker = request.asker(at: .now) else {
            request = .transition(request, .settled)
            return false
        }
        // The facts come first: looking for an engine reads the disk.
        guard parts.facts.ready(for: asker) else { return true }
        guard parts.mayHaveNewer, !relaunch(for: asker) else {
            request = .transition(request, .settled)
            return false
        }
        return true
    }

    /// The readiness check, the freeze and the task a Health delivery waits for are one turn, so nothing gets in between.
    func relaunch(for asker: EngineAsker = .pull) -> Bool {
        guard case .ready(let old) = state, inFront(), old.facts.ready(for: asker), let updater = old.updater, !updater.running,
              updater.newer(than: old.version) != nil else { return false }
        old.engine.gate.freeze()
        send(.relaunch)
        let hold = BackgroundTask(name: "Change the engine")
        var left = false
        let task = Task { () throws -> AppParts in
            await old.relaunched(inFront: {
                left = !self.inFront()
                return !left
            }) ?? old
        }
        building = task
        Task {
            defer { hold.end() }
            guard let parts = try? await task.value else { return }
            send(.built(parts))
            guard parts.engine === old.engine else {
                old.open.forget()
                return changes += 1
            }
            putBacks += 1
            // An engine that was to blame is marked bad, so it is not the newer one any more.
            if updater.newer(than: old.version) != nil { ask(left ? .checked(staged: false) : .gaveUp) }
        }
        return true
    }

    private func send(_ event: LaunchState<AppParts>.Event) {
        let (next, build) = LaunchState<AppParts>.transition(state, event)
        state = next
        if build { start() }
    }

    /// Runs one build and lands its outcome in the state.
    private func start() {
        let task = Task { try await self.build() }
        building = task
        Task {
            do {
                send(.built(try await task.value))
            } catch {
                send(.failed(error))
            }
            #if DEBUG
            LaunchClock.mark("parts built")
            #endif
        }
    }
}

/// The launch's one state (US-25 AC69, AC92). A failure builds again at a return to the foreground, and built parts
/// are built again only by `relaunch`, which keeps the old ones until the new ones have drawn: never two builds at once.
/// Running the build twice is safe: the files' folder and the install's id are reused,
/// and the first record is made only when none exists (RecordFile.swift).
enum LaunchState<Parts> {
    case building
    case ready(Parts)
    /// These parts take no new work while others are built on a newer engine.
    case relaunching(Parts)
    case failed(Error)

    var relaunching: Bool { if case .relaunching = self { true } else { false } }

    enum Event {
        /// While relaunching: the new parts, or the old ones again.
        case built(Parts)
        case relaunch
        case failed(Error)
        case foreground
    }

    static func transition(_ state: LaunchState, _ event: Event) -> (LaunchState, build: Bool) {
        switch (state, event) {
        case (.building, .built(let parts)), (.relaunching, .built(let parts)): return (LaunchState.ready(parts), build: false)
        case (.building, .failed(let error)): return (LaunchState.failed(error), build: false)
        case (.ready(let parts), .relaunch): return (LaunchState.relaunching(parts), build: false)
        case (.failed, .foreground): return (LaunchState.building, build: true)
        default: return (state, build: false)
        }
    }
}

/// An app can become active during startup, so catch up on launch as well as return (US-25 AC11c). Ask iOS for background time to save before suspension.
/// Ask for the newest engine after a long time away (US-25 AC92) and refresh the storefront after Settings changes (US-61).
@MainActor
private func follow(_ phase: ScenePhase, _ parts: AppParts, _ launch: Launch) {
    switch phase {
    case .active:
        parts.open.seen()
        launch.returned()
        Task {
            await parts.sync.foreground()
            await parts.inbox.run(.auto)
        }
        Task { await parts.health.foreground() }
        Task { await parts.store.follow(storefront: await AppStoreCountry.current()) }
    case .background:
        launch.left()
        let task = BackgroundTask()
        Task {
            await parts.sync.background()
            task.end()
        }
    default:
        launch.left()
    }
}

/// iOS's few seconds to finish a save after the app leaves the screen. If they run
/// out first, iOS calls the expiration handler, which must end the task or iOS
/// kills the app. Nothing is lost then: the edit is on the phone, marked pending,
/// and the next open sends it. The erase's reminders cancel uses it too (US-25 AC16c).
@MainActor
final class BackgroundTask {
    private var id = UIBackgroundTaskIdentifier.invalid

    init(name: String = "Save the record") {
        id = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            // UIKit calls the expiration handler on the main thread.
            MainActor.assumeIsolated { self?.end() }
        }
    }

    func end() {
        guard id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}

/// The engine, the record and its sync, made once at launch and shared by every tab.
@MainActor
struct AppParts {
    let engine: HealthEngine
    let words: ResolvedWords
    let store: RecordStore
    let sync: CloudSync
    let reminders: ReminderScheduler
    let reminderTaps: ReminderTaps
    /// Apple Health in and out (ios/architecture.md D6). Started at launch, so its
    /// observers are in place when iOS wakes the app for new Health data.
    let health: AppleHealthSync
    /// Cache the latest readings for launch (US-56 AC2, AC15).
    /// Use the same autoupdating calendar for the store’s day anchor and the app’s days.
    let live: LiveHealth
    /// US-81: the live readings' days, saved to the person's own cloud once they say yes.
    let days: AppleHealthDays
    let inbox: Inbox
    /// The chat history file: Chat's list and the eraser's tombstones, one store.
    let chat: ChatHistoryStore
    let eraser: DataEraser
    /// Over-the-air engine updates (US-25 AC18); nil if their folder cannot be made.
    let updater: EngineUpdater?
    /// The running engine's version, and what a relaunch builds from again.
    let version: Int
    let files: LaunchFiles
    let outside: Outside
    let open = OpenWork()

    /// What takes time runs off the main thread, in this order: the files, the engine (its
    /// checks and load), then the phone's record, read and drawn once (US-25 AC21).
    static func build(reminderTaps: ReminderTaps, health: HealthStoreClient, deliveries: HealthDeliveries = HealthDeliveries()) async throws -> AppParts {
        // A background launch (a Health delivery) never tries a new engine.
        let foreground = UIApplication.shared.applicationState != .background
        let files = try await LaunchFiles.read()
        // The newest verified downloaded engine, or the bundled one (ios/architecture.md D3).
        var boot = files.boot
        boot.foreground = foreground
        let choice = try await boot.start()
        let engine = choice.engine
        // The last storefront StoreKit gave (US-61), so the first draw never waits on it.
        await engine.useStorefront(AppStoreCountry.saved())
        let store = try await RecordStore.open(folder: files.record, engine: engine, deviceId: files.deviceId)
        return AppParts(choice: choice, store: store, files: files,
                        outside: .live(reminderTaps: reminderTaps, health: health, deliveries: deliveries))
    }

    private static func readings(_ gate: PartsGate) -> LiveHealth {
        let calendar = Calendar.autoupdatingCurrent
        #if DEBUG
        if DemoRecord.isOn, !DemoRecord.keepsLiveHealth { return LiveHealth(store: NoLiveHealth(), calendar: calendar) }
        #endif
        return LiveHealth(store: LiveHealthKitStore(calendar: calendar), calendar: calendar, kept: try? LiveHealth.keptFile(), gate: gate)
    }

    /// What the parts are built on and a relaunch hands to the next ones.
    @MainActor
    struct Outside {
        let oauth: OAuthClient
        let center: NotificationScheduling
        let sender: LabReadSender
        let reminderTaps: ReminderTaps
        let health: HealthStoreClient
        let deliveries: HealthDeliveries
        var healthMemory = HealthSyncMemory()

        static func live(reminderTaps: ReminderTaps, health: HealthStoreClient, deliveries: HealthDeliveries) -> Outside {
            #if DEBUG
            let (oauth, center): (OAuthClient, NotificationScheduling) = DemoRecord.isOn
                ? (OAuthClient(tokens: DemoRecord.tokens), NoNotifications()) : (OAuthClient(), UNUserNotificationCenter.current())
            let sender = DemoInbox.isOn ? DemoInbox.sender : LabReadSender()
            #else
            let (oauth, center) = (OAuthClient(), UNUserNotificationCenter.current())
            let sender = LabReadSender()
            #endif
            return Outside(oauth: oauth, center: center, sender: sender, reminderTaps: reminderTaps, health: health, deliveries: deliveries)
        }
    }

    init(choice: EngineBoot.Choice, store: RecordStore, files: LaunchFiles, outside: Outside, updater: EngineUpdater? = nil) {
        engine = choice.engine
        words = choice.words
        version = choice.version ?? files.boot.bundled.facts.version
        self.store = store
        self.files = files
        self.outside = outside
        reminderTaps = outside.reminderTaps
        live = Self.readings(engine.gate)
        self.updater = updater ?? files.boot.folder.map { EngineUpdater(folder: $0, bundled: files.boot.bundled.facts) }
        let folder = files.record
        let (engine, store) = (engine, store)
        reminders = ReminderScheduler(center: outside.center, folder: folder, erasures: { store.erasures }, gate: engine.gate) { firstSeen in
            guard let json = store.readable?.json else { throw NoRecord() }
            return try await engine.reminders(recordJSON: json, now: .now, deviceId: store.deviceId, firstSeen: firstSeen)
        }
        sync = CloudSync(engine: engine, store: store, oauth: outside.oauth, reminders: reminders)
        let sync = self.sync
        // Before the first cloud open, which CloudSync's start asks for.
        inbox = Inbox(engine: engine, store: store, sender: outside.sender)
        health = AppleHealthSync(store: store, engine: engine, client: outside.health, memory: outside.healthMemory, live: live, deliveries: outside.deliveries) { await sync.syncNow() }
        let days = AppleHealthDays(store: store, sync: sync, live: live, door: engine)
        self.days = days
        health.afterDelivery = { await days.save() }
        health.start()
        chat = ChatHistoryStore(engine: engine, folder: folder, deviceId: store.deviceId)
        eraser = DataEraser(store: store, sync: sync, chat: chat, reminders: reminders, health: health, live: live)
    }
}

/// No record to read reminders from: a failed read, so ReminderScheduler schedules none.
private struct NoRecord: Error {}

/// The launch's file reads, off the main thread: the bundled engine's source and the
/// downloaded engines' folder, the record's folder and this install's id.
struct LaunchFiles: Sendable {
    let boot: EngineBoot
    let record: URL
    let deviceId: String

    @concurrent
    static func read() async throws -> LaunchFiles {
        LaunchSweep.run()
        #if DEBUG
        let record = try DemoRecord.recordFolder()
        try DemoRecord.writeUnreadable(in: record)
        try DemoRecord.writeSample(in: record)
        try DemoInbox.prepare(in: record)
        // A demo record runs the bundled engine only: the phone's downloaded engines and their watermark stay as they are.
        let engineFolder = DemoRecord.isOn ? nil : try? EngineFolder.live()
        #else
        let record = try RecordStore.appFolder()
        let engineFolder = try? EngineFolder.live()
        #endif
        RecordStore.sweepStaged(in: record)
        return LaunchFiles(boot: EngineBoot(folder: engineFolder, bundled: try BundledEngine(), foreground: true), record: record, deviceId: try RecordStore.deviceId(in: record))
    }
}

/// Match the launch screen and My health backgrounds to avoid a flash during startup (US-25 AC21b).
struct LaunchView: View {
    var body: some View {
        Color(.systemGroupedBackground)
            .ignoresSafeArea()
            .accessibilityElement()
            .accessibilityLabel("Loading")
            #if DEBUG
            .onAppear { LaunchClock.mark("launch view shown") }
            #endif
    }
}
