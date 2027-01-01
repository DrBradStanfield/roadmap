import CryptoKit
import Foundation
import os

/// Update requests send no health data, device ID or cookies.
/// Verify the manifest before fetching the bundle. Staging changes nothing that runs: a launch or a relaunch (Launch) picks it up.
@MainActor
final class EngineUpdater {
    enum Outcome: Equatable {
        case notDue, busy, upToDate, staged(Int), refused(String), failed
    }

    private let folder: EngineFolder
    private let bundled: BundledEngine.Facts
    private let session: URLSession
    private let base: URL
    private let keys: [String: Curve25519.Signing.PublicKey]
    private let appId: String
    private let appBuild: Int
    private let now: @Sendable () -> Date
    private(set) var running = false
    /// The server's name for the last manifest this updater verified. In memory only: nothing about past checks is kept.
    private var seen: String?

    private static let log = Logger(subsystem: "com.drstanfield.healthroadmap", category: "engine-update")

    init(folder: EngineFolder, bundled: BundledEngine.Facts, session: URLSession = EngineUpdater.session(),
         base: URL = EngineRelease.baseURL, keys: [String: Curve25519.Signing.PublicKey] = EngineRelease.trustedKeys,
         appId: String = EngineRelease.appId, appBuild: Int = EngineRelease.appBuild, now: @escaping @Sendable () -> Date = Date.init) {
        self.folder = folder
        self.bundled = bundled
        self.session = session
        self.base = base.appending(path: "bridge-\(EngineRelease.bridge)/")
        self.keys = keys
        self.appId = appId
        self.appBuild = appBuild
        self.now = now
    }

    static func session() -> URLSession {
        let configuration = EngineHTTP.configuration()
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 60
        return URLSession(configuration: configuration, delegate: NoRedirects.shared, delegateQueue: nil)
    }

    /// `asked`: a person asked, so the time since the last check does not count.
    @discardableResult
    func checkIfDue(asked: Bool = false, every interval: TimeInterval = EngineRelease.checkInterval()) async -> Outcome {
        await alone {
            let outcome = await check(asked: asked, every: interval)
            switch outcome {
            case .upToDate, .staged, .refused: keepCheckTime()
            // A dead network waits its turn too. A check cut short because the app left the screen does not count.
            case .failed: if !Task.isCancelled { keepCheckTime() }
            case .notDue, .busy: break
            }
            if outcome != .notDue { Self.log.notice("engine update check: \(String(describing: outcome), privacy: .public)") }
            return outcome
        } ?? .busy
    }

    /// How long until a check is due. A minute at least, so a phone that cannot keep the time of a check never checks nonstop.
    func untilDue(every interval: TimeInterval) -> Duration {
        let last = (try? folder.readState(bundled: bundled.version))?.lastCheck
        return .seconds(max(60, min(interval, last.map { interval - now().timeIntervalSince($0) } ?? interval)))
    }

    /// Checks and choices of an engine run one at a time: a choice never reads the folder while a download is being
    /// staged in it. Nil when one is running.
    func alone<T>(_ body: () async -> T) async -> T? {
        guard !running else { return nil }
        running = true
        defer { running = false }
        return await body()
    }

    /// The newest engine on the phone that may take over from `version`.
    func newer(than version: Int) -> Int? {
        guard let state = try? folder.readState(bundled: bundled.version) else { return nil }
        return folder.stagedVersions().first { $0 > max(version, bundled.version) && $0 >= state.floor && !state.bad.contains($0) }
    }

    private enum Start: Sendable { case stop(Outcome), go(EngineFolder.State, Date, seen: String?) }

    @concurrent
    nonisolated private func check(asked: Bool, every interval: TimeInterval) async -> Outcome {
        let state: EngineFolder.State, time: Date, seen: String?
        switch await start(asked: asked, every: interval) {
        case .stop(let outcome): return outcome
        case .go(let read, let at, let tag): (state, time, seen) = (read, at, tag)
        }

        let manifestBytes: Data, tag: String?
        switch await get("manifest.json", limit: EngineRelease.maxSmallBytes, unless: seen) {
        case .unchanged: return .upToDate
        case .body(let data, let etag): (manifestBytes, tag) = (data, etag)
        case nil: return .failed
        }
        guard case .body(let signatureFile, _) = await get("manifest.sig", limit: EngineRelease.maxSmallBytes) else { return .failed }
        let expect = ManifestCheck.Expect(
            appId: appId, appBuild: appBuild, schemaVersion: bundled.schemaVersion,
            above: max(bundled.version, state.highWater), floor: state.floor, now: time
        )
        let manifest: EngineManifest
        do {
            manifest = try ManifestCheck.verify(manifestBytes, signature: ManifestCheck.signature(signatureFile), keys: keys, expect: expect)
        } catch ManifestCheck.Refusal.notNewer {
            await remember(tag)
            return .upToDate
        } catch {
            return .refused(String(describing: error))
        }

        guard case .body(let bundle, _) = await get("\(manifest.sha256).js", limit: manifest.size) else { return .failed }
        guard bundle.count == manifest.size, ManifestCheck.sha256(bundle) == manifest.sha256 else { return .refused("hashMismatch") }

        do {
            try folder.stage(EngineFolder.Staged(version: manifest.version, bundle: bundle, manifest: manifestBytes, signature: signatureFile))
            try await record(version: manifest.version, minVersion: manifest.minVersion)
        } catch {
            return .failed
        }
        await remember(tag)
        return .staged(manifest.version)
    }

    private func remember(_ tag: String?) { seen = tag }

    private func start(asked: Bool, every interval: TimeInterval) -> Start {
        guard let state = try? folder.readState(bundled: bundled.version) else { return .stop(.failed) }
        let time = now()
        if !asked, let last = state.lastCheck, time.timeIntervalSince(last) < interval, time >= last { return .stop(.notDue) }
        return .go(state, time, seen: seen)
    }

    /// Each state read and its write must stay on MainActor without suspension
    /// so neither the check nor EngineTrial.confirm() overwrites the other.
    private func keepCheckTime() {
        guard var latest = try? folder.readState(bundled: bundled.version) else { return }
        latest.lastCheck = now()
        try? folder.write(latest)
    }

    /// Read again because a trial may have been confirmed during the download.
    /// Owns only highWater and floor.
    private func record(version: Int, minVersion: Int) throws {
        var latest = try folder.readState(bundled: bundled.version)
        latest.highWater = max(latest.highWater, version)
        latest.floor = max(latest.floor, minVersion)
        try folder.write(latest)
    }

    private enum Answer: Sendable { case unchanged, body(Data, tag: String?) }

    /// `tag`: the server answers 304 and sends nothing when it still serves that one.
    @concurrent
    nonisolated private func get(_ name: String, limit: Int, unless tag: String? = nil) async -> Answer? {
        var request = URLRequest(url: base.appending(path: name))
        request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        if let tag { request.setValue(tag, forHTTPHeaderField: "If-None-Match") }
        guard let (bytes, answer) = try? await session.bytes(for: request, delegate: NoRedirects.shared),
              let response = answer as? HTTPURLResponse
        else { return nil }
        if tag != nil, response.statusCode == 304 { return .unchanged }
        guard response.statusCode == 200, response.expectedContentLength <= Int64(limit) else { return nil }
        var data = Data()
        data.reserveCapacity(min(limit, EngineRelease.maxBundleBytes))
        do {
            for try await byte in bytes {
                data.append(byte)
                if data.count > limit { return nil }
            }
        } catch {
            return nil
        }
        return .body(data, tag: response.value(forHTTPHeaderField: "ETag"))
    }
}
