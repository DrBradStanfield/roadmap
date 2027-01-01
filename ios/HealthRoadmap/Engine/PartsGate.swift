import Foundation
import os

/// One launch's engine and the parts built on it. Frozen can open again. Retired is final.
enum PartsLife: CaseIterable, Sendable {
    case open, frozen, retired

    enum Event: CaseIterable, Sendable { case freeze, lift, retire }

    /// `idle`: no admitted work is still running.
    static func transition(_ life: PartsLife, _ event: Event, idle: Bool) -> PartsLife {
        switch (life, event) {
        case (.open, .freeze): .frozen
        case (.frozen, .lift): .open
        case (.frozen, .retire) where idle: .retired
        default: life
        }
    }
}

/// The one place that refuses. Work takes a ticket as it is asked for and carries it to its end, so a freeze
/// lets it finish: a call into the engine or a part passes while frozen only from work that holds one.
/// A detached task and the engine's own queue lose the ticket, so they carry one themselves.
final class PartsGate: Sendable {
    struct Ticket: Hashable, Sendable {
        fileprivate let id = UUID()
    }

    enum Work: Sendable {
        case new
        /// Asked for by work already under way, such as the token a session being closed needs. A freeze lets it in.
        case serving
    }

    struct Closed: LocalizedError {
        var errorDescription: String? { "Something went wrong inside the app." }
    }

    private struct State {
        var life = PartsLife.open
        var running: Set<Ticket> = []
        var stops: [@Sendable () -> Void] = []

        func passes(_ held: Ticket?) -> Bool {
            life == .open || (life == .frozen && held.map(running.contains) == true)
        }
    }

    @TaskLocal private static var held: Ticket?
    private let state = OSAllocatedUnfairLock(initialState: State())

    var retired: Bool { state.withLock { $0.life == .retired } }
    var idle: Bool { state.withLock { $0.running.isEmpty } }

    /// Freeze on the main thread, in the same turn as the check that nothing is in progress.
    func freeze() { send(.freeze) }
    func lift() { send(.lift) }

    /// False, and nothing changes, unless frozen with no admitted work running. Only `HealthEngine.retire` calls it.
    func retire() -> Bool {
        guard send(.retire) == .retired else { return false }
        let stops = state.withLock { state in
            defer { state.stops = [] }
            return state.stops
        }
        for stop in stops { stop() }
        return true
    }

    /// What listens to iOS stops then: a notification observer or the network monitor. Runs on the engine's queue.
    func atRetirement(_ stop: @escaping @Sendable () -> Void) {
        state.withLock { $0.stops.append(stop) }
    }

    @discardableResult
    private func send(_ event: PartsLife.Event) -> PartsLife {
        state.withLock { state in
            state.life = PartsLife.transition(state.life, event, idle: state.running.isEmpty)
            return state.life
        }
    }

    func check() throws {
        let held = Self.held
        guard state.withLock({ $0.passes(held) }) else { throw Closed() }
    }

    /// Nil refuses. End every ticket: `carry` does.
    func admit(_ work: Work = .new) -> Ticket? {
        let held = Self.held
        return state.withLock { state in
            guard state.passes(held) || (work == .serving && state.life == .frozen) else { return nil }
            let ticket = Ticket()
            state.running.insert(ticket)
            return ticket
        }
    }

    func end(_ ticket: Ticket) {
        _ = state.withLock { $0.running.remove(ticket) }
    }

    /// Runs `body` under `ticket`, then ends it. With none, the engine refuses each call `body` makes once frozen.
    nonisolated(nonsending) func carry<T>(_ ticket: Ticket?, _ body: nonisolated(nonsending) () async throws -> T) async rethrows -> T {
        defer { if let ticket { end(ticket) } }
        return try await Self.$held.withValue(ticket ?? Self.held, operation: body)
    }

    nonisolated(nonsending) func run<T>(_ work: Work = .new, _ body: nonisolated(nonsending) () async throws -> T) async throws -> T {
        guard let ticket = admit(work) else { throw Closed() }
        return try await carry(ticket, body)
    }

    /// True once no admitted work runs; false at `deadline`, or if the caller was cancelled first.
    func drained(by deadline: ContinuousClock.Instant) async -> Bool {
        while !idle {
            guard ContinuousClock.now < deadline, (try? await Task.sleep(for: .milliseconds(20))) != nil else { return idle }
        }
        return true
    }
}
