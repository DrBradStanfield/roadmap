import XCTest
@testable import HealthRoadmap

final class CloudConnectionTests: XCTestCase {
    private typealias C = CloudConnection

    private let t0 = Date(timeIntervalSince1970: 1_000)
    private let t1 = Date(timeIntervalSince1970: 2_000)
    private let p = SyncProblem(kind: .unreachable)
    private let full = SyncProblem(kind: .storageFull)
    private let view = HealthEngine.CloudView(record: "{}", erase: "e", session: 9)
    private let another = "Disconnect from Dropbox first, then connect Google Drive."
    private let otherAccount = "That is a different Dropbox account from the one this iPhone syncs with. To use it, disconnect first, then connect it."

    private let phone = C.phone(attempt: 4)
    private var closed: C { .closed(.init(provider: .dropbox, attempt: 4, connectedAt: 2)) }
    private var opening: C { .opening(.init(provider: .dropbox, attempt: 4, connectedAt: 2, firstConnect: false)) }
    private var open: C { .open(.init(provider: .dropbox, attempt: 4, connectedAt: 2, session: 7, save: .clean(t0))) }
    private let closing = C.closing(.init(provider: .dropbox, attempt: 4))

    private func trying(attempt: Int = 4, first: Bool = false, tries: Int = 1, edits: Int = 0, held: C.Held = .init()) -> C {
        .opening(.init(provider: .dropbox, attempt: attempt, connectedAt: 2, firstConnect: first, tries: tries, editsSince: edits, held: held))
    }

    private func openWith(_ save: C.Save, session: Int = 7) -> C {
        .open(.init(provider: .dropbox, attempt: 4, connectedAt: 2, session: session, save: save))
    }

    private func closedWith(_ problem: SyncProblem?, attempt: Int = 4, connectedAt: Int = 2, first: Bool = false) -> C {
        .closed(.init(provider: .dropbox, attempt: attempt, connectedAt: connectedAt, firstConnect: first, problem: problem))
    }

    private var closedFirst: C { closedWith(p, first: true) }

    private func closingFirst(_ attempt: Int) -> C { .closing(.init(provider: .dropbox, attempt: attempt, firstConnect: true)) }

    private struct Row {
        let state: C
        let event: C.Event
        let next: C
        let effects: [C.Effect]
        let line: UInt
    }

    private func row(_ state: C, _ event: C.Event, _ next: C, _ effects: [C.Effect] = [], line: UInt = #line) -> Row {
        Row(state: state, event: event, next: next, effects: effects, line: line)
    }

    private func drop(_ state: C, _ events: [C.Event], line: UInt = #line) -> [Row] {
        events.map { Row(state: state, event: $0, next: state, effects: [], line: line) }
    }

