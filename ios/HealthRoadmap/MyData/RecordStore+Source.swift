import Foundation

/// Land each event inside a chained step except CloudSync's synchronous `link`.
extension RecordStore {
    enum Source: Equatable {
        /// With a link, the cloud is connected but its record is not open.
        case phone(link: Link?)
        /// While showPhone reads the file, the screen still reports the cloud record.
        /// Nothing taken meanwhile is checked against the phone.
        case leaving(from: Cloud)
        case cloud(Cloud)

        /// Only CloudSync sets the link.
        struct Link: Equatable {
            /// Provider and account for Apple Health's erase gate.
            let account: String
            /// Set this marker in the step that writes the phone edit so the next open merges it up.
            let pending: PhoneFiles

            static func == (lhs: Link, rhs: Link) -> Bool { lhs.account == rhs.account && lhs.pending === rhs.pending }
        }

        struct Cloud: Equatable {
            /// The erase the screen shows. The session refuses edits made for another erase.
            let erase: String
            let session: Int
            /// A switch may replace the link while this record is still shown.
            let link: Link?
            /// Keep the account from the session's first draw, even across a link switch or erase.
            /// Engine sessions only rise, so the session alone distinguishes a new open.
            let drawnAccount: String?

            func linked(_ link: Link?) -> Cloud { Cloud(erase: erase, session: session, link: link, drawnAccount: drawnAccount) }
        }

        enum Event: Equatable {
            case linked(Link?)
            case cloudShown(erase: String, session: Int)
            case cloudEdited(erase: String)
            case phoneRequested
            case phoneLoaded
            case phoneUnreadable
            /// An edit or an erase written to the phone's file.
            case phoneWritten
        }

        enum Effect: Equatable {
            /// Only the source moves.
            case none
            case show
            /// Show the problem without a drawing or record text.
            case unreadable
            /// Nothing moves, so an unchained caller cannot mix two records.
            case drop
        }

        static func transition(_ state: Source, _ event: Event) -> (next: Source, effect: Effect) {
            switch (state, event) {
            case (.phone, .linked(let link)): (.phone(link: link), .none)
            case (.phone(let link), .cloudShown(let erase, let session)): (.cloud(Cloud(erase: erase, session: session, link: link, drawnAccount: link?.account)), .show)
            case (.phone, .cloudEdited): (state, .drop)
            case (.phone, .phoneRequested): (state, .none)
            case (.phone, .phoneLoaded): (state, .show)
            case (.phone, .phoneUnreadable): (state, .unreadable)
            case (.phone, .phoneWritten): (state, .show)

            case (.leaving(let from), .linked(let link)): (.leaving(from: from.linked(link)), .none)
            case (.leaving, .cloudShown): (state, .drop)
            case (.leaving, .cloudEdited): (state, .drop)
            case (.leaving, .phoneRequested): (state, .drop)
            case (.leaving(let from), .phoneLoaded): (.phone(link: from.link), .show)
            case (.leaving(let from), .phoneUnreadable): (.phone(link: from.link), .unreadable)
            case (.leaving, .phoneWritten): (state, .drop)

            case (.cloud(let cloud), .linked(let link)): (.cloud(cloud.linked(link)), .none)
            case (.cloud(let cloud), .cloudShown(let erase, let session)):
                (.cloud(Cloud(erase: erase, session: session, link: cloud.link,
                              drawnAccount: session == cloud.session ? cloud.drawnAccount : cloud.link?.account)), .show)
            case (.cloud(let cloud), .cloudEdited(let erase)): (.cloud(Cloud(erase: erase, session: cloud.session, link: cloud.link, drawnAccount: cloud.drawnAccount)), .show)
            case (.cloud(let cloud), .phoneRequested): (.leaving(from: cloud), .none)
            case (.cloud, .phoneLoaded): (state, .drop)
            case (.cloud, .phoneUnreadable): (state, .drop)
            case (.cloud, .phoneWritten): (state, .drop)
            }
        }

        var erase: String? {
            switch self {
            case .phone: nil
            case .leaving(let cloud), .cloud(let cloud): cloud.erase
            }
        }

        /// Nil means Apple Health's erase gate decides nothing.
        var recordSource: String? {
            switch self {
            case .phone(let link): link == nil ? "phone" : nil
            case .leaving: nil
            case .cloud(let cloud): cloud.link?.account == cloud.drawnAccount ? cloud.drawnAccount : nil
            }
        }

        var session: Int? {
            if case .cloud(let cloud) = self { cloud.session } else { nil }
        }

        var link: Link? {
            switch self {
            case .phone(let link): link
            case .leaving(let cloud), .cloud(let cloud): cloud.link
            }
        }
    }

    var screen: Screen {
        Screen(erase: source.erase, epoch: landedEpoch, erasures: erasures, units: heldData?.unitSystem ?? "si", choices: unitChoices.json, lpaUnit: heldData?.lpaUnit ?? "")
    }

    var cloudErase: String? { screen.erase }


    /// If the screen cannot draw the record, the last good one stays.
    @discardableResult
    func showCloud(_ view: HealthEngine.CloudView) -> Task<Void, Never> {
        chain(.serving) { await self.draw(view) }
    }

    /// Once `stillShown` is false, land the erase only on that session's record.
    /// Keep any other record but mark it as predating the erase (`failed`).
    func drawErased(_ view: HealthEngine.CloudView?, stillShown: Bool) async -> DrawResult {
        guard let view, stillShown || source.session == view.session else { return .failed }
        return await draw(view, in: UnitChoices(), holdUndrawn: true)
    }

    /// All earlier phone edits must land and be counted before `decide` runs.
    /// Draw in the same step if no edit came in during open. Otherwise open again.
    func handOver(to view: HealthEngine.CloudView, if decide: @escaping @MainActor () -> Bool) async -> Bool {
        await chain {
            guard decide() else { return false }
            await self.draw(view)
            return true
        }.value
    }

    /// The session has taken the edit. If the engine cannot draw it,
    /// never show the old record as current.
    func shown(_ outcome: EditOutcome, order: Int, of edit: RecordEdit) async -> ApplyResult {
        guard let next = outcome.record, let nextErase = outcome.erase else {
            return .refused(message: "That could not be saved.", existingId: nil)
        }
        // A batch that changed nothing still reports skipped results.
        if next == recordJSON { return .saved(healthRecords: outcome.healthRecords) }
        // The choices follow the edit once it is drawn.
        await draw(next, order: order, as: .cloudEdited(erase: nextErase), in: Self.clearsChoices(edit) ? UnitChoices() : nil, holdUndrawn: true)
        onEdit?()
        return .saved(healthRecords: outcome.healthRecords)
    }
}
