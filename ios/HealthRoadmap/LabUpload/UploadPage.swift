import Foundation

extension UploadView {
    static func decoded(_ text: String) -> UploadView? {
        try? HealthEngine.readUploadViewJson(text)
    }

    /// The engine error when the whole view cannot be decoded. Nil if that too is unreadable.
    static func words(_ text: String) -> String? {
        struct Words: Decodable { let engineError: String }
        return try? JSONDecoder().decode(Words.self, from: Data(text.utf8)).engineError
    }
}

extension UploadViewValueRow: Identifiable { var id: String { "\(fileId):\(ref)" } }
extension UploadViewFileLine: Identifiable { var id: String { "\(fileId):\(line)" } }
extension UploadViewDocument: Identifiable { var id: String { fileId } }
extension UploadViewFit: Identifiable { var id: String { fileId } }
extension UploadViewFitOption: Identifiable { var id: String { value } }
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

enum UploadAction: Equatable, Sendable {
    case tick(fileId: String, ref: String, on: Bool)
    /// Save corrects the held row `correctsId`. Nil turns replace off.
    case replace(fileId: String, ref: String, correctsId: String?)
    /// Calendar day (YYYY-MM-DD).
    case testDay(fileId: String, day: String)
    case title(fileId: String, title: String)
    /// Use the view's `kindKey`.
    case kind(fileId: String, key: String)
    /// Calendar day of a letter or a FIT. Nil removes it.
    case documentDate(fileId: String, day: String?)
    case fitTick(fileId: String, on: Bool)
    case fitResult(fileId: String, value: String)
    case retryAll
    case stop
    case save
    case close
    case discard

    /// Pass the view's `reviewed` untouched so Save writes only what was shown.
    /// With nil from an older view, Save writes its own plan.
    /// A FIT or a letter's screening is saved only when the page shown had it ready.
    static func saveEvent(promised: [UploadViewReviewed]?, fits: [UploadViewFit]? = nil, letters: [UploadViewFit]? = nil) -> String {
        var event: [String: Any] = ["type": "saveStarted"]
        if let promised { event["reviewed"] = promised.map { ["file": $0.file, "ref": $0.ref, "lab": $0.lab] as [String: Any] } }
        if let fits { event["reviewedFits"] = fits.filter(\.ready).map(\.fileId) }
        if let letters { event["reviewedLetters"] = letters.filter(\.ready).map(\.fileId) }
        return EngineNatives.json(event)
    }

    /// The engine uses `now` to refuse future document dates.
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
        case .fitTick(let id, let on): return chose(id, ["document": ["screening": on]])
        case .fitResult(let id, let value): return chose(id, ["document": ["result": value]])
        case .retryAll: return EngineNatives.json(["type": "retry", "id": "all"])
        case .stop: return EngineNatives.json(["type": "stop"])
        case .save: return EngineNatives.json(["type": "saveStarted"])
        case .close: return EngineNatives.json(["type": "close"])
        case .discard: return EngineNatives.json(["type": "discard"])
        }
    }
}