    private var rows: [Row] {
        var rows: [Row] = []
        rows += drop(phone, [.launched(nil), .launched(.dropbox), .signInStarted(.googleDrive), .keepFailed(attempt: 4, p, onFile: true),
                             .openStarted, .edited, .opened(attempt: 4, session: 9, at: t1), .openFailed(attempt: 4, p),
                             .news(session: 7, .saving, at: t1), .syncStarted, .syncEnded(session: 7, .done, at: t1),
                             .eraseEnded(session: 7, .done, at: t1), .disconnectStarted, .disconnectEnded(attempt: 4), .closeFailed(attempt: 4)])
        rows += [
            row(.phone(attempt: 0), .launched(nil), .phone(attempt: 0)),
            row(.phone(attempt: 0), .launched(.dropbox), closedWith(nil, attempt: 0, connectedAt: 0)),
            row(.phone(attempt: 0), .launched(.dropbox, firstConnect: true), closedWith(nil, attempt: 0, connectedAt: 0, first: true)),
            row(.phone(attempt: 0), .launched(nil, firstConnect: true), .phone(attempt: 0)),
            row(phone, .signInReturned(key: 4, provider: .dropbox, otherAccount: false),
                .opening(.init(provider: .dropbox, attempt: 5, connectedAt: 5, firstConnect: true)), [.keep, .open(attempt: 5, firstConnect: true)]),
            row(phone, .signInReturned(key: 4, provider: .dropbox, otherAccount: true),
                .opening(.init(provider: .dropbox, attempt: 5, connectedAt: 5, firstConnect: true)), [.keep, .open(attempt: 5, firstConnect: true)]),
            row(phone, .signInReturned(key: 3, provider: .dropbox, otherAccount: false), phone, [.cancel]),
        ]

        rows += drop(closed, [.launched(.dropbox), .signInStarted(.dropbox), .keepFailed(attempt: 4, p, onFile: true), .edited,
                              .opened(attempt: 4, session: 9, at: t1), .openFailed(attempt: 4, p), .news(session: 7, .synced, at: t1),
                              .syncStarted, .syncEnded(session: 7, .done, at: t1), .eraseEnded(session: 7, .done, at: t1),
                              .disconnectEnded(attempt: 4), .closeFailed(attempt: 4)])
        rows += [
            row(closed, .signInStarted(.googleDrive), closed, [.refuse(another)]),
            row(closed, .signInReturned(key: 2, provider: .dropbox, otherAccount: false), trying(attempt: 5), [.keep, .open(attempt: 5)]),
            row(closed, .signInReturned(key: 2, provider: .googleDrive, otherAccount: false), closed, [.refuse(another)]),
            row(closed, .signInReturned(key: 1, provider: .dropbox, otherAccount: false), closed, [.cancel]),
            row(closed, .signInReturned(key: 1, provider: .googleDrive, otherAccount: false), closed, [.refuse(another)]),
            row(closed, .signInReturned(key: 0, provider: .googleDrive, otherAccount: false), closed, [.cancel]),
            row(closed, .signInReturned(key: 2, provider: .dropbox, otherAccount: true), closed, [.refuse(otherAccount)]),
            row(closedWith(p), .openStarted, trying(attempt: 5), [.open(attempt: 5)]),
            row(closed, .disconnectStarted, .closing(.init(provider: .dropbox, attempt: 5))),
            row(closedFirst, .openStarted, trying(attempt: 5, first: true), [.open(attempt: 5, firstConnect: true)]),
            row(closedFirst, .signInReturned(key: 2, provider: .dropbox, otherAccount: false), trying(attempt: 5, first: true),
                [.keep, .open(attempt: 5, firstConnect: true)]),
            row(closedFirst, .disconnectStarted, closingFirst(5)),
        ]

        rows += drop(opening, [.launched(.dropbox), .signInStarted(.dropbox), .keepFailed(attempt: 3, p, onFile: true), .openStarted,
                               .opened(attempt: 3, session: 9, at: t1), .openFailed(attempt: 3, p), .news(session: 9, .saving, at: t1),
                               .syncStarted, .syncEnded(session: 7, .done, at: t1), .eraseEnded(session: 7, .done, at: t1),
                               .disconnectEnded(attempt: 4), .closeFailed(attempt: 4)])
        let held = C.Held(news: [9: view], failures: [9: full])
        rows += [
            row(opening, .signInStarted(.googleDrive), opening, [.refuse(another)]),
            row(opening, .signInReturned(key: 2, provider: .dropbox, otherAccount: false), trying(attempt: 5), [.keep, .open(attempt: 5)]),
            row(trying(first: true), .signInReturned(key: 2, provider: .dropbox, otherAccount: false), trying(attempt: 5, first: true), [.keep, .open(attempt: 5, firstConnect: true)]),
            row(opening, .signInReturned(key: 2, provider: .googleDrive, otherAccount: false), opening, [.refuse(another)]),
            row(opening, .keepFailed(attempt: 4, p, onFile: true), closedWith(p), [.closeSession(attempt: 4), .showPhone]),
            row(opening, .keepFailed(attempt: 4, p, onFile: false), .phone(attempt: 4), [.unkeep]),
            row(trying(first: true), .keepFailed(attempt: 4, p, onFile: true), closedFirst, [.closeSession(attempt: 4), .showPhone]),
            row(trying(first: true), .keepFailed(attempt: 4, p, onFile: false), .phone(attempt: 4), [.unkeep]),
            row(trying(first: true), .openStarted, trying(first: true)),
            row(opening, .edited, trying(edits: 1)),
            row(opening, .opened(attempt: 4, session: 9, at: t1), openWith(.clean(t1), session: 9), [.remember(.dropbox)]),
            row(trying(first: true), .opened(attempt: 4, session: 9, at: t1), openWith(.clean(t1), session: 9), [.remember(.dropbox)]),
            row(trying(held: held), .opened(attempt: 4, session: 9, at: t1), openWith(.failed(full), session: 9), [.showCloud(view), .remember(.dropbox)]),
            row(trying(edits: 1), .opened(attempt: 4, session: 9, at: t1), trying(attempt: 5, tries: 2), [.open(attempt: 5, mergePhone: true)]),
            row(trying(first: true, edits: 1), .opened(attempt: 4, session: 9, at: t1), trying(attempt: 5, tries: 2), [.open(attempt: 5, mergePhone: true)]),
            row(trying(tries: 3, edits: 1), .opened(attempt: 4, session: 9, at: t1), closedWith(SyncProblem(kind: .busy)), [.closeSession(attempt: 4)]),
            row(opening, .openFailed(attempt: 4, p), closedWith(p)),
            row(trying(first: true), .openFailed(attempt: 4, p), closedFirst),
            row(opening, .news(session: 9, .failed(full), at: t1), trying(held: .init(failures: [9: full]))),
            row(trying(held: held), .news(session: 9, .synced, at: t1), trying(held: .init(news: [9: view]))),
            row(opening, .news(session: 9, .changed(view), at: t1), trying(held: .init(news: [9: view]))),
            row(opening, .disconnectStarted, .closing(.init(provider: .dropbox, attempt: 5))),
            row(trying(first: true), .disconnectStarted, closingFirst(5)),
        ]

        rows += drop(open, [.launched(.dropbox), .signInStarted(.dropbox), .keepFailed(attempt: 3, p, onFile: true), .openStarted,
                            .opened(attempt: 4, session: 9, at: t1), .openFailed(attempt: 4, p), .news(session: 9, .failed(p), at: t1),
                            .news(session: 7, .other, at: t1), .syncEnded(session: 7, .waiting, at: t1), .syncEnded(session: 9, .done, at: t1),
                            .eraseEnded(session: 9, .done, at: t1), .disconnectEnded(attempt: 4), .closeFailed(attempt: 4)])
        rows += [
            row(open, .signInStarted(.googleDrive), open, [.refuse(another)]),
            row(open, .signInReturned(key: 2, provider: .dropbox, otherAccount: false), trying(attempt: 5), [.keep, .showPhone, .open(attempt: 5)]),
            row(open, .signInReturned(key: 2, provider: .googleDrive, otherAccount: false), open, [.refuse(another)]),
            row(open, .keepFailed(attempt: 4, p, onFile: true), closedWith(p), [.closeSession(attempt: 4), .showPhone]),
            row(open, .edited, openWith(.saving)),
            row(open, .news(session: 7, .saving, at: t1), openWith(.saving)),
            row(openWith(.saving), .news(session: 7, .saved, at: t1), openWith(.clean(t1))),
            row(openWith(.saving), .news(session: 7, .synced, at: t1), openWith(.clean(t1))),
            row(open, .news(session: 7, .failed(full), at: t1), openWith(.failed(full))),
            row(open, .news(session: 7, .changed(view), at: t1), open, [.showCloud(view)]),
            row(open, .syncStarted, openWith(.saving)),
            row(openWith(.saving), .syncEnded(session: 7, .done, at: t1), openWith(.clean(t1))),
            row(openWith(.saving), .syncEnded(session: 7, .failed(p), at: t1), openWith(.failed(p))),
            row(openWith(.clean(t0)), .eraseEnded(session: 7, .failed(p), at: t1), openWith(.failed(p))),
            row(openWith(.saving), .eraseEnded(session: 7, .done, at: t1), openWith(.clean(t1))),
            row(openWith(.failed(full)), .eraseEnded(session: 7, .failed(p), at: t1), openWith(.failed(full))),
            row(open, .disconnectStarted, .closing(.init(provider: .dropbox, attempt: 5))),
        ]

        rows += drop(closing, [.launched(.dropbox), .keepFailed(attempt: 4, p, onFile: true), .openStarted, .edited,
                               .opened(attempt: 3, session: 9, at: t1), .openFailed(attempt: 3, p), .news(session: 7, .synced, at: t1),
                               .syncStarted, .syncEnded(session: 7, .done, at: t1), .eraseEnded(session: 7, .done, at: t1),
                               .disconnectEnded(attempt: 3), .closeFailed(attempt: 3)])
        rows += [
            row(closing, .signInStarted(.dropbox), closing, [.cancel]),
            row(closing, .disconnectStarted, closing, [.cancel]),
            row(closing, .signInReturned(key: 4, provider: .dropbox, otherAccount: false), closing, [.cancel]),
            row(closing, .disconnectEnded(attempt: 4), .phone(attempt: 4)),
            row(closing, .disconnectEnded(attempt: 4, close: .copied), .phone(attempt: 4, copiedFrom: .dropbox)),
            row(closing, .disconnectEnded(attempt: 4, close: .unreachable), .phone(attempt: 4)),
            row(closing, .closeFailed(attempt: 4), closedWith(nil, attempt: 4, connectedAt: 4), [.showPhone]),
            row(closingFirst(4), .closeFailed(attempt: 4), closedWith(nil, attempt: 4, connectedAt: 4, first: true), [.showPhone]),
            row(closingFirst(4), .disconnectEnded(attempt: 4), .phone(attempt: 4)),
        ]
        return rows
    }

