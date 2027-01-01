import XCTest
@testable import HealthRoadmap

@MainActor
final class EngineThreadTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appending(path: "Engine Thread \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDown() async throws {
        try? FileManager.default.removeItem(at: folder)
        UnitChoices().save()
    }

    func testThePlanAnEditAndMyDataNeverBlockTheMainThread() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let weight = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" })
        let other = store.myData?.unitSystem == "si" ? "conventional" : "si"

        await XCTAssertSaved(await store.apply(.profile(sex: "male", birthYear: 1970, birthMonth: 6, height: 178)))
        await XCTAssertSaved(await store.applyNow(.add(metric: "weight", value: 80, day: "2026-10-20")))
        let before = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" }?.unit)
        await store.switchUnits(for: weight, to: other).value
        await store.showPhone().value
        guard case .planned(let tiles, let sections) = store.plan else { return XCTFail("the store keeps the plan with My data") }
        XCTAssertFalse(sections.isEmpty)
        let shown = try XCTUnwrap(store.myData?.vitals.first { $0.metric == "weight" }?.unit)
        XCTAssertNotEqual(shown, before)
        XCTAssertEqual(tiles.first { $0.key == "ibw" }?.unit, shown, "the plan's weight tile is in the weight's units")

    }

    func testHistoryNumbersConversionsTheTrialAndChatNeverBlockTheMainThread() async throws {
        let engine = try HealthEngine()
        let store = try RecordStore(folder: folder, engine: engine, deviceId: "test")
        let chat = ChatHistoryStore(engine: engine, folder: folder, deviceId: "test")

        await XCTAssertSaved(await store.apply(.add(metric: "weight", value: 80, day: "2026-10-20")))
        let history = await store.chart(for: "weight")?.history
        XCTAssertEqual(history?.rows.map(\.value), ["80.0"])
        XCTAssertEqual(TypedNumber.read("3,4"), 3.4)
        let pounds = await store.convert(70, metric: "weight", from: "si", to: "conventional")
        XCTAssertEqual(pounds?.text, "154")
        await chat.record(ChatExchange(conversationId: "c1", isNew: true, userText: "What is ApoB?", assistantText: "A count.", isFallback: false), askedAt: ChatHistoryStore.erasures)
        XCTAssertEqual(chat.conversations.map(\.id), ["c1"])
        let messages = await chat.open("c1").value
        XCTAssertEqual(messages?.count, 2)
        await chat.delete("c1").value
        XCTAssertEqual(chat.conversations, [])

    }

    func testLaunchNeverBlocksTheMainThreadAndTheAttachLandsFirst() async throws {
        let engine = try await EngineBoot(folder: nil, bundled: BundledEngine(), foreground: true).start().engine
        let store = try await RecordStore.open(folder: folder, engine: engine, deviceId: "test")
        XCTAssertNotNil(store.myData, "the record was read and drawn before the store was handed out")
        let tokens = TokenStore(service: "test.\(UUID().uuidString)")
        let sync = CloudSync(engine: engine, store: store, oauth: OAuthClient(tokens: tokens, session: StubHTTP.session()))
        let attached = try await engine.perform { $0.natives.cloud === sync }
        XCTAssertTrue(attached, "the attach was queued ahead of this call")
    }

    func testTheEngineRunsOnItsOwnQueue() async throws {
        let engine = try HealthEngine()
        let onMain = await engine.onMainThread()
        XCTAssertFalse(onMain, "an awaited engine call runs off the main thread")
        let off = engine.blocking { engine in
            dispatchPrecondition(condition: .onQueue(engine.queue))
            return !Thread.isMainThread
        }
        XCTAssertTrue(off)
        XCTAssertNoThrow(try engine.blocking { try $0.newRecord(now: .now, deviceId: "test") })
    }

    /// While main waits in `blocking`, `main.sync` would deadlock.
    /// Engine natives run off main, so `MainActor.assumeIsolated` would trap.
    func testTheNativesNeverWaitOnTheMainThread() throws {
        let source = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .appending(path: "HealthRoadmap/Engine/EngineNatives.swift")
        guard FileManager.default.fileExists(atPath: source.path(percentEncoded: false)) else {
            throw XCTSkip("The app's sources are not on this device (a real iPhone); the simulator run checks them.")
        }
        let text = try String(contentsOf: source, encoding: .utf8)
        XCTAssertFalse(text.contains("main.sync"))
        XCTAssertFalse(text.contains("assumeIsolated"))
        XCTAssertTrue(text.contains("DispatchQueue.main.async"), "news goes to the main thread without waiting")
    }
}
