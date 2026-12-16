import Foundation
import Observation

/// Both screens use the same lines. Only medicationListJson chooses their groups and order.
struct ProviderMedicine: Decodable, Equatable, Identifiable {
    struct Resource: Decodable, Equatable {
        let externalId: String
    }

    let row: Resource
    let displayName, directions, kind, providerStatus, date: String
    let note: String?
    var id: String { row.externalId }
}

enum ProviderMedicines: Equatable {
    case unavailable, empty, listed([Group], [Group])

    struct Group: Equatable, Identifiable {
        let lines: [ProviderMedicine]
        var id: String { lines.first?.id ?? "" }
    }

    static func read(_ json: String) throws -> Self {
        struct Answer: Decodable {
            let current, past: [[ProviderMedicine]]
        }
        let answer = try JSONDecoder().decode(Answer.self, from: Data(json.utf8))
        if answer.current.isEmpty && answer.past.isEmpty { return .empty }
        return .listed(answer.current.map(Group.init), answer.past.map(Group.init))
    }

    var lines: [ProviderMedicine] {
        guard case .listed(let current, let past) = self else { return [] }
        return (current + past).flatMap(\.lines)
    }
}

/// US-78 AC10. The optional doors read a snapshot and save a draft. There is no
/// transition door. Both clients replay medication-review-cases.json.
enum MedicationReview: Equatable {
    case empty
    case pending(Snapshot)
    case reviewing(Draft, Problem? = nil)
    case saving(Draft, String)
    case reloading(Draft, String)
    case failed(Draft, Failure)
    case saved(Snapshot)

    enum Problem: Equatable { case invalid(MedicationProblem) }
    enum Failure { case stale, save }
    enum Event {
        case refresh(Snapshot), open, back, erase, finish
        case reload(String), reloaded(String, Snapshot), reloadFailed(String)
        case edit(Int, Choice), save(String)
        case success(String, Snapshot), failure(String, Failure)
        case invalid(String, MedicationProblem)
    }

    struct Snapshot: Equatable {
        let target: AppleHealthSync.ClinicalTarget
        // Keep the complete offer, including the version keys and every original
        // answer. Re-encoding just the displayed fields would fail the stale check.
        let json: String
        let offers: [Offer]
    }

    struct Offer: Equatable {
        enum Kind: String, Decodable { case taking, stop }
        let kind: Kind
        let row: MyData.MedicineRow
        let drugs: [MyData.MedicineChoice]
        let records: [ProviderMedicine]
        let information: [String]
        let label: String?
        let dose: Double?
    }

    enum Choice: Equatable, Encodable {
        case untouched, chooseForm, keep, stop, dismiss
        case taking(String, Dose)

        enum Dose: Equatable {
            case unconfirmed, listed(Double), unknown
        }

        private enum CodingKeys: String, CodingKey { case kind, drug, dose }

        func encode(to encoder: Encoder) throws {
            var values = encoder.container(keyedBy: CodingKeys.self)
            let kind: String
            switch self {
            case .untouched: kind = "untouched"
            case .chooseForm: kind = "chooseForm"
            case .keep: kind = "keep"
            case .stop: kind = "stop"
            case .dismiss: kind = "dismiss"
            case .taking(let drug, let dose):
                kind = "taking"
                try values.encode(drug, forKey: .drug)
                switch dose {
                case .unconfirmed: try values.encode("unconfirmed", forKey: .dose)
                case .listed(let mg): try values.encode(mg, forKey: .dose)
                case .unknown: try values.encodeNil(forKey: .dose)
                }
            }
            try values.encode(kind, forKey: .kind)
        }
    }

    struct Draft: Equatable {
        let snapshot: Snapshot
        var choices: [Choice]

        func encoded() throws -> String {
            // The door returns a JSON object. Append choices without round-tripping
            // the provider's numbers through Foundation.
            guard snapshot.json.last == "}" else { throw MedicationFailure.save }
            let data = try JSONEncoder().encode(choices)
            return String(snapshot.json.dropLast()) + ",\"choices\":" + String(decoding: data, as: UTF8.self) + "}"
        }
    }

    private static func pendingOrEmpty(_ snapshot: Snapshot) -> Self {
        snapshot.offers.isEmpty ? .empty : .pending(snapshot)
    }