    func testEveryCellOfTheTable_US25_AC11m() {
        for row in rows {
            let step = C.transition(row.state, row.event)
            XCTAssertEqual(step.next, row.next, "\(row.state) × \(row.event)", line: row.line)
            XCTAssertEqual(step.effects, row.effects, "\(row.state) × \(row.event)", line: row.line)
        }
        let covered = Set(rows.map { "\(Self.name(of: $0.state)) × \(Self.name(of: $0.event))" })
        let states = [phone, closed, opening, open, closing].map(Self.name(of:))
        let events: [C.Event] = [.launched(nil), .signInStarted(.dropbox), .signInReturned(key: 0, provider: .dropbox, otherAccount: false),
                                 .keepFailed(attempt: 0, p, onFile: true), .openStarted, .edited, .opened(attempt: 0, session: 0, at: t0),
                                 .openFailed(attempt: 0, p), .news(session: 0, .saving, at: t0), .syncStarted,
                                 .syncEnded(session: 0, .done, at: t0), .eraseEnded(session: 0, .done, at: t0), .disconnectStarted,
                                 .disconnectEnded(attempt: 0), .closeFailed(attempt: 0)]
        for state in states {
            for event in events.map(Self.name(of:)) {
                XCTAssertTrue(covered.contains("\(state) × \(event)"), "no row for \(state) × \(event)")
            }
        }
    }

