import Foundation

/// The one door to the store's record for everything outside RecordStore*.swift (lead S52,
/// US-25 AC16f, AC21). A record an erase has since replaced, whose own draw failed
/// (`predatesErase`), reads as no record: nil, never the engine's empty record.
/// recordstore-access.test.ts fails on a read of `recordJSON`, `drawn` or `heldData` elsewhere.
extension RecordStore {
    struct Readable {
        let json: String
        let drawn: HealthEngine.Drawn?
        /// The landed record's eraseEpoch, drawn or not (`landedEpoch`, H113); nil when unknown.
        let eraseEpoch: Int?
    }

    /// Whether the record can be read or written (lead S55, US-25 AC16f, AC21): one answer, checked in
    /// order, read by `readable`, `admission` (every write) and the charts. No stored state of its own.
    /// One row reads differently from before: a drawing with no stored record says `.empty`, so edits are
    /// refused where the old checks wrote. That row cannot occur: every drawing is `engine.screen` of the
    /// stored record and `screen("")` throws (ios/engine/my-data.ts), `.unreadable` clears both together,
    /// and init shows the load at once. Refusing is the safe side.
    enum Hold: Equatable {
        /// Drawn, no problem, no later erase: it reads and takes edits.
        case readable
        /// Stored, its draw failed with no problem to show (lead S67): it reads, `redraw` draws it again,
        /// and it takes no edit until then: a cloud erase, edit or document save whose draw failed (lead H17).
        case heldUndrawn
        /// No record stored: none loaded yet.
        case empty
        /// The record could not be read; `kept` when its stored text is still held.
        case unreadable(kept: Bool)
        /// A record an erase has since replaced, whose own draw failed (lead S52): it reads as none.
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

    /// Which way of saving asks (US-25 AC16f): an edit through the store's edit path (sheets, Apple Health,
    /// chat, units, a moved test, a Health Records medication save), or a lab report or document the person saves.
    enum WriteKind { case edit, upload }

    /// Whether the record now held takes a write (US-25 AC80): the one rule every way of saving asks, in its
    /// turn, before the engine is asked. Each writer keeps its own pin (`pinHolds`) and its own refusal words.
    enum WriteAdmission: Equatable {
        case allowed
        /// The pin no longer holds, or the record held takes no write of this kind.
        case recordChanged
        /// The phone's record could not be read: refused in the problem's own words.
        case unreadable(RecordProblem)
    }

    func admission(_ kind: WriteKind, pinHolds: Bool) -> WriteAdmission {
        Self.admission(kind, hold: hold, problem: problem, pinHolds: pinHolds)
    }
    /// An edit needs a drawn record. A lab report or document is also taken by one held undrawn (AC16f).
    nonisolated static func admission(_ kind: WriteKind, hold: Hold, problem: RecordProblem?, pinHolds: Bool) -> WriteAdmission {
        guard pinHolds else { return .recordChanged }
        switch hold {
        case .readable: return .allowed
        case .heldUndrawn: return kind == .upload ? .allowed : .recordChanged
        case .unreadable: return problem.map { .unreadable($0) } ?? .recordChanged
        case .predatesErase, .empty: return .recordChanged
        }
    }

    /// The record as stored and its drawing; nil while it predates an erase, or none is held.
    var readable: Readable? {
        switch hold {
        case .predatesErase, .empty, .unreadable(kept: false): nil
        case .readable, .heldUndrawn, .unreadable(kept: true): Readable(json: recordJSON, drawn: drawn, eraseEpoch: landedEpoch)
        }
    }
    /// My health's rows and forms; nil while the record cannot be read.
    var myData: MyData? { readable?.drawn?.myData }
    /// My health's plan; nil while the record cannot be read.
    var plan: PlanState? { readable?.drawn?.plan }
    /// The plan's cards by topic, from the same call (US-73 AC3).
    var topics: TopicLayout? { readable?.drawn?.topics }
    /// The record's question cards as the engine placed them (`HealthEngine.Drawn.questions`).
    var questions: QuestionCards? { readable?.drawn?.questions }
    /// Dr Brad's screening views, from the same call (US-77).
    var screeningViews: [ScreeningView] { readable?.drawn?.screeningViews ?? [] }
    /// The drawing the store holds, read or not: a sheet's pin (`screen`) reads its units and Lp(a) unit here.
    /// Its eraseEpoch is read from `landedEpoch`, never from here (H113).
    var heldData: MyData? { drawn?.myData }
}
