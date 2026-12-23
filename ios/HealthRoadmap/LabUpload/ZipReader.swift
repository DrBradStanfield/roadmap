import Compression
import Foundation

/// Cap sizes before inflating so a small file cannot expand into a huge one.
enum ZipReader {
    /// Central directory sizes in bytes. `local` is the local header's byte offset.
    struct Entry: Sendable {
        let name: String
        let flags: UInt16, method: UInt16
        let compressed: Int, size: Int, local: Int
    }

    enum Failure: LocalizedError {
        case notAZip, unsupported, tooLarge
        var errorDescription: String? {
            switch self {
            case .notAZip: "This ZIP could not be read."
            case .unsupported: "This ZIP uses a format the app cannot open. Unzip it in Files, then pick the reports."
            case .tooLarge: "A file inside this ZIP is too large."
            }
        }
    }

    static func entries(of zip: Data) throws -> [Entry] {
        try walk(zip).filter { !$0.name.hasSuffix("/") }
    }

    static func check(_ members: [Entry], maxMemberBytes: Int, maxMembers: Int = 200, maxTotalBytes: Int = 100 * 1024 * 1024) throws {
        var total = 0
        for (count, entry) in members.enumerated() {
            if entry.flags & 0x1 != 0 || entry.compressed == 0xFFFF_FFFF || entry.size == 0xFFFF_FFFF { throw Failure.unsupported }
            // A stored member's compressed and uncompressed sizes must match.
            if entry.method == 0, entry.compressed != entry.size { throw Failure.notAZip }
            // The archive cap counts bytes kept, so entries that share one payload add up.
            guard entry.size <= maxMemberBytes, total + entry.size <= maxTotalBytes, count < maxMembers else { throw Failure.tooLarge }
            total += entry.size
        }
    }

    static func data(of entry: Entry, in zip: Data, maxBytes: Int) throws -> Data {
        try check([entry], maxMemberBytes: maxBytes, maxTotalBytes: maxBytes)
        guard entry.local + 30 <= zip.count, u32(zip, entry.local) == 0x0403_4b50 else { throw Failure.notAZip }
        let start = entry.local + 30 + Int(u16(zip, entry.local + 26)) + Int(u16(zip, entry.local + 28))
        guard start + entry.compressed <= zip.count else { throw Failure.notAZip }
        let raw = zip[(zip.startIndex + start)..<(zip.startIndex + start + entry.compressed)]
        switch entry.method {
        case 0: return Data(raw)
        case 8: return try inflate(raw, size: entry.size)
        default: throw Failure.unsupported
        }
    }

    private static func walk(_ bytes: Data) throws -> [Entry] {
        // The 22-byte end of central directory record can precede up to 65,535 comment bytes.
        guard bytes.count >= 22 else { throw Failure.notAZip }
        var end = -1
        var i = bytes.count - 22
        let floor = max(0, bytes.count - 22 - 65_535)
        while i >= floor {
            if u32(bytes, i) == 0x0605_4b50 { end = i; break }
            i -= 1
        }
        guard end >= 0 else { throw Failure.notAZip }
        let count = Int(u16(bytes, end + 10))
        var at = Int(u32(bytes, end + 16))
        var entries: [Entry] = []
        for _ in 0..<count {
            guard at + 46 <= bytes.count, u32(bytes, at) == 0x0201_4b50 else { throw Failure.notAZip }
            let nameLength = Int(u16(bytes, at + 28))
            let extraLength = Int(u16(bytes, at + 30))
            let commentLength = Int(u16(bytes, at + 32))
            guard at + 46 + nameLength <= bytes.count else { throw Failure.notAZip }
            let entry = Entry(name: String(decoding: bytes[(bytes.startIndex + at + 46)..<(bytes.startIndex + at + 46 + nameLength)], as: UTF8.self),
                              flags: u16(bytes, at + 8), method: u16(bytes, at + 10),
                              compressed: Int(u32(bytes, at + 20)), size: Int(u32(bytes, at + 24)), local: Int(u32(bytes, at + 42)))
            at += 46 + nameLength + extraLength + commentLength
            entries.append(entry)
        }
        return entries
    }

    /// Apple's `COMPRESSION_ZLIB` uses raw DEFLATE, as ZIP stores it.
    private static func inflate(_ data: Data, size: Int) throws -> Data {
        if size == 0 { return Data() }
        var output = Data(count: size)
        let written = output.withUnsafeMutableBytes { out in
            data.withUnsafeBytes { input -> Int in
                guard !input.isEmpty, let target = out.bindMemory(to: UInt8.self).baseAddress,
                      let source = input.bindMemory(to: UInt8.self).baseAddress else { return 0 }
                return compression_decode_buffer(target, size, source, input.count, nil, COMPRESSION_ZLIB)
            }
        }
        guard written == size else { throw Failure.notAZip }
        return output
    }

    /// ZIP offsets start at the archive's first byte. A `Data` slice can start at a nonzero index.
    private static func u16(_ b: Data, _ i: Int) -> UInt16 { UInt16(b[b.startIndex + i]) | UInt16(b[b.startIndex + i + 1]) << 8 }
    private static func u32(_ b: Data, _ i: Int) -> UInt32 { UInt32(u16(b, i)) | UInt32(u16(b, i + 2)) << 16 }
}
