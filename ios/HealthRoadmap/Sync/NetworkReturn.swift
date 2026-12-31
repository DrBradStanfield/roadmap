import Foundation
import Network

/// The network coming back, from NWPathMonitor (US-09 AC30): `onReturn` runs on the main actor
/// when the path is satisfied after it was not. The first report, at start, is never a return.
@MainActor
final class NetworkReturn {
    private let monitor = NWPathMonitor()
    private let onReturn: () -> Void
    private var satisfied: Bool?

    init(onReturn: @escaping () -> Void) {
        self.onReturn = onReturn
        monitor.pathUpdateHandler = { [weak self] path in
            let now = path.status == .satisfied
            Task { @MainActor in self?.report(now) }
        }
        monitor.start(queue: DispatchQueue(label: "health-roadmap.network-return"))
    }

    deinit { monitor.cancel() }

    nonisolated func stop() { monitor.cancel() }

    private func report(_ now: Bool) {
        let back = Self.isReturn(previous: satisfied, now: now)
        satisfied = now
        if back { onReturn() }
    }

    /// True when a path report is a return: satisfied after a report that was not.
    nonisolated static func isReturn(previous: Bool?, now: Bool) -> Bool { previous == false && now }
}

extension HealthEngine {
    /// The network came back: retry a failed save (US-09 AC30). An optional door: nil from an
    /// engine without it, and nothing is retried on this trigger.
    func cloudOnline() throws -> String? { try doorCloudOnline() }
}
