import os
import XCTest
@testable import HealthRoadmap

final class LabReadSenderTests: XCTestCase {
    typealias Kit = UploadTestKit
    private var server = Kit.Server()

    override func setUp() {
        server = Kit.Server()
        StubHTTP.stopped = 0
    }

    private static let page = LabFileReader.Page(type: "text", content: "x", mimeType: nil)
    private static let body = Data(#"{"pages":[]}"#.utf8)

    private static func bytes(_ data: Data) -> AsyncStream<UInt8> {
        AsyncStream { continuation in
            for byte in data { continuation.yield(byte) }
            continuation.finish()
        }
    }


    /// JSON can leave U+2028, U+2029 and U+0085 unescaped. Only 0x0A ends a line.
    func testLinesEndOnlyAtNewline() async throws {
        let odd = #"{"status":200,"body":{"note":"a\#u{2028}b\#u{2029}c\#u{85}d"}}"#
        let line = try await LabReadSender.finalLine(Self.bytes(Data("{\"accepted\":true}\n\n\(odd)\n".utf8)))
        XCTAssertEqual(line, odd)
        let unended = try await LabReadSender.finalLine(Self.bytes(Data("{\"accepted\":true}\n\(odd)".utf8)))
        XCTAssertEqual(unended, odd)
        let crlf = try await LabReadSender.finalLine(Self.bytes(Data("{\"accepted\":true}\r\n\r\n\(odd)\r\n".utf8)))
        XCTAssertEqual(crlf, odd)
        let long = "{\"status\":200,\"body\":\"" + String(repeating: "é", count: 500_000) + "\"}"
        let big = try await LabReadSender.finalLine(Self.bytes(Data("{\"accepted\":true}\n\(long)\n".utf8)))
        XCTAssertEqual(big, long)
        let none = try await LabReadSender.finalLine(Self.bytes(Data("{\"accepted\":true}\n\n\n".utf8)))
        XCTAssertNil(none)
    }

    func testAStreamInPiecesKeepsItsLine() async throws {
        let odd = #"{"status":200,"body":{"note":"é\#u{2028}漢字\#u{2029}"}}"#
        Kit.serve(server) { _ in Kit.read("{\"accepted\":true}\n\n\(odd)\n", chunk: 5) }
        let outcome = try await LabReadSender(attest: Kit.client()).send(Self.body)
        XCTAssertEqual(outcome, .ended(line: odd))
    }


    func testARefusalCarriesItsStatusBodyAndType() async throws {
        let text = #"{"success":false,"error":"Busy","reason":"unavailable"}"#
        Kit.serve(server) { _ in .init(status: 503, headers: Kit.json, body: Data(text.utf8)) }
        let outcome = try await LabReadSender(attest: Kit.client()).send(Self.body)
        XCTAssertEqual(outcome, .refused(status: 503, body: text, contentType: "application/json"))
        // Dictionary key order varies by run.
        let event = UploadRunner.event(for: outcome, run: 2, id: "f0")
        XCTAssertEqual(try JSONSerialization.jsonObject(with: Data(event.utf8)) as? NSDictionary,
                       ["type": "sendFailed", "run": 2, "id": "f0", "status": 503, "body": text, "contentType": "application/json"] as NSDictionary)
    }

    func testOnly200IsAccepted() async throws {
        Kit.serve(server) { _ in .init(status: 202, headers: ["Content-Type": "application/x-ndjson"], body: Data("{\"accepted\":true}\n\(Kit.finalLine)\n".utf8)) }
        let outcome = try await LabReadSender(attest: Kit.client()).send(Self.body)
        guard case .refused(202, _, "application/x-ndjson") = outcome else { return XCTFail("\(outcome)") }
    }

    /// Send flags only when true, as the server's schema takes them.
    func testTheBodyCarriesOnlyTrueFlags() throws {
        let flags = LabReadSender.Flags(ownDates: true, undatedPrev: false, refusedRows: true)
        let body = try JSONSerialization.jsonObject(with: LabReadSender.body(pages: [Self.page], unitSystem: "si", flags: flags)) as? [String: Any]
        XCTAssertEqual(Set(body?.keys.map { $0 } ?? []), ["pages", "unitSystem", "ownDates", "refusedRows"])
    }


    /// The read deadline runs from the headers. Waiting for the App Attest lock must not count.
    func testASendQueuedBehindSlowUploadsIsNotCutOff() async throws {
        Kit.serve(server) { _ in Kit.read(delay: 0.3) }
        let sender = LabReadSender(attest: Kit.client(), readDeadline: .milliseconds(500))
        let outcomes = await withTaskGroup(of: LabReadSender.Outcome?.self) { group in
            for _ in 0..<5 { group.addTask { try? await sender.send(Self.body) } }
            return await group.reduce(into: []) { $0.append($1) }
        }
        XCTAssertEqual(outcomes, Array(repeating: .ended(line: Kit.finalLine), count: 5))
    }

    func testTheReadDeadlineCancelsTheRequest() async throws {
        let gate = StubHTTP.Gate()
        Kit.serve(server) { _ in Kit.read(gate: gate) }
        let outcome = try await LabReadSender(attest: Kit.client(), readDeadline: .milliseconds(300)).send(Self.body)
        XCTAssertEqual(outcome, .local(.timeout))
        try await Kit.until("cancelled") { StubHTTP.stopped >= 1 }
        gate.open()
    }

    func testASendCancelledWhileWaitingForTheLockNeverSigns() async throws {
        let gate = StubHTTP.Gate()
        Kit.serve(server) { _ in .init(status: 200, headers: ["Content-Type": "application/x-ndjson"], body: Data("\(Kit.finalLine)\n".utf8), gate: gate) }
        let attest = Kit.Attest()
        let sender = LabReadSender(attest: Kit.client(attest))
        let first = Task { try await sender.send(Self.body) }
        try await Kit.until("the first holds the lock") { self.server.count == 1 }
        let second = Task { try await sender.send(Self.body) }
        try await Task.sleep(for: .milliseconds(100))
        second.cancel()
        let cancelled: Bool
        do { _ = try await second.value; cancelled = false } catch { cancelled = error is CancellationError }
        XCTAssertTrue(cancelled)
        gate.open()
        _ = try await first.value
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(attest.made.withLock { $0 }, 1, "the cancelled send never signed")
        XCTAssertEqual(server.count, 1)
    }
}
