import Foundation

extension RecordStore {
    struct Readable {
        let json: String
        let drawn: HealthEngine.Drawn?
        /// The landed record's eraseEpoch, drawn or not. Nil when unknown.
        let eraseEpoch: Int?
    }

    enum Hold: Equatable {
        case readable
        /// The stored record can be read and take uploads, but edits must wait for redraw.
        case heldUndrawn
        case empty
        /// `kept` means the stored text is still held.
        case unreadable(kept: Bool)
        /// An erase replaced this record, but drawing the replacement failed.
        case predatesErase
    }

    var hold: Hold {
        Self.hold(drawn: drawn != nil, problem: problem != nil, recordJSONEmpty: recordJSON.isEmpty, predatesErase: predatesErase)
    }
    nonisolated static func hold(drawn: Bool, problem: Bool, recordJSONEmpty: Bool, predatesErase: Bool) -> Hold {
        if predatesErase { return .predatesErase }
        if problem { return .unreadable(kept: !recordJSONEmpty) }
        if recordJSONEmpty { return .empty }
        return drawn ? .readable : .heldUndrawn
    }

    /// An upload is a lab report or document save.
    enum WriteKind { case edit, upload }

    /// Each writer must check its own pin and admission in turn before asking the engine.
    enum WriteAdmission: Equatable {
        case allowed
        /// The pin no longer holds, or the record held takes no write of this kind.
        case recordChanged
        case unreadable(RecordProblem)
    }

    func admission(_ kind: WriteKind, pinHolds: Bool) -> WriteAdmission {
        Self.admission(kind, hold: hold, problem: problem, pinHolds: pinHolds)
    }
    nonisolated static func admission(_ kind: WriteKind, hold: Hold, problem: RecordProblem?, pinHolds: Bool) -> WriteAdmission {
        guard pinHolds else { return .recordChanged }
        switch hold {
        case .readable: return .allowed
        case .heldUndrawn: return kind == .upload ? .allowed : .recordChanged
        case .unreadable: return problem.map { .unreadable($0) } ?? .recordChanged
        case .predatesErase, .empty: return .recordChanged
        }
    }

    /// A record that predates an erase reads as nil, never the engine's empty record.
    var readable: Readable? {
        switch hold {
        case .predatesErase, .empty, .unreadable(kept: false): nil
        case .readable, .heldUndrawn, .unreadable(kept: true): Readable(json: recordJSON, drawn: drawn, eraseEpoch: landedEpoch)
        }
    }
    var myData: MyData? { readable?.drawn?.myData }
    var plan: PlanState? { readable?.drawn?.plan }
    var topics: TopicLayout? { readable?.drawn?.topics }
    var questions: QuestionCards? { readable?.drawn?.questions }
    var alerts: [Suggestion] { readable?.drawn?.alerts ?? [] }
    var screeningViews: [ScreeningView] { readable?.drawn?.screeningViews ?? [] }
    /// A sheet's pin reads units here even when the record cannot be read.
    /// Read its eraseEpoch from `landedEpoch`, never from here.
    var heldData: MyData? { drawn?.myData }
}
