import Foundation

/// The Dropbox calls held to the Inbox folder (US-82 AC13). Swift sends a body it built itself, never the engine's.
enum InboxCall: CaseIterable {
    case create, list, next

    var path: [String] {
        switch self {
        case .create: ["2", "files", "create_folder_v2"]
        case .list: ["2", "files", "list_folder"]
        case .next: ["2", "files", "list_folder", "continue"]
        }
    }

    static let headers = ["Content-Type": "application/json"]

    init?(path: [String]) {
        guard let call = Self.allCases.first(where: { $0.path == path }) else { return nil }
        self = call
    }

    /// Nil refuses the call. `cursors`: what an allowed listing handed out in this session.
    func body(_ sent: Data?, cursors: Set<String>) -> Data? {
        guard let sent, let asked = try? JSONSerialization.jsonObject(with: sent) as? [String: Any] else { return nil }
        switch self {
        case .create:
            return NSDictionary(dictionary: asked).isEqual(to: ["path": "/Inbox"]) ? Data(#"{"path":"/Inbox"}"#.utf8) : nil
        case .list:
            guard asked.count == 2, asked["path"] as? String == "/Inbox",
                  let recursive = asked["recursive"] as? NSNumber,
                  CFGetTypeID(recursive) == CFBooleanGetTypeID() else { return nil }
            return Data((recursive.boolValue ? #"{"path":"/Inbox","recursive":true}"# : #"{"path":"/Inbox","recursive":false}"#).utf8)
        case .next:
            guard asked.count == 1, let cursor = asked["cursor"] as? String, cursors.contains(cursor) else { return nil }
            return try? JSONEncoder().encode(["cursor": cursor])
        }
    }
}

/// The page cursors of allowed listings, in memory only, for one account and one cloud session.
struct InboxCursors {
    struct Scope: Equatable {
        let session: Int
        let account: String
    }

    private var session = 0
    private var scope: Scope?
    private var cursors: Set<String> = []

    func scope(for account: String?) -> Scope? { account.map { Scope(session: session, account: $0) } }

    func known(in asked: Scope) -> Set<String> { scope == asked ? cursors : [] }

    /// The cloud session opened or closed.
    mutating func forget() {
        session += 1
        (scope, cursors) = (nil, [])
    }

    mutating func keep(from reply: Data, in listed: Scope) {
        struct Page: Decodable { let cursor: String }
        guard listed.session == session, let page = try? JSONDecoder().decode(Page.self, from: reply) else { return }
        if scope != listed { (scope, cursors) = (listed, []) }
        cursors.insert(page.cursor)
    }
}
