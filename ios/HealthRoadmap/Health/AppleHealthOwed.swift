import Foundation

@MainActor
final class OwedPay {
    private let client: HealthStoreClient
    /// Use the same UserDefaults as AppleHealthSync.
    /// The owed list alone tracks pending deletes, even after reconnecting.
    private let memory: HealthSyncMemory
    private var paying: Task<Bool, Never>?

    init(client: HealthStoreClient, memory: HealthSyncMemory) {
        self.client = client
        self.memory = memory
    }

    /// Disconnect Apple Health first. Share one drain deadline across the whole erase.
    func deleteAll(deadline: ContinuousClock.Instant, drain: @escaping @MainActor (ContinuousClock.Instant) async -> Void,
                   settled: @escaping @MainActor () -> Void) async -> Bool {
        await drain(deadline)
        do {
            // First by the sync ids owed, so each id leaves only when its own sample went; then by source, for any never listed.
            let paid = await pay(erasing: deadline, drain: drain, settled: settled)
            let asked = try await client.deleteOwnSamples()
            // Clear unreadable owed data only after asking Health to delete every kind the app writes.
            guard memory.owedUnreadable else { return paid }
            guard asked.isSuperset(of: HealthDeletion.kinds) else { return false }
            memory.forgetUnreadableOwed()
            return paid
        } catch {
            return false
        }
    }

    /// Await the shared pay before refreshing or a slow delete can remove a rewritten sample.
    /// Pass the erase deadline for new ids. A running pay may have missed them.
    @discardableResult
    func pay(erasing deadline: ContinuousClock.Instant?, drain: @escaping @MainActor (ContinuousClock.Instant) async -> Void,
             settled: @escaping @MainActor () -> Void) async -> Bool {
        if let paying {
            let paid = await paying.value
            guard deadline != nil else { return paid }
            if let next = self.paying { return await next.value }
        }
        // Retry refused deletes on connect, foreground or unlock, never in a loop.
        guard client.isAvailable, !memory.owed.ids.isEmpty else { return true }
        let claim = Task {
            defer { paying = nil }
            await drain(deadline ?? .now + AppleHealthSync.drainBound)
            return await settle(memory.owed.ids, settled: settled)
        }
        paying = claim
        return await claim.value
    }

    /// A missing id counts as gone only if Health was asked about its kind.
    /// For an unknown kind, Health must have been asked about every kind.
    private func settle(_ owed: [String: Int64], settled: @MainActor () -> Void) async -> Bool {
        let done = try? await client.deleteSamples(syncIds: Array(owed.keys))
        let paid = done.map { done in
            owed.filter { id, _ in
                done.deleted.contains(id) || memory.kind(id).map(done.asked.contains) ?? done.asked.isSuperset(of: HealthDeletion.kinds)
            }
        } ?? [:]
        // Keep an id owed if a newer version was saved meanwhile.
        memory.paid(paid)
        settled()
        // Success covers only the ids and versions in this batch.
        return paid.count == owed.count
    }
}