    private static func name(of state: C) -> String {
        switch state {
        case .phone: "phone"
        case .closed: "closed"
        case .opening: "opening"
        case .open: "open"
        case .closing: "closing"
        }
    }

    private static func name(of event: C.Event) -> String {
        switch event {
        case .launched: "launched"
        case .signInStarted: "signInStarted"
        case .signInReturned: "signInReturned"
        case .keepFailed: "keepFailed"
        case .openStarted: "openStarted"
        case .edited: "edited"
        case .opened: "opened"
        case .openFailed: "openFailed"
        case .news: "news"
        case .syncStarted: "syncStarted"
        case .syncEnded: "syncEnded"
        case .eraseEnded: "eraseEnded"
        case .disconnectStarted: "disconnectStarted"
        case .disconnectEnded: "disconnectEnded"
        case .closeFailed: "closeFailed"
        }
    }

    func testDisconnectRestartsQuestionsForAnEraseInTheCopy_US25_AC16d() {
        let empty = MyData.Profile(sex: nil, birthYear: nil, birthMonth: nil, height: nil, heightUnit: "cm", feetInches: nil)
        let copied = C.transition(closing, .disconnectEnded(attempt: 4, close: .copied)).next
        let local = C.transition(closing, .disconnectEnded(attempt: 4, close: .unreachable)).next
        func change(_ connection: C, drawn: Bool = true, epoch: Int = 3, counted: CloudProvider = .dropbox,
                    sheetUp: Bool = false) -> Cover.RecordChange? {
            let erased = Cover.erasedElsewhere(connection: connection, open: drawn, countedSource: counted.rawValue,
                                               countedEpoch: 2, epoch: epoch, profile: empty)
            return Cover.onRecordChange(cover: .none, offer: .idle(asks: 0), holding: false, sheetUp: sheetUp,
                                        erasedElsewhere: erased, uncounted: drawn)
        }
        XCTAssertNil(change(copied, drawn: false))
        XCTAssertEqual(change(copied, sheetUp: true), .waitForSheets)
        XCTAssertEqual(change(copied), .erase)
        XCTAssertEqual(change(copied, epoch: 2), .takeCount)
        XCTAssertEqual(change(copied, counted: .googleDrive), .takeCount)
        XCTAssertEqual(change(local), .takeCount)
    }


