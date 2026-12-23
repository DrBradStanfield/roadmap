#if DEBUG
import Foundation
import UIKit

/// DEBUG only: with `--demo-record --demo-inbox <count>`, the demo record syncs with a pretend Dropbox kept on disk, whose
/// Inbox holds that many synthetic reports, and a pretend server reads them. Nothing leaves the simulator. The pretend
/// Dropbox outlives a relaunch, so a UI test can agree, save, and see that nothing is asked or offered again.
enum DemoInbox {
    static let argument = "--demo-inbox"
    static let folder = "Demo Inbox"
    static let isOn = DemoRecord.isOn && count != nil

    private static let count: Int? = {
        let arguments = ProcessInfo.processInfo.arguments
        guard let at = arguments.firstIndex(of: argument), arguments.indices.contains(at + 1) else { return nil }
        return Int(arguments[at + 1])
    }()

    /// Signs in on the first launch only, so a Disconnect lasts.
    static func prepare(in folder: URL) throws {
        guard isOn else { return }
        let first = !FileManager.default.fileExists(atPath: cloud.path)
        try FileManager.default.createDirectory(at: cloud, withIntermediateDirectories: true)
        for n in 1...max(count ?? 1, 1) where !FileManager.default.fileExists(atPath: report(n).path) { try pdf(n).write(to: report(n)) }
        guard first else { return }
        try Data(DemoSample.json.utf8).write(to: record)
        try DemoRecord.tokens.save(OAuthTokens(accessToken: "demo-token", refreshToken: "demo", expiresAt: .distantFuture), for: .dropbox)
        let files = SyncFiles(folder: folder)
        try files.write("demo-account", to: files.account)
        try files.write(CloudProvider.dropbox.rawValue, to: files.provider)
    }

    static let sender: LabReadSender = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [Net.self]
        return LabReadSender(attest: AppAttestClient(session: URLSession(configuration: configuration), service: Attest(),
                                                     keys: KeyStore(read: { "demo" }, save: { _ in }, delete: {})))
    }()

    private struct Attest: AttestService {
        let isSupported = true
        func generateKey() async throws -> String { "demo" }
        func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data { Data() }
        func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data { Data() }
    }

    private static let cloud = URL.applicationSupportDirectory.appending(path: "Demo Inbox Cloud")
    private static let record = cloud.appending(path: "record.json")
    private static func report(_ n: Int) -> URL { cloud.appending(path: "Blood test \(n).pdf") }

    private static func pdf(_ n: Int) -> Data {
        UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 400, height: 300)).pdfData { page in
            page.beginPage()
            NSString(string: "Synthetic blood test report number \(n), made for a demo. No person's results.")
                .draw(in: CGRect(x: 20, y: 20, width: 360, height: 200), withAttributes: [.font: UIFont.systemFont(ofSize: 12)])
        }
    }

    final class Net: URLProtocol, @unchecked Sendable {
        override class func canInit(with request: URLRequest) -> Bool { true }
        override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
        override func stopLoading() {}

        override func startLoading() {
            let (status, headers, body) = answer()
            // Long enough to see the line while a report is read. A slow listing lets a UI test open Settings before the question.
            let wait = switch request.url?.path {
            case LabReadSender.path: 1.0
            case "/2/files/list_folder": ProcessInfo.processInfo.arguments.contains("--demo-inbox-slow") ? 8 : 0.05
            default: 0.05
            }
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!
            DispatchQueue.global().asyncAfter(deadline: .now() + wait) { [self] in
                client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
                client?.urlProtocol(self, didLoad: body)
                client?.urlProtocolDidFinishLoading(self)
            }
        }

        private func answer() -> (Int, [String: String], Data) {
            let argument = request.value(forHTTPHeaderField: "Dropbox-API-Arg").flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
            let path = argument?["path"] as? String ?? ""
            switch request.url?.path ?? "" {
            case "/2/files/create_folder_v2":
                return (200, [:], Data("{}".utf8))
            case "/2/files/list_folder":
                return (200, [:], json(["has_more": false, "cursor": "end", "entries": reports.map { n in
                    let bytes = (try? Data(contentsOf: DemoInbox.report(n))) ?? Data()
                    return [".tag": "file", "id": "id:\(n)", "name": DemoInbox.report(n).lastPathComponent, "rev": "\(n)", "size": bytes.count,
                            "content_hash": ManifestCheck.sha256(bytes)]
                }]))
            case "/2/files/download":
                if path == "/health-roadmap.json", let text = try? Data(contentsOf: DemoInbox.record) {
                    return (200, ["Dropbox-API-Result": #"{"rev":"\#(rev(text))"}"#], text)
                }
                let id = path.replacingOccurrences(of: "rev:", with: "").replacingOccurrences(of: "id:", with: "")
                guard let n = Int(id), let bytes = try? Data(contentsOf: DemoInbox.report(n)) else { return (409, [:], Data(#"{"error_summary":"path/not_found/"}"#.utf8)) }
                return (200, ["Dropbox-API-Result": #"{"id":"id:\#(n)","rev":"\#(n)"}"#, "Content-Type": "application/pdf"], bytes)
            case "/2/files/upload":
                guard path == "/health-roadmap.json" else { return (200, [:], Data("{}".utf8)) }
                let mode = argument?["mode"] as? [String: Any]
                let now = (try? Data(contentsOf: DemoInbox.record)).map(rev)
                guard mode?["update"] as? String == now else { return (409, [:], Data(#"{"error_summary":"path/conflict/"}"#.utf8)) }
                let text = sent()
                try? text.write(to: DemoInbox.record, options: .atomic)
                return (200, [:], json(["rev": rev(text)]))
            case LabReadSender.path:
                let text = String(decoding: sent(), as: UTF8.self)
                let n = reports.first { text.contains("report number \($0),") } ?? 1
                let day = String(format: "2026-12-%02d", 9 + n)
                let data = #"{"classification":"lab_report","reportDate":"\#(day)","values":[{"metric":"ldl","valueSI":2.\#(n),"displayValue":2.\#(n),"displayUnit":"mmol/L","displaySystem":"si","confidence":"high"},{"metric":"hba1c","valueSI":3\#(n),"displayValue":3\#(n),"displayUnit":"mmol/mol","displaySystem":"si","confidence":"high"}],"additionalValues":[],"unrecognized":[],"document":null}"#
                return (200, ["Content-Type": "application/x-ndjson"], Data(#"{"status":200,"body":{"success":true,"data":\#(data)}}"#.utf8))
            default:
                return (404, [:], Data())
            }
        }

        private var reports: [Int] { (1...9).filter { FileManager.default.fileExists(atPath: DemoInbox.report($0).path) } }
        private func json(_ object: [String: Any]) -> Data { Data(EngineNatives.json(object).utf8) }
        private func rev(_ text: Data) -> String { String(ManifestCheck.sha256(text).prefix(12)) }

        private func sent() -> Data {
            guard let stream = request.httpBodyStream else { return request.httpBody ?? Data() }
            stream.open()
            defer { stream.close() }
            var (body, buffer) = (Data(), [UInt8](repeating: 0, count: 65_536))
            while true {
                let read = stream.read(&buffer, maxLength: buffer.count)
                guard read > 0 else { return body }
                body.append(buffer, count: read)
            }
        }
    }
}
#endif
