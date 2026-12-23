import Foundation
import os

extension LabFileReader {
    /// The lock guards the records, never an inflate or a convert.
    final class Held: Sendable {
        /// Count each member's listed bytes once against the total before inflating.
        private struct Listing {
            let entries: [ZipReader.Entry]
            let rules: Rules
            /// Members past the cap were never checked, so never read them.
            let pastCap: Set<Int>
            var counted: Set<Int> = []
            var inflated = 0
            var forgotten: Set<Int> = []
        }
        /// `generation` identifies the hold so an earlier convert cannot publish pages.
        private struct Item {
            let name: String
            let data: Data
            let generation: Int
            let redrawn: Bool
            let made: Document?
            var listing: Listing?
        }
        private struct Records {
            var items: [String: Item] = [:]
            var pages: [String: [Page]] = [:]
            var holds = 0
        }
        private struct Source {
            let key: String
            let generation: Int
            let member: Int?
        }
        private let records = OSAllocatedUnfairLock(initialState: Records())
        private let beforeKeeping: (@Sendable (String) -> Void)?

        init(beforeKeeping: (@Sendable (String) -> Void)? = nil) { self.beforeKeeping = beforeKeeping }

        /// Set `redrawn` only for the app's own JPEG.
        /// `made` holds scan pages sent as they are.
        func hold(_ data: Data, as id: String, name: String, redrawn: Bool = false, made: Document? = nil) {
            records.withLock { records in
                records.holds += 1
                records.items[id] = Item(name: name, data: data, generation: records.holds, redrawn: redrawn, made: made)
                for page in records.pages.keys where page == id || Self.member(page)?.zip == id { records.pages[page] = nil }
            }
        }

        func forgetAll() { records.withLock { $0.items = [:]; $0.pages = [:] } }

        /// A forgotten ZIP takes its members with it. Forgetting one member keeps
        /// its siblings and releases the ZIP's bytes with its last member.
        func forget(_ ids: [String]) {
            records.withLock { records in
                for id in ids {
                    records.pages[id] = nil
                    if records.items.removeValue(forKey: id) != nil {
                        for page in records.pages.keys where Self.member(page)?.zip == id { records.pages[page] = nil }
                        continue
                    }
                    // Mark in place. A copy of the listing would copy the set per id.
                    guard case let (zip, index)? = Self.member(id),
                          records.items[zip]?.listing?.entries.indices.contains(index) == true else { continue }
                    records.items[zip]?.listing?.forgotten.insert(index)
                    if records.items[zip]?.listing.map({ $0.forgotten.count == $0.entries.count }) == true { records.items[zip] = nil }
                }
            }
        }

        private static func member(_ id: String) -> (zip: String, index: Int)? {
            guard let mark = id.lastIndex(of: "#"), let index = Int(id[id.index(after: mark)...]) else { return nil }
            return (String(id[..<mark]), index)
        }

        var heldBytes: Int {
            records.withLock { records in
                records.items.values.reduce(0) { $0 + $1.data.count }
                    + records.pages.values.reduce(0) { $0 + $1.reduce(0) { $0 + $1.content.utf8.count } }
            }
        }

        func pages(_ id: String) -> [Page]? { records.withLock { $0.pages[id] } }

        /// Member ids are `<zip id>#<n>` and expire on a new hold or forget.
        func list(_ zip: String, rules: Rules) throws -> [(id: String, entry: ZipReader.Entry)] {
            let entries = try records.withLock { records in
                guard let held = records.items[zip] else { throw Failure.unreadable(zip) }
                guard rules.file(held.name, held.data.count) != .tooLarge else { throw Failure.tooLarge(held.name) }
                let entries = try ZipReader.entries(of: held.data)
                let kept = entries.indices.filter { rules.member(entries[$0].name) == .keep }
                let checked = kept.prefix(rules.maxMembers)
                try ZipReader.check(checked.map { entries[$0] },
                                    maxMemberBytes: rules.maxMemberBytes, maxMembers: rules.maxMembers, maxTotalBytes: rules.maxTotalBytes)
                records.items[zip]?.listing = Listing(entries: entries, rules: rules, pastCap: Set(kept.dropFirst(checked.count)))
                return entries
            }
            return entries.enumerated().map { ("\(zip)#\($0)", $1) }
        }

        /// Maps each held file or listed member id to its MIME type, never a ZIP's own bytes.
        func originals() -> [String: String] {
            records.withLock { records in
                var out: [String: String] = [:]
                let mimeType = { (name: String) in mimeTypes[pathExtension(name)] ?? "" }
                for (id, item) in records.items {
                    if let listing = item.listing {
                        for (n, entry) in listing.entries.enumerated() where !listing.forgotten.contains(n) { out["\(id)#\(n)"] = mimeType(entry.name) }
                    } else if pathExtension(item.name) != "zip" {
                        out[id] = mimeType(item.name)
                    }
                }
                return out
            }
        }

        func original(_ id: String) -> Data? { try? read(id).bytes }

        func hash(_ id: String) throws -> String { contentHash(try read(id).bytes) }

        /// Never keep pages after a forget or a newer hold.
        func convert(_ id: String, rules: Rules) throws -> Document {
            let (name, bytes, member, source) = try read(id)
            let (redrawn, made) = member == nil ? records.withLock { ($0.items[id]?.redrawn ?? false, $0.items[id]?.made) } : (false, nil)
            let doc: Document
            if let made {
                guard rules.file(name, bytes.count) == .keep else { throw Failure.tooLarge(name) }
                doc = made
            } else {
                doc = try LabFileReader.document(from: bytes, name: name, rules: rules, redrawn: redrawn)
            }
            let pages = doc.pages
            beforeKeeping?(id)
            records.withLock { records in
                guard let item = records.items[source.key], item.generation == source.generation,
                      source.member.map({ !(item.listing?.forgotten.contains($0) ?? true) }) ?? true else { return }
                records.pages[id] = pages
            }
            return doc
        }

        private func read(_ id: String) throws -> (name: String, bytes: Data, member: ZipMember?, source: Source) {
            enum Found { case file(String, Data, Source), member(zip: String, Data, ZipReader.Entry, maxBytes: Int, Source) }
            let found: Found = try records.withLock { records in
                if let item = records.items[id] { return .file(item.name, item.data, Source(key: id, generation: item.generation, member: nil)) }
                guard case let (zipId, index)? = Self.member(id), let zip = records.items[zipId], let listing = zip.listing,
                      listing.entries.indices.contains(index), !listing.forgotten.contains(index), !listing.pastCap.contains(index)
                else { throw Failure.unreadable(id) }
                let entry = listing.entries[index], rules = listing.rules
                // Check before counting so a member over its cap never counts against the total.
                try ZipReader.check([entry], maxMemberBytes: rules.maxMemberBytes, maxTotalBytes: rules.maxMemberBytes)
                if !listing.counted.contains(index) {
                    guard listing.inflated + entry.size <= rules.maxTotalBytes else { throw ZipReader.Failure.tooLarge }
                    records.items[zipId]?.listing?.counted.insert(index)
                    records.items[zipId]?.listing?.inflated += entry.size
                }
                return .member(zip: zip.name, zip.data, entry, maxBytes: rules.maxMemberBytes, Source(key: zipId, generation: zip.generation, member: index))
            }
            switch found {
            case .file(let name, let data, let source): return (name, data, nil, source)
            case .member(let zip, let data, let entry, let maxBytes, let source):
                return ("\(zip)/\(entry.name)", try ZipReader.data(of: entry, in: data, maxBytes: maxBytes), ZipMember(zip: zip, path: entry.name), source)
            }
        }
    }
}
