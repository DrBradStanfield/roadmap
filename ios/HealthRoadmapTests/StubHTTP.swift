import Foundation
@testable import HealthRoadmap

/// One static handler at a time: tests using StubHTTP must run serially.
final class StubHTTP: URLProtocol {
    struct Answer {
        var status = 200
        var headers: [String: String] = [:]
        var body = Data()
        var hang = false
        var offline = false
        var failure: URLError.Code?
        // Seconds. Ignored when either gate is set.
        var delay: TimeInterval = 0
        /// Holds headers and body until opened.
        var gate: Gate?
        // Sends headers at once and holds the body until opened. Takes precedence over gate.
        var bodyGate: Gate?
        /// Bytes per chunk.
        var chunk: Int?
    }

    private func load(_ answer: Answer) {
        guard let chunk = answer.chunk, chunk > 0 else {
            client?.urlProtocol(self, didLoad: answer.body)
            return
        }
        var at = answer.body.startIndex
        while at < answer.body.endIndex {
            let end = min(at + chunk, answer.body.endIndex)
            client?.urlProtocol(self, didLoad: answer.body.subdata(in: at..<end))
            at = end
        }
    }

    // Once the gate opens, later answers pass immediately.
    final class Gate: @unchecked Sendable {
        private let lock = NSLock()
        private var isOpen = false
        private var held: [() -> Void] = []

        func hold(_ deliver: @escaping () -> Void) {
            lock.lock()
            guard !isOpen else { lock.unlock(); return deliver() }
            held.append(deliver)
            lock.unlock()
        }

        func open() {
            lock.lock()
            isOpen = true
            let waiting = held
            held = []
            lock.unlock()
            waiting.forEach { $0() }
        }
    }

    struct Request {
        let method: String
        let url: URL
        let headers: [String: String]
        let body: Data
    }

    nonisolated(unsafe) static var handler: (Request) -> Answer = { _ in Answer(status: 500) }
    nonisolated(unsafe) static var stopped = 0

    static func session(configuration: URLSessionConfiguration = .ephemeral) -> URLSession {
        configuration.protocolClasses = [StubHTTP.self]
        return URLSession(configuration: configuration)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 65_536)
            while stream.hasBytesAvailable {
                let read = stream.read(&buffer, maxLength: buffer.count)
                if read <= 0 { break }
                body.append(buffer, count: read)
            }
            stream.close()
        }
        var headers: [String: String] = [:]
        for (name, value) in request.allHTTPHeaderFields ?? [:] { headers[name.lowercased()] = value }
        let answer = Self.handler(Request(method: request.httpMethod ?? "GET", url: request.url!, headers: headers, body: body))
        if answer.hang { return }
        if answer.offline || answer.failure != nil {
            client?.urlProtocol(self, didFailWithError: URLError(answer.failure ?? .notConnectedToInternet))
            return
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: answer.status, httpVersion: "HTTP/1.1", headerFields: answer.headers)!
        // A session that follows the redirect sends a new request here. One that refuses gets the 3xx.
        if (300..<400).contains(answer.status), let location = answer.headers["Location"], let target = URL(string: location) {
            client?.urlProtocol(self, wasRedirectedTo: URLRequest(url: target), redirectResponse: response)
        }
        let deliver = { [self] in
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            load(answer)
            client?.urlProtocolDidFinishLoading(self)
        }
        if let gate = answer.bodyGate {
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            let later = EngineQueueOnly { [self] in
                load(answer)
                client?.urlProtocolDidFinishLoading(self)
            }
            gate.hold { later.value() }
        } else if let gate = answer.gate {
            let later = EngineQueueOnly(deliver)
            gate.hold { later.value() }
        } else if answer.delay > 0 {
            let later = EngineQueueOnly(deliver)
            DispatchQueue.global().asyncAfter(deadline: .now() + answer.delay) { later.value() }
        } else {
            deliver()
        }
    }

    override func stopLoading() {
        Self.stopped += 1
    }
}
