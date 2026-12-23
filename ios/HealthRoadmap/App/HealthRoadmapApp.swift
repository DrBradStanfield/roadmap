import SwiftUI
import UIKit
import UserNotifications

@main
struct HealthRoadmapApp: App {
    @State private var launch = Launch()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            switch launch.state {
            case .building:
                LaunchView()
            case .ready(let parts):
                RootView(engine: parts.engine, store: parts.store, sync: parts.sync, chat: parts.chat)
                    .environment(parts.reminders).environment(parts.reminderTaps).environment(parts.health).environment(parts.eraser).environment(parts.live).environment(parts.days).environment(parts.inbox)
                    .modifier(SavesHealthDays(days: parts.days, sync: parts.sync))
                    .modifier(ChecksInbox(inbox: parts.inbox, sync: parts.sync))
                    .task { await parts.sync.start() }
                    // Initial: the app may have come on screen while its parts were built.
                    .onChange(of: scenePhase, initial: true) { _, phase in follow(phase, parts) }
                    #if DEBUG
                    .onAppear { LaunchClock.mark("app shown") }
                    .defaultAppStorage(.app)
                    .task { await DemoRecord.remoteEraseIfAsked(parts.store) }
                    #endif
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
    /// What builds the parts: `AppParts.build` in the app, a stand-in in tests.
    private let build: @MainActor () async throws -> AppParts

    init(build: @escaping @MainActor () async throws -> AppParts) {
        self.build = build
        start()
    }

    convenience init() {
        #if DEBUG
        MainThreadWatchdog.start()
        LaunchClock.mark("app init")
        LiveHealthSeed.runIfAsked()
        #endif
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
        self.init { try await AppParts.build(reminderTaps: reminderTaps, health: health) }
        // Now, in the app's init, which runs as the process starts: Apple wants Health's
        // observer queries in place before launch finishes, or a background wake for new
        // Health data can be missed. The parts are still being built, so a delivery
        // awaits them, or their retry, before it refreshes (adversary R1).
        AppleHealthSync.observeAtLaunch(client: health) { [self] in try? await building?.value.health }
    }

    /// The app came to the foreground: after a failed build, build again.
    func foreground() { send(.foreground) }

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

/// The launch's one state (US-25 AC69). Only a failure builds again, at a return to the
/// foreground: never a second build while one runs, never a rebuild of built parts.
/// Running the build twice is safe: the files' folder and the install's id are reused,
/// and the first record is made only when none exists (RecordFile.swift).
enum LaunchState<Parts> {
    case building
    case ready(Parts)
    case failed(Error)

    enum Event {
        case built(Parts)
        case failed(Error)
        case foreground
    }

    /// The next state, and whether it starts a build.
    static func transition(_ state: LaunchState, _ event: Event) -> (LaunchState, build: Bool) {
        switch (state, event) {
        case (.building, .built(let parts)): return (LaunchState.ready(parts), build: false)
        case (.building, .failed(let error)): return (LaunchState.failed(error), build: false)
        case (.failed, .foreground): return (LaunchState.building, build: true)
        default: return (state, build: false)
        }
    }
}

/// Cloud sync follows the app on and off the screen (US-25 AC11c): it re-reads on
/// return, and saves what waits before iOS suspends the app, asking iOS for the
/// few seconds that save needs. Coming on screen (launch included, so the app is
/// caught up if it became active while its parts were built) also reads what is new
/// in Apple Health and looks for a newer engine, at most once in 6 hours (US-25 AC18),
/// and asks StoreKit for the storefront, which changes only in Settings (US-61).
@MainActor
private func follow(_ phase: ScenePhase, _ parts: AppParts) {
    switch phase {
    case .active:
        Task {
            await parts.sync.foreground()
            await parts.inbox.run(.auto)
        }
        Task { await parts.health.foreground() }
        Task { await parts.updater?.checkIfDue() }
        Task { await parts.store.follow(storefront: await AppStoreCountry.current()) }
    case .background:
        let task = BackgroundTask()
        Task {
            await parts.sync.background()
            task.end()
        }
    default:
        break
    }
}

/// iOS's few seconds to finish a save after the app leaves the screen. If they run
/// out first, iOS calls the expiration handler, which must end the task or iOS
/// kills the app. Nothing is lost then: the edit is on the phone, marked pending,
/// and the next open sends it (review A7). The erase's reminders cancel uses it too (US-25 AC16c).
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
    let store: RecordStore
    let sync: CloudSync
    let reminders: ReminderScheduler
    let reminderTaps: ReminderTaps
    /// Apple Health in and out (ios/architecture.md D6). Started at launch, so its
    /// observers are in place when iOS wakes the app for new Health data.
    let health: AppleHealthSync
    /// US-56: heart rate, resting heart rate, sleep, VO2 max and steps, read from Health, the cards'
    /// last readings kept on this iPhone so they draw at launch (AC2, AC15).
    /// One calendar, following the phone's zone, for the store's day anchor and the app's days (adversary R2).
    let live: LiveHealth = {
        let calendar = Calendar.autoupdatingCurrent
        #if DEBUG
        if DemoRecord.isOn, !DemoRecord.keepsLiveHealth { return LiveHealth(store: NoLiveHealth(), calendar: calendar) }
        #endif
        return LiveHealth(store: LiveHealthKitStore(calendar: calendar), calendar: calendar, kept: try? LiveHealth.keptFile())
    }()
    /// US-81: the live readings' days, saved to the person's own cloud once they say yes.
    let days: AppleHealthDays
    let inbox: Inbox
    /// The chat history file: Chat's list and the eraser's tombstones, one store.
    let chat: ChatHistoryStore
    let eraser: DataEraser
    /// Over-the-air engine updates (US-25 AC18); nil if their folder cannot be made.
    let updater: EngineUpdater?

    /// What takes time runs off the main thread, in this order: the files, the engine (its
    /// checks and load), then the phone's record, read and drawn once (US-25 AC21).
    static func build(reminderTaps: ReminderTaps, health: HealthStoreClient) async throws -> AppParts {
        // A background launch (a Health delivery) never tries a new engine.
        let foreground = UIApplication.shared.applicationState != .background
        let files = try await LaunchFiles.read()
        // The newest verified downloaded engine, or the bundled one (ios/architecture.md D3).
        let engine = try await EngineBoot(folder: files.engineFolder, bundled: files.bundled, foreground: foreground).start().engine
        // The last storefront StoreKit gave (US-61), so the first draw never waits on it.
        await engine.useStorefront(AppStoreCountry.saved())
        let store = try await RecordStore.open(folder: files.record, engine: engine, deviceId: files.deviceId)
        return AppParts(engine: engine, store: store, files: files, reminderTaps: reminderTaps, health: health)
    }

    private init(engine: HealthEngine, store: RecordStore, files: LaunchFiles, reminderTaps: ReminderTaps, health client: HealthStoreClient) {
        self.engine = engine
        self.store = store
        self.reminderTaps = reminderTaps
        updater = files.engineFolder.map { EngineUpdater(folder: $0, bundled: files.bundled.facts) }
        let folder = files.record
        #if DEBUG
        let (oauth, center): (OAuthClient, NotificationScheduling) = DemoRecord.isOn
            ? (OAuthClient(tokens: DemoRecord.tokens), NoNotifications()) : (OAuthClient(), UNUserNotificationCenter.current())
        let sender = DemoInbox.isOn ? DemoInbox.sender : LabReadSender()
        #else
        let (oauth, center) = (OAuthClient(), UNUserNotificationCenter.current())
        let sender = LabReadSender()
        #endif
        let (engine, store) = (engine, store)
        reminders = ReminderScheduler(center: center, folder: folder, erasures: { store.erasures }) { firstSeen in
            guard let json = store.readable?.json else { throw NoRecord() }
            return try await engine.reminders(recordJSON: json, now: .now, deviceId: store.deviceId, firstSeen: firstSeen)
        }
        sync = CloudSync(engine: engine, store: store, oauth: oauth, reminders: reminders)
        let sync = self.sync
        // Before the first cloud open, which CloudSync's start asks for.
        inbox = Inbox(engine: engine, store: store, sender: sender)
        health = AppleHealthSync(store: store, engine: engine, client: client, live: live) { await sync.syncNow() }
        let days = AppleHealthDays(store: store, sync: sync, live: live, door: engine)
        self.days = days
        health.afterDelivery = { await days.save() }
        health.start()
        chat = ChatHistoryStore(engine: engine, folder: folder, deviceId: store.deviceId)
        eraser = DataEraser(store: store, sync: sync, chat: chat, reminders: reminders, health: health, live: live)
    }
}

/// No record to read reminders from (lead S52): a failed read, so ReminderScheduler schedules none.
private struct NoRecord: Error {}

/// The launch's file reads, off the main thread: the bundled engine's source, the
/// downloaded engines' folder, the record's folder and this install's id.
private struct LaunchFiles: Sendable {
    let bundled: BundledEngine
    let engineFolder: EngineFolder?
    let record: URL
    let deviceId: String

    @concurrent
    static func read() async throws -> LaunchFiles {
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
        return LaunchFiles(bundled: try BundledEngine(), engineFolder: engineFolder, record: record, deviceId: try RecordStore.deviceId(in: record))
    }
}

/// What shows while the parts are built (about 100 ms on an iPhone 15 Pro Max): My health's
/// plain background, also the system launch screen's colour (`LaunchBackground`), so
/// nothing changes on screen until My health appears (US-25 AC21b, Brad 2026-10-26).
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