    static func transition(_ state: Self, _ event: Event) -> Self {
        switch (state, event) {
        case (_, .erase): return .empty
        case (.failed(let draft, .stale), .reload(let id)): return .reloading(draft, id)
        case (.reloading(_, let id), .reloaded(let reply, let next)) where reply == id:
            return transition(pendingOrEmpty(next), .open)
        case (.reloading(let draft, let id), .reloadFailed(let reply)) where reply == id: return .failed(draft, .stale)
        case (.reloading, .back): return .empty
        case (.reloading, _): return state
        case (.saving(_, let id), .success(let reply, let next)) where reply == id: return .saved(next)
        case (.saving(let draft, let id), .failure(let reply, let reason)) where reply == id: return .failed(draft, reason)
        case (.saving(let draft, let id), .invalid(let reply, let detail)) where reply == id:
            return .reviewing(draft, .invalid(detail))
        case (.saving, _), (.reviewing, .refresh), (.failed(_, .save), .refresh): return state
        case (_, .refresh(let snapshot)): return pendingOrEmpty(snapshot)
        case (.saved(let next), .finish): return pendingOrEmpty(next)
        case (.pending(let snapshot), .open):
            return .reviewing(Draft(snapshot: snapshot, choices: snapshot.offers.map { _ in .untouched }))
        case (.failed(_, .stale), .back): return .empty
        case (.failed(_, .stale), _): return state
        case (.reviewing(let draft, _), .back), (.failed(let draft, _), .back):
            return pendingOrEmpty(draft.snapshot)
        case (.reviewing(var draft, _), .edit(let i, let choice)), (.failed(var draft, _), .edit(let i, let choice)):
            guard draft.choices.indices.contains(i) else { return state }
            draft.choices[i] = choice
            return .reviewing(draft)
        case (.reviewing(let draft, _), .save(let id)), (.failed(let draft, _), .save(let id)):
            return .saving(draft, id)
        default: return state
        }
    }

    var rowTitle: String? {
        guard case .pending(let snapshot) = self else { return nil }
        let count = snapshot.offers.count
        return count == 1 ? "1 medicine to review" : "\(count) medicines to review"
    }

    var draft: Draft? {
        switch self {
        case .reviewing(let draft, _), .saving(let draft, _), .reloading(let draft, _), .failed(let draft, _): draft
        default: nil
        }
    }

    var busy: Bool {
        if case .saving = self { return true }
        return false
    }

    // A stale draft stays unsavable until reload succeeds.
    var stale: Bool {
        switch self {
        case .failed(_, .stale), .reloading: true
        default: false
        }
    }

    var message: String? {
        if stale { return "Your record changed. Check your choices again." }
        let failedSave = "Your choices could not be saved. Try again."
        switch self {
        case .reviewing(let draft, .invalid(let detail)):
            switch detail.code {
            case .empty: return "Choose at least one medicine."
            case .form: return "Choose the injection or the tablet."
            case .duplicate, .dose:
                guard let i = detail.index, draft.snapshot.offers.indices.contains(i), draft.choices.indices.contains(i) else { return failedSave }
                let offer = draft.snapshot.offers[i]
                if detail.code == .duplicate { return "Choose only one medicine for \(offer.row.label)." }
                guard case .taking(let value, _) = draft.choices[i],
                      let drug = offer.drugs.first(where: { $0.value == value }) else { return failedSave }
                return "Choose your dose for \(drug.label) or say you are not sure."
            case .invalid: return failedSave
            }
        case .failed(_, .save): return failedSave
        default: return nil
        }
    }
}

extension MedicationReview.Snapshot {
    static func read(_ json: String, target: AppleHealthSync.ClinicalTarget, list: ProviderMedicines,
                     rows: [MyData.MedicineRow]) throws -> Self {
        struct Proposal: Decodable {
            let kind: MedicationReview.Offer.Kind
            let key: String
            let drugs, versions, information: [String]
            let label: String?
            let dose: Double?
        }
        struct Answer: Decodable { let offers: [Proposal] }
        let answer = try JSONDecoder().decode(Answer.self, from: Data(json.utf8))
        let lines = list.lines
        let offers = try answer.offers.map { proposal in
            guard let row = rows.first(where: { $0.key == proposal.key }) else { throw MedicationFailure.unavailable }
            let drugs = proposal.drugs.compactMap { drug in row.choices.first { $0.value == drug } }
            let records = proposal.versions.compactMap { version in lines.first { $0.id == version } }
            guard drugs.count == proposal.drugs.count, records.count == proposal.versions.count else {
                throw MedicationFailure.unavailable
            }
            return MedicationReview.Offer(kind: proposal.kind, row: row, drugs: drugs, records: records,
                                          information: proposal.information, label: proposal.label, dose: proposal.dose)
        }
        return Self(target: target, json: json, offers: offers)
    }
}

