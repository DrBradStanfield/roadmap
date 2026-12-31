import XCTest

/// One object of a case table. A field no reader asked for fails, so a field the port lacks cannot pass unseen.
final class TableFields {
    enum Unknown: Error { case name(String), fields(String) }

    private let row: [String: Any]
    private var unread: Set<String>

    init(_ value: Any?) throws {
        row = try XCTUnwrap(value as? [String: Any], "an object")
        unread = Set(row.keys)
    }

    func get<T>(_ name: String, as type: T.Type = T.self) throws -> T {
        unread.remove(name)
        guard let value = row[name] as? T else { throw Unknown.fields("\(name) in \(row)") }
        return value
    }

    func orNull<T>(_ name: String, _ read: (Any) throws -> T) throws -> T? {
        let value: Any = try get(name)
        return value is NSNull ? nil : try read(value)
    }

    /// From epoch milliseconds.
    func date(_ name: String) throws -> Date { Date(timeIntervalSince1970: Double(try get(name, as: Int.self)) / 1_000) }

    func done<T>(_ made: T) throws -> T {
        guard unread.isEmpty else { throw Unknown.fields("\(unread.sorted()) in \(row)") }
        return made
    }
}
