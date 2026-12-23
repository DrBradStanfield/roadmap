import Foundation
import XCTest
@testable import HealthRoadmap

/// A JSValue never leaves the engine's queue.
extension HealthEngine {
    func settleScript(_ script: String) async throws -> String {
        try await settle(evaluate(script)) { $0.isUndefined ? "" : $0.toString() }
    }

    func number(from text: String) throws -> Double? {
        try JSONDecoder().decode(Double?.self, from: Data(call("numberJson", [text]).utf8))
    }

    /// Run on the engine's executor. `queue.sync` could run JavaScript on main.
    /// The engine queue must never wait on main while main waits here.
    nonisolated func blocking<T>(_ body: (isolated HealthEngine) throws -> T) throws -> T {
        try withoutActuallyEscaping(body) { body in
            try hop(unsafeBitCast(body, to: ((HealthEngine) throws -> T).self))
        }
    }

    nonisolated func blocking<T>(_ body: (isolated HealthEngine) -> T) -> T {
        withoutActuallyEscaping(body) { body in
            try! hop(unsafeBitCast(body, to: ((HealthEngine) -> T).self))
        }
    }

    private nonisolated func hop<T>(_ body: @escaping (HealthEngine) throws -> T) throws -> T {
        let work = BlockingWork(body)
        let done = DispatchSemaphore(value: 0)
        queue.async { work.run(self); done.signal() }
        done.wait()
        return try work.result!.get()
    }

    func myData(recordJSON: String, now: Date, deviceId: String, units: String = "{}") throws -> MyData {
        try screen(recordJSON: recordJSON, now: now, deviceId: deviceId, units: units).myData
    }

    func planView(record: String, units: String, now: Date, deviceId: String) throws -> (sections: [PlanSection], tiles: [StatTile]) {
        let plan = try screen(recordJSON: record, now: now, deviceId: deviceId, units: units).plan
        guard case .planned(let tiles, let sections) = plan else { throw EngineError.callFailed("not planned: \(plan)") }
        return (sections, tiles)
    }

    func onMainThread() -> Bool {
        dispatchPrecondition(condition: .onQueue(queue))
        return Thread.isMainThread
    }
}

/// An XCTest assertion's autoclosure cannot wait.
@MainActor
func XCTAssertSaved(_ result: @autoclosure () async -> RecordStore.ApplyResult, _ message: String = "", file: StaticString = #filePath, line: UInt = #line) async {
    let result = await result()
    XCTAssertEqual(result, .saved(), message, file: file, line: line)
}

extension RecordStore {
    /// The app must load the phone's file off the main thread.
    convenience init(folder: URL, engine: HealthEngine, deviceId: String) throws {
        let (file, units) = (RecordStore.file(in: folder), UnitChoices.saved().json)
        let loaded = try engine.blocking { try $0.loadPhone(file, deviceId: deviceId, units: units) }
        self.init(folder: folder, engine: engine, deviceId: deviceId, loaded: loaded)
    }
}

/// Release the body before `withoutActuallyEscaping` returns.
private final class BlockingWork<T>: @unchecked Sendable {
    private var body: ((HealthEngine) throws -> T)?
    private(set) var result: Result<T, Error>?

    init(_ body: @escaping (HealthEngine) throws -> T) { self.body = body }

    func run(_ engine: HealthEngine) {
        result = Result { try body!(engine) }
        body = nil
    }
}
