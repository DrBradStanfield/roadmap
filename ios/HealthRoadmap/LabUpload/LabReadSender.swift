import Foundation

/// Never retry or limit here: the server retries, and the engine limits what runs at once.
struct LabReadSender: Sendable {
    static let path = "/api/app/v1/lab-read"

    typealias Flags = UploadFlags

    enum Outcome: Sendable, Equatable {
        /// HTTP 200. The final line, or nil if there was none.
        case ended(line: String?)
        /// Any status other than 200, including other 2xx responses.
        case refused(status: Int, body: String, contentType: String?)
        case local(Local)
    }

    enum Local: Sendable, Equatable {
        case cannotAttest
        case attestFailed(stage: String, code: String)
        /// App Attest registration or challenge refusal.
        case refused(status: Int, message: String)
        case badAnswer
        case timeout, dropped, unreachable

        var wire: [String: Any] {
            switch self {
            case .cannotAttest: ["kind": "cannotAttest"]
            case .attestFailed(let stage, let code): ["kind": "attestFailed", "stage": stage, "code": code]
            case .refused(let status, let message): ["kind": "refused", "status": status, "message": Self.bounded(message)]
            case .badAnswer: ["kind": "badAnswer"]
            case .timeout: ["kind": "timeout"]
            case .dropped: ["kind": "dropped"]
            case .unreachable: ["kind": "unreachable"]
            }
        }

        /// The engine's bound is 200 UTF-16 units. Cut between characters so emoji are never split.
        static func bounded(_ words: String, utf16 limit: Int = 200) -> String {
            var kept = ""
            for character in words {
                if kept.utf16.count + character.utf16.count > limit { break }
                kept.append(character)
            }
            return kept
        }

        static func of(_ error: URLError) -> Local {
            switch error.code {
            case .timedOut: .timeout
            case .networkConnectionLost: .dropped
            default: .unreachable
            }
        }
    }

    var attest: AppAttestClient = .shared
    /// Until headers arrive, including the App Attest lock and body upload.
    /// Allow for four slow uploads ahead of this one.
    var openDeadline: Duration = .seconds(600)
    /// The server has 90 s after headers. Keep-alives reset URLSession's idle timer,
    /// so only this deadline ends a read that never finishes.
    var readDeadline: Duration = .seconds(120)

    /// The server's schema takes each flag as literal true or absent.
    static func body(pages: [LabFileReader.Page], unitSystem: String, flags: Flags, inbox: Bool = false) throws -> Data {
        struct Body: Encodable {
            let pages: [LabFileReader.Page]
            let unitSystem: String
            let ownDates: Bool?
            let undatedPrev: Bool?
            let refusedRows: Bool?
            let inbox: Bool?
        }
        let on = { (flag: Bool) in flag ? true : nil }
        return try JSONEncoder().encode(Body(pages: pages, unitSystem: unitSystem, ownDates: on(flags.ownDates),
                                             undatedPrev: on(flags.undatedPrev), refusedRows: on(flags.refusedRows), inbox: on(inbox)))
    }

    /// Throws only CancellationError. An abort cancels the request and answers nothing.
    func send(_ body: Data) async throws -> Outcome {
        let attest = attest
        let opened: AppAttestClient.Opened?
        do {
            opened = try await Self.within(openDeadline) { try await attest.open(Self.path, body: body) }
        } catch {
            return try Self.local(error)
        }
        switch opened {
        case nil: return .local(.timeout)
        case .refused(let http, let text)?: return Self.refused(http, text)
        case .open(let bytes, let http)? where http.statusCode != 200:
            return Self.refused(http, (try? await AppAttestClient.errorText(bytes)) ?? Data())
        case .open(let bytes, _)?:
            do {
                // Outer nil means timeout. Inner nil means the stream ended without a final line.
                let line: String?? = try await Self.within(readDeadline) { try await Self.finalLine(bytes) }
                return line.map { .ended(line: $0) } ?? .local(.timeout)
            } catch {
                return try Self.local(error)
            }
        }
    }

    private static func local(_ error: Error) throws -> Outcome {
        try Task.checkCancellation()
        switch error {
        case is CancellationError: throw CancellationError()
        case AppAttestClient.Failure.notSupported: return .local(.cannotAttest)
        case AppAttestClient.Failure.device(let stage, let code): return .local(Self.attestFailed(stage, code))
        case AppAttestClient.Failure.server(let status, let message) where (100...599).contains(status): return .local(.refused(status: status, message: message))
        case AppAttestClient.Failure.badResponse: return .local(.badAnswer)
        case let url as URLError: return .local(.of(url))
        default: return .local(.unreachable)
        }
    }

    /// Outside DeviceCheck, the code reads "<domain> <code>". Shorten the domain to fit the code.
    static func attestFailed(_ stage: String, _ code: String) -> Local {
        let parts = code.split(separator: " ")
        guard parts.count > 1, let number = parts.last else { return .attestFailed(stage: word(stage), code: word(code)) }
        let tail = word(String(number))
        let room = max(0, 24 - tail.count - 1)
        let domain = word(parts.dropLast().joined(separator: " ")).prefix(room)
        return .attestFailed(stage: word(stage), code: domain.isEmpty ? tail : "\(domain)_\(tail)")
    }

    /// ATTEST_PART allows up to 24 ASCII letters, digits, dashes or underscores.
    static func word(_ text: String) -> String {
        let kept = text.unicodeScalars.map { $0.isASCII && (CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "_") ? Character($0) : "_" }
        return kept.isEmpty ? "_" : String(kept.prefix(24))
    }

    private static func refused(_ http: HTTPURLResponse, _ text: Data) -> Outcome {
        .refused(status: http.statusCode, body: String(decoding: text, as: UTF8.self), contentType: http.value(forHTTPHeaderField: "Content-Type"))
    }

    private static func within<T: Sendable>(_ limit: Duration, _ work: @escaping @Sendable () async throws -> T) async throws -> T? {
        try await withThrowingTaskGroup(of: T?.self) { group in
            group.addTask { try await work() }
            group.addTask { try await Task.sleep(for: limit); return nil }
            defer { group.cancelAll() }
            return try await group.next() ?? nil
        }
    }

    /// Split only at LF and drop one trailing CR. JSON allows unescaped U+2028, U+2029 and U+0085.
    /// If the stream is cut short, keep the last complete result line or throw the error.
    static func finalLine<Bytes: AsyncSequence>(_ bytes: Bytes) async throws -> String? where Bytes.Element == UInt8 {
        let accepted = Array(#"{"accepted":true}"#.utf8)
        var last: [UInt8]?
        var line: [UInt8] = []
        func end() {
            if line.last == 0x0D { line.removeLast() }
            if line.contains(where: { $0 != 0x20 && $0 != 0x09 }), line != accepted { last = line }
            line = []
        }
        do {
            for try await byte in bytes {
                if byte == 0x0A { end() } else { line.append(byte) }
            }
            if !line.isEmpty { end() }
        } catch {
            try Task.checkCancellation()
            guard last != nil else { throw error }
        }
        return last.map { String(decoding: $0, as: UTF8.self) }
    }
}
