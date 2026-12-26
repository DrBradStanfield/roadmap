import CryptoKit
import DeviceCheck
import Foundation
import Security

/// Use one instance. The key's counter rises with each assertion.
/// Serialise signing and sending until headers arrive. The server checks the counter first.
actor AppAttestClient {
    static let shared = AppAttestClient()

    enum Failure: LocalizedError {
        case notSupported
        case server(status: Int, message: String)
        case badResponse
        /// Report the App Attest stage and code without the error's own text.
        case device(stage: String, code: String)

        var errorDescription: String? {
            switch self {
            case .notSupported: "Chat and lab upload need a device that can prove the app is genuine (Apple App Attest). This device cannot."
            case .device(let stage, let code): "This iPhone could not prove the app is genuine, so nothing was sent. Please try again. (App Attest \(stage) \(code))"
            case .server(_, let message): message
            case .badResponse: "The server's answer could not be read."
            }
        }
    }

    static func words(for error: URLError, subject: String) -> String {
        switch error.code {
        case .timedOut: "\(subject) took too long to answer. Please try again."
        case .networkConnectionLost: "The connection dropped before the answer finished. Please try again."
        default: "\(subject) could not be reached. Check your connection, then try again."
        }
    }

    private let session: URLSession
    private let service: any AttestService
    private let keys: KeyStore
    /// Reuse this launch's key even if the Keychain write failed.
    /// A 20-report ZIP must not spend 20 registrations.
    private var registered: String?
    private var busy = false
    private var waiters: [(ticket: UUID, waiter: CheckedContinuation<Void, Error>)] = []

    init(session: URLSession = URLSession(configuration: .ephemeral), service: any AttestService = AppleAttest(), keys: KeyStore = KeyStore()) {
        self.session = session
        self.service = service
        self.keys = keys
    }

    func post(_ path: String, body: Data) async throws -> (URLSession.AsyncBytes, HTTPURLResponse) {
        switch try await open(path, body: body) {
        case .open(let bytes, let http): return (bytes, http)
        case .refused(let http, let text):
            let answer = (try? JSONDecoder().decode(ErrorAnswer.self, from: text)) ?? ErrorAnswer(error: nil, reason: nil)
            throw Failure.server(status: http.statusCode, message: answer.error ?? "The server could not answer just now. Please try again later.")
        }
    }

    /// A refusal carries up to 16,385 bytes of the response body.
    enum Opened: Sendable {
        case open(URLSession.AsyncBytes, HTTPURLResponse)
        case refused(HTTPURLResponse, Data)
    }

    func open(_ path: String, body: Data) async throws -> Opened {
        try await acquire()
        defer { release() }
        // Cancellation can arrive as the lock is handed over. Never sign a cancelled request.
        try Task.checkCancellation()
        for attempt in 0..<2 {
            var request = URLRequest(url: ServerConfig.baseURL.appending(path: path))
            request.httpMethod = "POST"
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.timeoutInterval = 120
            try await sign(&request, path: path, body: body)
            let (bytes, response) = try await session.bytes(for: request)
            guard let http = response as? HTTPURLResponse else { throw Failure.badResponse }
            if (200..<300).contains(http.statusCode) { return .open(bytes, http) }
            let text = try await Self.errorText(bytes)
            let answer = try? JSONDecoder().decode(ErrorAnswer.self, from: text)
            if http.statusCode == 401, attempt == 0, let reason = answer?.reason, ["unknown_key", "stale_counter"].contains(reason) {
                if reason == "unknown_key" { keys.delete(); registered = nil }
                continue
            }
            return .refused(http, text)
        }
        throw Failure.badResponse
    }


    private func sign(_ request: inout URLRequest, path: String, body: Data) async throws {
        #if DEBUG && targetEnvironment(simulator)
        // The simulator has no App Attest. Only a local server with the bypass on
        // accepts this header. Production refuses it.
        if service is AppleAttest {
            request.setValue(Self.simulatorId(), forHTTPHeaderField: "X-App-Attest-Dev")
            return
        }
        #endif
        guard service.isSupported else { throw Failure.notSupported }
        let (keyId, assertion) = try await assertion(Data(SHA256.hash(data: Self.clientData(path: path, body: body))))
        request.setValue(keyId, forHTTPHeaderField: "X-App-Attest-Key")
        request.setValue(assertion.base64EncodedString(), forHTTPHeaderField: "X-App-Attest-Assertion")
    }

    /// The Keychain id outlives a reinstall but the key does not.
    /// iOS may report this with more than one error code.
    private func assertion(_ clientDataHash: Data) async throws -> (String, Data) {
        if let registered { return (registered, try await device("assert") { try await service.generateAssertion(registered, clientDataHash: clientDataHash) }) }
        if let stored = keys.read() {
            do { return (stored, try await service.generateAssertion(stored, clientDataHash: clientDataHash)) } catch {
                try Task.checkCancellation()
                keys.delete()
            }
        }
        let keyId = try await registerKey()
        return (keyId, try await device("assert") { try await service.generateAssertion(keyId, clientDataHash: clientDataHash) })
    }

    private func device<T: Sendable>(_ stage: String, _ call: () async throws -> T) async throws -> T {
        do { return try await call() } catch {
            try Task.checkCancellation()
            let error = error as NSError
            throw Failure.device(stage: stage, code: error.domain == DCErrorDomain ? "\(error.code)" : "\(error.domain) \(error.code)")
        }
    }

    static func clientData(path: String, body: Data) -> Data {
        let bodyHash = SHA256.hash(data: body).map { String(format: "%02x", $0) }.joined()
        return Data("POST\n\(path)\n\(bodyHash)".utf8)
    }

    private func registerKey() async throws -> String {
        let keyId = try await device("key") { try await service.generateKey() }
        let challenge = try await challenge()
        let attestation = try await device("attest") { try await service.attestKey(keyId, clientDataHash: Data(SHA256.hash(data: Data(challenge.utf8)))) }
        let body = try JSONSerialization.data(withJSONObject: ["keyId": keyId, "attestation": attestation.base64EncodedString(), "challenge": challenge])
        var request = URLRequest(url: ServerConfig.baseURL.appending(path: "/api/app/v1/attest/register"))
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            let answer = try? JSONDecoder().decode(ErrorAnswer.self, from: data)
            throw Failure.server(status: (response as? HTTPURLResponse)?.statusCode ?? 0, message: answer?.error ?? "The app could not be registered with the server.")
        }
        keys.save(keyId)
        registered = keyId
        return keyId
    }

    private func challenge() async throws -> String {
        var request = URLRequest(url: ServerConfig.baseURL.appending(path: "/api/app/v1/attest/challenge"))
        request.httpMethod = "POST"
        let (data, response) = try await session.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200,
              let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let challenge = object["challenge"] as? String
        else { throw Failure.server(status: (response as? HTTPURLResponse)?.statusCode ?? 0, message: "This is not available right now. Please try again later.") }
        return challenge
    }

    #if DEBUG && targetEnvironment(simulator)
    private static func simulatorId() -> String {
        let key = "simulatorAttestId"
        if let id = UserDefaults.standard.string(forKey: key) { return id }
        let id = "sim-" + UUID().uuidString.prefix(8).lowercased()
        UserDefaults.standard.set(id, forKey: key)
        return id
    }
    #endif


    struct ErrorAnswer: Decodable {
        let error: String?
        let reason: String?
    }

    static func errorText(_ bytes: URLSession.AsyncBytes) async throws -> Data {
        var data = Data()
        for try await byte in bytes {
            data.append(byte)
            if data.count > 16_384 { break }
        }
        return data
    }

    // Actors are re-entrant across awaits.

    private func acquire() async throws {
        try Task.checkCancellation()
        if !busy { busy = true; return }
        let ticket = UUID()
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (waiter: CheckedContinuation<Void, Error>) in
                if Task.isCancelled { waiter.resume(throwing: CancellationError()) } else { waiters.append((ticket, waiter)) }
            }
        } onCancel: {
            Task { await self.leave(ticket) }
        }
    }

    private func leave(_ ticket: UUID) {
        guard let at = waiters.firstIndex(where: { $0.ticket == ticket }) else { return }
        waiters.remove(at: at).waiter.resume(throwing: CancellationError())
    }

    private func release() {
        if waiters.isEmpty { busy = false } else { waiters.removeFirst().waiter.resume() }
    }
}

protocol AttestService: Sendable {
    var isSupported: Bool { get }
    func generateKey() async throws -> String
    func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data
    func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data
}

struct AppleAttest: AttestService {
    var isSupported: Bool { DCAppAttestService.shared.isSupported }
    func generateKey() async throws -> String { try await DCAppAttestService.shared.generateKey() }
    func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data { try await DCAppAttestService.shared.attestKey(keyId, clientDataHash: clientDataHash) }
    func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data { try await DCAppAttestService.shared.generateAssertion(keyId, clientDataHash: clientDataHash) }
}

struct KeyStore: Sendable {
    var read: @Sendable () -> String? = Keychain.read
    var save: @Sendable (String) -> Void = Keychain.save
    var delete: @Sendable () -> Void = Keychain.delete
}

enum Keychain {
    private static var query: [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.drstanfield.healthroadmap.appattest",
        kSecAttrAccount as String: "keyId",
    ] }

    static func read() -> String? {
        var item: CFTypeRef?
        var search = query
        search[kSecReturnData as String] = true
        guard SecItemCopyMatching(search as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func save(_ keyId: String) {
        delete()
        var item = query
        item[kSecValueData as String] = Data(keyId.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    static func delete() {
        SecItemDelete(query as CFDictionary)
    }
}
