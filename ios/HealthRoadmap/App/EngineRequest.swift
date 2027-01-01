import Foundation

/// The one request for a newer engine (US-25 AC92).
enum EngineRequest: Equatable {
    case none
    /// Asked again each second until the moment is right. Until `pulled` a person is waiting for it.
    case waiting(pulled: ContinuousClock.Instant?)
    /// The last change was given up and no engine was to blame: the app stops asking by itself.
    case gaveUp

    enum Event {
        case pulled(until: ContinuousClock.Instant)
        /// Back after five minutes or more.
        case returned
        /// Back sooner, from another app or from under Control Centre.
        case cameBack
        /// A check nobody asked for. `staged`: it brought an engine the phone did not have.
        case checked(staged: Bool)
        /// No newer engine, or its change began.
        case settled
        case gaveUp
    }

    static func transition(_ request: EngineRequest, _ event: Event) -> EngineRequest {
        switch (request, event) {
        case (.waiting(let end?), .pulled(let until)): .waiting(pulled: max(end, until))
        case (_, .pulled(let until)): .waiting(pulled: until)
        case (.none, .returned), (.none, .checked), (.gaveUp, .returned), (.gaveUp, .checked(staged: true)): .waiting(pulled: nil)
        case (.gaveUp, .cameBack), (.waiting, .settled): .none
        case (_, .gaveUp): .gaveUp
        case (.waiting, .returned), (.waiting, .checked), (.waiting, .cameBack), (.gaveUp, .checked), (.gaveUp, .settled), (.none, .cameBack), (.none, .settled): request
        }
    }

    /// Nil while nobody asks.
    func asker(at now: ContinuousClock.Instant) -> EngineAsker? {
        guard case .waiting(let pulled) = self else { return nil }
        return pulled.map { now < $0 } == true ? .pull : .app
    }
}