    func testTheStatusOfEachState_US25_AC11m() {
        let cases: [(C, Bool, CloudSync.Status)] = [
            (phone, false, .onPhone),
            (phone, true, .onPhone),
            (closed, false, .connecting),
            (closedWith(p), true, .problem(p)),
            (opening, true, .connecting),
            (openWith(.clean(t0)), false, .synced(t0)),
            (openWith(.clean(t0)), true, .saving),
            (openWith(.saving), false, .saving),
            (openWith(.failed(full)), true, .problem(full)),
            (closing, true, .disconnecting),
        ]
        for (state, pending, status) in cases {
            XCTAssertEqual(C.status(state, pending: pending), status, "\(state), pending \(pending)")
        }
        XCTAssertEqual(SyncStatusText.headline(.disconnecting, provider: .dropbox), "Disconnecting…")
        XCTAssertEqual(SyncStatusText.disconnectFailed(.googleDrive), "Couldn't disconnect from Google Drive. Try again.")
    }


    private struct World {
        var state = C.phone(attempt: 0)
        var onFile: CloudProvider?
        /// `sync-first-connect`, written and removed where CloudSync's `keep` and `send` do.
        var firstOnFile: CloudProvider?
        var tokens: Set<CloudProvider> = []
        // `running` is the attempt of the newest open.
        var engineSession: Int?
        var running: Int?
        var nextSession = 1
        var signIns: [(key: Int, provider: CloudProvider)] = []

        mutating func send(_ event: C.Event) -> [C.Effect] {
            let effects = take(event)
            run(effects)
            return effects
        }

        mutating func take(_ event: C.Event) -> [C.Effect] {
            let step = C.transition(state, event)
            if state.firstConnect, !step.next.firstConnect { firstOnFile = nil }
            state = step.next
            return step.effects
        }

        mutating func run(_ effects: [C.Effect]) {
            for effect in effects {
                switch effect {
                case .open(let attempt, _, _): (engineSession, running) = (nil, attempt)
                case .closeSession: (engineSession, running) = (nil, nil)
                case .unkeep: tokens = []
                case .refuse, .cancel, .keep, .showPhone, .showCloud, .remember: break
                }
            }
        }
    }

