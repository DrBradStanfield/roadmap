import CryptoKit
import Foundation
import os

/// Picks the engine for a launch or a relaunch (Launch). An engine that runs is never swapped under its own parts.
/// The bytes checked are the bytes run: the file is read once.
struct EngineBoot: Sendable {
    let folder: EngineFolder?
    let bundled: BundledEngine
    var keys = EngineRelease.trustedKeys
    var appId = EngineRelease.appId
    var appBuild = EngineRelease.appBuild
    var session: URLSession = EngineHTTP.shared
    /// False when iOS started the app in the background (a Health delivery): then no
    /// engine is tried for the first time, and a crash cannot count against one.
    var foreground: Bool

    struct Choice {
        let engine: HealthEngine
        /// The downloaded version running, nil for the bundled engine.
        let version: Int?
        /// Read once here, off the main thread.
        let words: ResolvedWords
    }

    private static let log = Logger(subsystem: "com.drstanfield.healthroadmap", category: "engine-update")

    @MainActor
    func start() async throws -> Choice {
        let (choice, trial) = try await pick()
        if let trial, let folder { choice.engine.trial = EngineTrial(version: trial, folder: folder, bundled: bundled.facts.version) }
        return choice
    }

    @concurrent
    private func pick() async throws -> (Choice, trial: Int?) {
        if let picked = await downloaded() { return picked }
        let engine = try HealthEngine(source: bundled.source, sourceURL: bundled.url, session: session)
        return (Choice(engine: engine, version: nil, words: await engine.words()), nil)
    }

    private func downloaded() async -> (Choice, trial: Int?)? {
        // Unreadable before first unlock: not now, and nothing is marked.
        let bundledVersion = bundled.facts.version
        guard let folder, var state = try? folder.readState(bundled: bundledVersion) else { return nil }

        // A background launch leaves an unfinished trial for the next foreground launch.
        if foreground, let trying = state.trying {
            Self.log.notice("engine \(trying, privacy: .public) did not finish its trial launch: marked bad")
            state.bad.append(trying)
            state.trying = nil
        }
        for version in folder.stagedVersions() where version <= bundledVersion || version < state.floor || state.bad.contains(version) {
            folder.remove(version)
        }
        state.proven.removeAll { $0 <= bundledVersion }
        guard (try? folder.write(state)) != nil else { return nil }

        for version in folder.stagedVersions() where foreground || state.proven.contains(version) {
            // Unreadable now (protected data): try another launch, never mark it.
            guard let staged = try? folder.read(version) else { return nil }
            let trial = foreground && !state.proven.contains(version)
            if trial {
                state.trying = version
                guard (try? folder.write(state)) != nil else { return nil }
            }
            do {
                let engine = try await load(staged, floor: state.floor)
                Self.log.notice("running downloaded engine \(version, privacy: .public)")
                return (Choice(engine: engine, version: version, words: await engine.words()), trial ? version : nil)
            } catch {
                Self.log.error("engine \(version, privacy: .public) refused: \(String(describing: error), privacy: .public)")
                state.trying = nil
                state.bad.append(version)
                try? folder.write(state)
                folder.remove(version)
            }
        }
        return nil
    }

    enum LoadFailure: Error {
        case wrongVersion, hashMismatch, notText
    }

    // Recheck the manifest's signature and fields and the bundle hash before running downloaded code.
    func load(_ staged: EngineFolder.Staged, floor: Int) async throws -> HealthEngine {
        let expect = ManifestCheck.Expect(
            appId: appId, appBuild: appBuild, schemaVersion: bundled.facts.schemaVersion,
            above: bundled.facts.version, floor: floor, now: nil
        )
        let manifest = try ManifestCheck.verify(staged.manifest, signature: ManifestCheck.signature(staged.signature), keys: keys, expect: expect)
        guard manifest.version == staged.version else { throw LoadFailure.wrongVersion }
        guard staged.bundle.count == manifest.size, ManifestCheck.sha256(staged.bundle) == manifest.sha256 else { throw LoadFailure.hashMismatch }
        guard let source = String(data: staged.bundle, encoding: .utf8) else { throw LoadFailure.notText }

        // Quarantine first: no network, no token, a phone file in memory.
        let quarantine = try HealthEngine(source: source, sourceURL: nil, session: session, quarantined: true)
        try await quarantine.perform { engine in
            engine.attach(nil, phone: PhoneFiles(record: nil, pending: nil))
            try EngineSelfTest.run(engine, version: manifest.version, schemaVersion: manifest.schemaVersion)
        }
        return try HealthEngine(source: source, sourceURL: folder?.url.appending(path: "\(manifest.version).js"), session: session)
    }
}

/// Keep the trial mark through drawing and planning the user's own record so crashes and hangs count.
/// Confirm on a plan or health-core's PlanError, never when the plan threw.
@MainActor
final class EngineTrial {
    let version: Int
    private let folder: EngineFolder
    private let bundled: Int
    private(set) var confirmed = false

    init(version: Int, folder: EngineFolder, bundled: Int) {
        self.version = version
        self.folder = folder
        self.bundled = bundled
    }

    // Confirm only after the state is written. Retry a failed write at the next draw.
    func confirm() {
        guard !confirmed, var state = try? folder.readState(bundled: bundled) else { return }
        if state.trying == version { state.trying = nil }
        if !state.proven.contains(version) { state.proven.append(version) }
        guard (try? folder.write(state)) != nil else { return }
        confirmed = true
        // Keep one proven fallback and all above it. A launch tries versions from the top, so what goes was behind a proven one.
        let fallback = folder.stagedVersions().first { $0 < version && state.proven.contains($0) && !state.bad.contains($0) }
        guard let fallback else { return }
        for old in folder.stagedVersions() where old < fallback { folder.remove(old) }
    }

    /// Ends a trial with no crash and no draw. `bad`: the engine failed on a record that read well. Otherwise it is tried again.
    func stop(bad: Bool) {
        guard !confirmed, var state = try? folder.readState(bundled: bundled), state.trying == version else { return }
        state.trying = nil
        if bad { state.bad.append(version) }
        guard (try? folder.write(state)) != nil else { return }
        if bad { folder.remove(version) }
    }
}
