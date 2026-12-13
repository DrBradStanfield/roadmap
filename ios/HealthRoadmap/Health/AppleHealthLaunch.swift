import Foundation

/// Apple Health's observers at launch, apart from AppleHealthSync.swift so that file stays in its budget.
extension AppleHealthSync {
    /// Apple asks for HealthKit's observer queries and background delivery to be set up
    /// as the process starts, before `application(_:didFinishLaunchingWithOptions:)`
    /// returns: when iOS wakes the app for new Health data, a query registered later may
    /// miss that delivery (adversary R1). So the app's `Launch` calls this from its init,
    /// synchronously, while its parts are still being built off the main thread. A
    /// delivery then waits for the parts (`sync`) and refreshes; the handler returns, and
    /// HealthKit's completion is called, only after that refresh, or at once if the parts
    /// never come (nil: the launch failed).
    static func observeAtLaunch(client: HealthStoreClient, memory: HealthSyncMemory = HealthSyncMemory(),
                                sync: @escaping @MainActor () async -> AppleHealthSync?) {
        guard memory.connected, client.isAvailable else { return }
        client.observe(HealthKind.allCases) { await sync()?.refresh() }
    }
}