    private struct Seeded: RandomNumberGenerator {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
            return z ^ (z >> 31)
        }
    }

    func testRandomRunsKeepTheFilesTheTokensAndTheEngineInStep_US25_AC11m() {
        var random = Seeded(state: 20_261_112)
        for run in 0..<1_500 {
            var world = World()
            let launched: CloudProvider? = Bool.random(using: &random) ? .dropbox : nil
            if let launched { (world.onFile, world.tokens) = (launched, [launched]) }
            if Bool.random(using: &random) { world.firstOnFile = launched }
            _ = world.send(.launched(launched, firstConnect: world.firstOnFile != nil))
            for step in 0..<40 {
                let before = world.state
                act(&world, Int.random(in: 0..<12, using: &random), &random)
                let at = "run \(run) step \(step), from \(before) to \(world.state)"
                XCTAssertEqual(world.onFile, world.state.provider, "(a) \(at)")
                XCTAssertEqual(world.tokens, Set([world.onFile].compactMap { $0 }), "(a) tokens, \(at)")
                XCTAssertEqual(world.firstOnFile, world.state.firstConnect ? world.state.provider : nil, "(d) \(at)")
                if let session = world.engineSession { XCTAssertEqual(world.state.shownSession, session, "(c) \(at)") }
                if world.state.shownSession != nil { XCTAssertEqual(world.state.shownSession, world.engineSession, "(c) shown, \(at)") }
            }
        }
    }

    private func act(_ world: inout World, _ choice: Int, _ random: inout Seeded) {
        let cloud: CloudProvider = Bool.random(using: &random) ? .dropbox : .googleDrive
        switch choice {
        case 0:
            if world.send(.signInStarted(cloud)).isEmpty { world.signIns.append((world.state.signInKey, cloud)) }
        case 1:
            guard !world.signIns.isEmpty else { return }
            let signIn = world.signIns.remove(at: Int.random(in: 0..<world.signIns.count, using: &random))
            let key = world.state.signInKey
            let effects = world.take(.signInReturned(key: signIn.key, provider: signIn.provider, otherAccount: false))
            guard effects.contains(.keep) else { return }
            XCTAssertEqual(signIn.key, key, "(b) a stale sign-in kept its tokens")
            let fails = Int.random(in: 0..<5, using: &random) == 0
            // A failed keep may stop before this file or after it.
            if world.state.firstConnect, !fails || Bool.random(using: &random) { world.firstOnFile = signIn.provider }
            if fails {
                _ = world.send(.keepFailed(attempt: world.state.attempt, SyncProblem(kind: .unreachable), onFile: world.onFile != nil))
            } else {
                world.tokens.insert(signIn.provider)
                world.onFile = signIn.provider
                world.run(effects)
            }
        case 2: _ = world.send(.openStarted)
        case 3: _ = world.send(.edited)
        case 4:
            guard let attempt = world.running else { return }
            world.running = nil
            if Bool.random(using: &random) {
                world.engineSession = world.nextSession
                world.nextSession += 1
                _ = world.send(.opened(attempt: attempt, session: world.engineSession!, at: .now))
            } else {
                _ = world.send(.openFailed(attempt: attempt, SyncProblem(kind: .unreachable)))
            }
        case 5:
            let stale = world.state.attempt - Int.random(in: 1...3, using: &random)
            _ = world.send(Bool.random(using: &random) ? .opened(attempt: stale, session: 999, at: .now) : .openFailed(attempt: stale, SyncProblem(kind: .busy)))
        case 6: _ = world.send(.news(session: Int.random(in: 1...world.nextSession, using: &random), .failed(SyncProblem(kind: .storageFull)), at: .now))
        case 7:
            _ = world.send(.disconnectStarted)
            if case .closing = world.state { (world.engineSession, world.running) = (nil, nil) }
        case 8:
            guard case .closing(let closing) = world.state else { return }
            if Int.random(in: 0..<4, using: &random) == 0 {
                _ = world.send(.closeFailed(attempt: closing.attempt))
                _ = world.send(.openStarted)
            } else {
                world.onFile = nil
                world.tokens = []
                _ = world.send(.disconnectEnded(attempt: closing.attempt))
            }
        case 9: _ = world.send(.syncStarted)
        case 10: _ = world.send(.syncEnded(session: world.state.shownSession ?? 0, .done, at: .now))
        default: _ = world.send(.eraseEnded(session: world.state.shownSession ?? 0, .failed(SyncProblem(kind: .unreachable)), at: .now))
        }
    }
}
