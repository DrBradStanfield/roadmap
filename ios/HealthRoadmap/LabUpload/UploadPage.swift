import Foundation

/// health-core's UploadView (upload-view.ts) as the review page draws it (design PR 15, US-52 AC8c):
/// every word and count is the engine's. Swift draws; it computes nothing. The types and their
/// reader are generated from the door's declared answer (US-25 AC59, contract-upload-view.ts): a
/// field an older engine does not send reads as nil, and a section kind this build does not list
/// reads as `unknown` and draws nothing.
extension UploadView {
    /// The view's text decoded; nil when it does not read.
    static func decoded(_ text: String) -> UploadView? {
        try? HealthEngine.readUploadViewJson(text)
    }

    /// The doors' engine-error words from a view that does not read as a whole, so the page never
    /// draws blank; nil when even those are not there.
    static func words(_ text: String) -> String? {
        struct Words: Decodable { let engineError: String }
        return try? JSONDecoder().decode(Words.self, from: Data(text.utf8)).engineError
    }
}

extension UploadViewValueRow: Identifiable { var id: String { "\(fileId):\(ref)" } }
extension UploadViewFileLine: Identifiable { var id: String { "\(fileId):\(line)" } }
extension UploadViewDocument: Identifiable { var id: String { fileId } }
extension UploadViewKind: Identifiable { var id: String { key } }
extension UploadViewFileRow: Identifiable { var id: String { fileId } }

extension UploadView {
    var identifiedSections: [(id: String, section: UploadViewSection)] {
        sections.enumerated().map { ($1.id(at: $0), $1) }
    }
}

extension UploadViewSection {
    /// Stable as files fill in, so a section's own controls keep their state.
    func id(at index: Int) -> String {
        switch self {
        case .undated(let fileId, _, _, _, _, _): "undated:\(fileId)"
        case .unsure: "unsure"
        case .failed: "failed"
        case .notSaved: "notSaved"
        case .unknown(let tag): "other:\(tag):\(index)"
        }
    }
}

/// What a person does on the review page, as the engine's event (upload-flow.ts UploadEvent). The
/// page holds no rule: each tap is one event, and the engine decides what it changes.
enum UploadAction: Equatable, Sendable {
    case tick(fileId: String, ref: String, on: Bool)
    /// Replace on: the value saves as a correction of the held row `correctsId`; nil turns it off.
    case replace(fileId: String, ref: String, correctsId: String?)
    /// A report's day of the test, as a calendar day (YYYY-MM-DD).
    case testDay(fileId: String, day: String)
    case title(fileId: String, title: String)
    /// A document's kind, as the view's `kindKey`.
    case kind(fileId: String, key: String)
    /// A document's date, as a calendar day; nil removes it.
    case documentDate(fileId: String, day: String?)
    case retryAll
    case stop
    case save
    case close
    case discard

    /// Save, carrying what the page showed as to be written (the view's `reviewed`, untouched), so Save writes
    /// nothing else; nil from an older engine's view, when Save writes its own plan.
    static func saveEvent(promised: [UploadViewReviewed]?) -> String {
        guard let promised else { return EngineNatives.json(["type": "saveStarted"]) }
        return EngineNatives.json(["type": "saveStarted", "reviewed": promised.map { ["file": $0.file, "ref": $0.ref, "lab": $0.lab] as [String: Any] }])
    }

    /// The event's JSON; `now` stamps a choice (the engine refuses a document date in the future).
    func event(now: String) -> String {
        func chose(_ id: String, _ change: [String: Any]) -> String {
            EngineNatives.json(["type": "chose", "id": id, "change": change, "now": now])
        }
        switch self {
        case .tick(let id, let ref, let on): return chose(id, ["tick": ref, "on": on])
        case .replace(let id, let ref, let correctsId): return chose(id, ["replace": ref, "correctsId": correctsId as Any? ?? NSNull()])
        case .testDay(let id, let day): return chose(id, ["testDay": day])
        case .title(let id, let title): return chose(id, ["document": ["title": title]])
        case .kind(let id, let key): return chose(id, ["document": ["kind": key]])
        case .documentDate(let id, let day): return chose(id, ["document": ["date": day as Any? ?? NSNull()]])
        case .retryAll: return EngineNatives.json(["type": "retry", "id": "all"])
        case .stop: return EngineNatives.json(["type": "stop"])
        case .save: return EngineNatives.json(["type": "saveStarted"])
        case .close: return EngineNatives.json(["type": "close"])
        case .discard: return EngineNatives.json(["type": "discard"])
        }
    }
}
