import Foundation

/// Never trust a file here without checking it again.
struct EngineFolder {
    struct State: Codable, Equatable {
        /// The highest version ever accepted here. Nothing at or below it is fetched again.
        var highWater = 0
        /// The highest `minVersion` a signed manifest has set. Nothing below it loads.
        var floor = 0
        /// Versions that failed a check, a self-test or a launch. Never tried again.
        var bad: [Int] = []
        /// Only versions that passed a foreground launch load in the background.
        var proven: [Int] = []
        /// Set before the first foreground load and cleared when it passes.
        /// Still set at a later launch means that load crashed or hung.
        var trying: Int?
        var lastCheck: Date?

        init() {}

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            highWater = try c.decodeIfPresent(Int.self, forKey: .highWater) ?? 0
            floor = try c.decodeIfPresent(Int.self, forKey: .floor) ?? 0
            bad = try c.decodeIfPresent([Int].self, forKey: .bad) ?? []
            proven = try c.decodeIfPresent([Int].self, forKey: .proven) ?? []
            trying = try c.decodeIfPresent(Int.self, forKey: .trying)
            lastCheck = try c.decodeIfPresent(Date.self, forKey: .lastCheck)
        }
    }

    struct Staged {
        let version: Int
        let bundle: Data
        let manifest: Data
        let signature: Data
    }

    let url: URL
    let watermark: EngineWatermark

    static func live() throws -> EngineFolder {
        try EngineFolder(base: .applicationSupportDirectory)
    }

    init(base: URL, watermark: EngineWatermark = .live) throws {
        self.watermark = watermark
        var folder = base.appending(path: "Engine", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        url = folder
    }

    private var stateFile: URL { url.appending(path: "state.json") }

    /// If the state cannot be read, change nothing and run the bundled engine.
    /// Losing or replacing the file must never lower `highWater` or `floor` below the Keychain marks.
    func readState(bundled: Int) throws -> State {
        let marks = watermark.read()
        guard FileManager.default.fileExists(atPath: stateFile.path(percentEncoded: false)) else {
            var fresh = State()
            fresh.highWater = marks.highWater
            fresh.floor = marks.floor
            return fresh
        }
        let data = try Data(contentsOf: stateFile)
        if var state = try? JSONDecoder().decode(State.self, from: data) {
            state.highWater = max(state.highWater, marks.highWater)
            state.floor = max(state.floor, marks.floor)
            return state
        }
        // Corrupt state loses the record of bad versions. Delete every staged version.
        try? FileManager.default.moveItem(at: stateFile, to: url.appending(path: "state.corrupt-\(UUID().uuidString).json"))
        for version in stagedVersions() { remove(version) }
        var fresh = State()
        fresh.highWater = max(marks.highWater, bundled)
        fresh.floor = marks.floor
        try write(fresh)
        return fresh
    }

    func write(_ state: State) throws {
        try JSONEncoder().encode(state).write(to: stateFile, options: .atomic)
        watermark.raise(highWater: state.highWater, floor: state.floor)
    }

    func stagedVersions() -> [Int] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: url.path(percentEncoded: false))) ?? []
        return names.compactMap { $0.hasSuffix(".js") ? Int($0.dropLast(3)) : nil }.sorted(by: >)
    }

    func read(_ version: Int) throws -> Staged {
        Staged(
            version: version,
            bundle: try Data(contentsOf: file(version, "js")),
            manifest: try Data(contentsOf: file(version, "manifest.json")),
            signature: try Data(contentsOf: file(version, "manifest.sig"))
        )
    }

    /// Write the bundle last. Its .js file marks the version as staged.
    func stage(_ staged: Staged) throws {
        try staged.manifest.write(to: file(staged.version, "manifest.json"), options: .atomic)
        try staged.signature.write(to: file(staged.version, "manifest.sig"), options: .atomic)
        try staged.bundle.write(to: file(staged.version, "js"), options: .atomic)
    }

    func remove(_ version: Int) {
        for kind in ["js", "manifest.json", "manifest.sig"] { try? FileManager.default.removeItem(at: file(version, kind)) }
    }

    private func file(_ version: Int, _ kind: String) -> URL {
        url.appending(path: "\(version).\(kind)")
    }
}