/// Held above the scrolling list so recycling a row cannot lose a draft.
@MainActor @Observable final class MedicationPage {
    typealias Review = MedicationReview
    struct Screen: Equatable {
        let target: AppleHealthSync.ClinicalTarget
        let draws: Int
        @MainActor init(_ health: AppleHealthSync) {
            target = health.clinicalTarget
            draws = health.store.draws
        }
    }

    private(set) var list = ProviderMedicines.unavailable
    private(set) var review = Review.empty
    // Two consecutive refusals can have identical text, even within one render.
    private(set) var messageClaim: String?

    // Keep the opening identity through the dismissal animation, even after Back drops the draft.
    private var sheetTarget: AppleHealthSync.ClinicalTarget?

    func asksOffer(on target: AppleHealthSync.ClinicalTarget?) -> Bool {
        sheetTarget != nil && sheetTarget == target
    }

    func send(_ event: Review.Event) {
        let previous = review
        review = Review.transition(review, event)
        if review.message == nil { messageClaim = nil }
        else if case .saving(_, let id) = previous { messageClaim = id }
        if case .open = event, let draft = review.draft { sheetTarget = draft.snapshot.target }
        if case .erase = event {
            sheetTarget = nil
            list = .unavailable
        }
    }

    /// Only publish answers from one draw. A refresh while editing never replaces
    /// the draft's supporting lines or the class summaries the person saw.
    private func read(_ health: AppleHealthSync, on screen: Screen) async throws -> Review.Snapshot {
        let provider: ProviderMedicines
        do {
            let json = try await health.medicationView(.list, on: screen.target)
            provider = try ProviderMedicines.read(json)
        } catch {
            if !Task.isCancelled, screen == Screen(health) { list = .unavailable }
            throw error
        }
        guard screen == Screen(health), !Task.isCancelled else { throw CancellationError() }
        list = provider
        let snapshot = try await health.medicationView(.review, on: screen.target)
        guard screen == Screen(health), !Task.isCancelled else { throw CancellationError() }
        return try Review.Snapshot.read(snapshot, target: screen.target, list: provider,
                                        rows: health.store.myData?.medicines?.value ?? [])
    }

    func refresh(_ health: AppleHealthSync) async {
        if case .reloading = review { return }
        let screen = Screen(health)
        do {
            let snapshot = try await read(health, on: screen)
            // Only an explicit reload can replace a stale draft.
            if case .failed(_, .stale) = review { return }
            send(.refresh(snapshot))
        } catch {
            guard !Task.isCancelled, screen == Screen(health), review.draft == nil else { return }
            // An older engine can have a list without a review door.
            review = Review.transition(review, .erase)
            messageClaim = nil
            sheetTarget = nil
        }
    }

    @discardableResult
    func reload(_ health: AppleHealthSync) -> Task<Void, Never>? {
        guard case .failed(_, .stale) = review else { return nil }
        let id = UUID().uuidString
        send(.reload(id))
        return Task {
            guard case .reloading(_, let claim) = review, claim == id else { return }
            do {
                let snapshot = try await read(health, on: Screen(health))
                send(.reloaded(id, snapshot))
            } catch {
                send(.reloadFailed(id))
            }
        }
    }

    @discardableResult
    func save(_ health: AppleHealthSync) -> Task<Void, Never>? {
        guard !review.busy else { return nil }
        let id = UUID().uuidString
        send(.save(id))
        guard case .saving(_, let claim) = review, claim == id else { return nil }
        return Task { await write(health, id: id) }
    }

    private func write(_ health: AppleHealthSync, id: String) async {
        guard case .saving(let draft, let claim) = review, claim == id else { return }
        let target = draft.snapshot.target
        guard let json = try? draft.encoded() else { send(.failure(id, .save)); return }
        let result = await health.saveMedicines(.review(json), on: target)
        guard case .saving(_, let current) = review, current == id else { return }
        switch result {
        case .failure(.moved): send(.erase)
        case .failure(.invalid(let detail)): send(.invalid(id, detail))
        case .failure(.stale): send(.failure(id, .stale))
        case .failure: send(.failure(id, .save))
        case .success:
            // A completed write must never be retried if the next read fails.
            do {
                let next = try await read(health, on: Screen(health))
                send(.success(id, next))
                send(.finish)
            } catch {
                send(.erase)
                await refresh(health)
            }
        }
    }
}
