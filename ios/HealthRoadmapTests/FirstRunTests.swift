import XCTest
@testable import HealthRoadmap

final class FirstRunTests: XCTestCase {
    private typealias Event = Cover.Event

    private func check(_ got: (Cover, Cover.Effect?), _ cover: Cover, _ effect: Cover.Effect?, _ message: String = "",
                       file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(got.0, cover, message, file: file, line: line)
        XCTAssertEqual(got.1, effect, "\(message): effect", file: file, line: line)
    }

    private let events: [(String, Event)] = [
        ("launched", .launched(.init(welcomed: true, onboarded: true))),
        ("started needs", .started(needs: true)),
        ("started full", .started(needs: false)),
        ("connected needs", .connected(needs: true)),
        ("connected full", .connected(needs: false)),
        ("started unread", .started(needs: nil)),
        ("connected unread", .connected(needs: nil)),
        ("finished", .finished),
        ("erased", .erased),
    ]

    func testEveryCoverAndEvent_US54() {
        let erased: (Cover, Cover.Effect?) = (.questions(.afterErase), .startOver)
        let table: [(Cover, [String: (Cover, Cover.Effect?)])] = [
            (.deciding, ["launched": (.none, nil)]),
            (.welcome, [
                "started needs": (.questions(.fresh), nil),
                "started full": (.none, .finish),
                "connected needs": (.questions(.onlyMissing), nil),
                "connected full": (.none, .finish),
                "started unread": (.none, nil),
                "connected unread": (.none, nil),
            ]),
            (.questions(.fresh), ["finished": (.none, .finish)]),
            (.questions(.onlyMissing), ["finished": (.none, .finish)]),
            (.questions(.afterErase), ["finished": (.none, .finish)]),
            (.none, ["erased": erased]),
        ]
        for (cover, listed) in table {
            for (name, event) in events {
                let (next, effect) = Cover.transition(cover, event)
                let want = listed[name] ?? (cover, nil)
                XCTAssertEqual(next, want.0, "\(cover) x \(name)")
                XCTAssertEqual(effect, want.1, "\(cover) x \(name): effect")
            }
        }
    }

    func testLaunchDecidesOnce_US54_AC7() {
        func launch(_ l: Cover.Launch) -> (Cover, Cover.Effect?) { Cover.transition(.deciding, .launched(l)) }
        check(launch(.init(welcomed: false, needsQuestions: true)), .welcome, nil, "a first launch welcomes")
        check(launch(.init(welcomed: true, onboarded: true, erasedElsewhere: true)), .questions(.afterErase), .startOver, "an erase on another device brings the questions back")
        check(launch(.init(welcomed: true, needsQuestions: true, run: .onlyMissing)), .questions(.onlyMissing), nil, "a relaunch mid-run resumes it the same way")
        check(launch(.init(welcomed: true, onboarded: true)), .none, nil, "a finished phone opens on the tabs")
        check(launch(.init(welcomed: true, erasedElsewhere: true)), .none, .finish)
        check(launch(.init(welcomed: true, needsQuestions: false)), .none, .finish, "welcomed, a full record, never finished: finish now (S34, S42)")
        check(launch(.init(welcomed: true, needsQuestions: nil)), .none, nil, "an unread record: no finish, the next launch decides (S42)")
        check(launch(.init(welcomed: true, onboarded: true, needsQuestions: nil)), .none, nil, "a finished phone with an unread record opens on the tabs")
        for cover in [Cover.welcome, .questions(.fresh), .none] {
            check(Cover.transition(cover, .launched(.init())), cover, nil, "\(cover): launch decides once")
        }
    }

    func testTwoFinishesFinishOnce_US54() {
        for start in [Cover.questions(.fresh), .welcome] {
            var cover = start
            var effects: [Cover.Effect?] = []
            for event in [start == .welcome ? Event.connected(needs: false) : .finished, .finished, .connected(needs: false), .started(needs: false)] {
                let (next, effect) = Cover.transition(cover, event)
                cover = next
                effects.append(effect)
            }
            XCTAssertEqual(cover, .none)
            XCTAssertEqual(effects.compactMap { $0 }, [.finish], "\(start): finished once")
        }
    }

    func testEveryOfferAndEvent_US57_AC8() {
        let all: [Offer] = [.idle(asks: 0), .waiting(ask: 1), .offering(backUp: false), .offering(backUp: true), .sync]
        let listed: [Offer: [Offer.Event: Offer]] = [
            .idle(asks: 0): [.asked: .waiting(ask: 1), .due: .offering(backUp: false)],
            .waiting(ask: 1): [.asked: .waiting(ask: 2), .waited: .idle(asks: 1), .due: .offering(backUp: false)],
            .offering(backUp: false): [.backUpTapped: .offering(backUp: true), .promptClosed: .idle(asks: 0)],
            .offering(backUp: true): [.promptClosed: .sync],
            .sync: [.syncClosed: .idle(asks: 0)],
        ]
        for offer in all {
            for event in [Offer.Event.asked, .waited, .due, .backUpTapped, .promptClosed, .syncClosed] {
                XCTAssertEqual(Offer.transition(offer, event), listed[offer]?[event] ?? offer, "\(offer) x \(event)")
            }
        }
        XCTAssertTrue(Offer.offering(backUp: false).prompting)
        XCTAssertFalse(Offer.offering(backUp: true).prompting, "Back up closes the prompt")
        XCTAssertEqual(all.map(\.waiting), [nil, 1, nil, nil, nil])
        XCTAssertNotEqual(Offer.transition(.waiting(ask: 1), .asked).waiting, Offer.waiting(ask: 1).waiting, "an ask again restarts the wait")
        // The new id restarts the wait even when both events land in one render.
        XCTAssertEqual([Offer.Event.asked, .waited, .asked].reduce(Offer.idle(asks: 0), Offer.transition), .waiting(ask: 2),
                       "an ask straight after a wait ends gets a new id")
        XCTAssertEqual(Offer.transition(.idle(asks: 4), .asked), .waiting(ask: 5))
        XCTAssertEqual(all.map(\.up), [false, false, true, true, true])
    }

    func testAnEraseClosesTheOfferFirstAndWaitsForSheets_US25_AC16d() {
        let covers: [Cover] = [.deciding, .welcome, .questions(.fresh), .questions(.onlyMissing), .questions(.afterErase), .none]
        let offers: [Offer] = [.idle(asks: 0), .waiting(ask: 1), .offering(backUp: false), .offering(backUp: true), .sync]
        for cover in covers {
            for offer in offers {
                for holding in [false, true] {
                    for sheetUp in [false, true] {
                        for erased in [false, true] {
                            for uncounted in [false, true] {
                                var want: Cover.RecordChange?
                                if cover == .none, !holding {
                                    want = erased ? (offer.up ? .closeOffer : sheetUp ? .waitForSheets : .erase)
                                        : uncounted ? .takeCount : nil
                                }
                                let got = Cover.onRecordChange(cover: cover, offer: offer, holding: holding, sheetUp: sheetUp,
                                                               erasedElsewhere: erased, uncounted: uncounted)
                                XCTAssertEqual(got, want, "\(cover) x \(offer) x holding \(holding) x sheetUp \(sheetUp) x erased \(erased) x uncounted \(uncounted)")
                            }
                        }
                    }
                }
            }
        }
        for offer in offers where offer.up {
            XCTAssertEqual([Offer.Event.promptClosed, .syncClosed].reduce(offer, Offer.transition), .idle(asks: 0), "\(offer)")
        }
    }

    private struct Phone {
        static let full = MyData.Profile(sex: "female", birthYear: 1980, birthMonth: nil, height: "170", heightUnit: "cm", feetInches: nil)
        static let erasedProfile = MyData.Profile(sex: nil, birthYear: nil, birthMonth: nil, height: nil, heightUnit: "cm", feetInches: nil)

        var cover = Cover.none
        var offer = [Offer.Event.due, .backUpTapped, .promptClosed].reduce(Offer.idle(asks: 0), Offer.transition)
        var counted = (epoch: 0, source: "")
        // open means the source's own record is drawn.
        var source = "", open = true, epoch = 0, profile = full
        // A sheet in My health is up, separate from the backup prompt or Sync.
        var sheetUp = false
        // This phone's erase holds remote erases until the user sees the message.
        var holding = false

        mutating func recordChanged() {
            let erased = source == counted.source && OnboardingSteps.erasedSince(counted.epoch, epoch: epoch, profile: profile)
            let uncounted = source != counted.source && open
            let up = sheetUp || offer.up
            switch Cover.onRecordChange(cover: cover, offer: offer, holding: holding, sheetUp: up, erasedElsewhere: erased, uncounted: uncounted) {
            case .erase?: cover = Cover.transition(cover, .erased).0
            case .closeOffer?: offer = [.promptClosed, .syncClosed].reduce(offer, Offer.transition)
            case .takeCount?: counted = (epoch, source)
            case .waitForSheets?, nil: break
            }
        }

        mutating func finish() { if open { counted = (epoch, source) } }
        mutating func send(_ event: Cover.Event) {
            let (next, effect) = Cover.transition(cover, event)
            cover = next
            if effect == .finish { finish() }
        }

        mutating func sheetGone() { recordChanged() }
        mutating func sheetClosed(asksOffer: Bool) {
            recordChanged()
            if asksOffer { offer = Offer.transition(offer, .asked) }
        }
        // Unseen erase messages move to RootView's alert. Closing Settings must keep the hold.
        mutating func settingsClosed() {
            sheetUp = false
            sheetClosed(asksOffer: true)
        }
        mutating func wordsSeen() {
            holding = false
            recordChanged()
        }
        mutating func tabChanged() { recordChanged() }
        mutating func foreground() { recordChanged() }
        mutating func connect() { (source, open, epoch) = ("dropbox", true, 2); recordChanged() }
        mutating func erasedOnTheWebsite() { (epoch, profile) = (3, Self.erasedProfile); recordChanged() }
        mutating func disconnect() {
            (source, open) = ("", false); recordChanged()
            open = true; recordChanged()
        }
        mutating func done() { offer = Offer.transition(offer, .syncClosed); sheetGone() }
    }

    func testConnectEraseDisconnectRaisesTheQuestions_US25_AC16d() {
        var phone = Phone()
        XCTAssertEqual(phone.offer, .sync)
        phone.connect()
        phone.erasedOnTheWebsite()
        XCTAssertEqual(phone.offer, .idle(asks: 0), "the erase closes Sync")
        phone.sheetGone()
        XCTAssertEqual(phone.cover, .questions(.afterErase))
        phone.disconnect()
        phone.done()
        XCTAssertEqual(phone.cover, .questions(.afterErase), "a later Disconnect never hides the erase")
    }

    func testAPlainConnectTakesTheCloudsCount_US25_AC16d() {
        var phone = Phone()
        phone.connect()
        XCTAssertEqual(phone.counted.epoch, 2)
        XCTAssertEqual(phone.counted.source, "dropbox")
        phone.done()
        phone.recordChanged()
        phone.disconnect()
        XCTAssertEqual(phone.cover, .none, "no false erase")
        XCTAssertEqual(phone.offer, .idle(asks: 0))
    }

    func testConnectEraseDoneRaisesTheQuestions_US25_AC16d() {
        var phone = Phone()
        phone.connect()
        phone.erasedOnTheWebsite()
        phone.done()
        XCTAssertEqual(phone.cover, .questions(.afterErase))
    }

    func testAnEraseUnderAMyHealthSheetWaitsForItsClose_US25_AC16d() {
        var phone = Phone()
        phone.done()
        phone.sheetUp = true
        phone.erasedOnTheWebsite()
        XCTAssertEqual(phone.cover, .none, "nothing is presented under the sheet")
        phone.recordChanged()
        XCTAssertEqual(phone.cover, .none)
        phone.sheetUp = false
        phone.sheetGone()
        XCTAssertEqual(phone.cover, .questions(.afterErase), "the sheet's close raises the questions")
    }

    func testAnEraseUnderASectionSheetRisesAtItsClose_US25_AC16d() {
        for asksOffer in [false, true] {
            var phone = Phone()
            phone.done()
            phone.sheetUp = true
            phone.erasedOnTheWebsite()
            XCTAssertEqual(phone.cover, .none, "asksOffer \(asksOffer): nothing is presented under the sheet")
            phone.sheetUp = false
            phone.sheetClosed(asksOffer: asksOffer)
            XCTAssertEqual(phone.cover, .questions(.afterErase), "asksOffer \(asksOffer): the close raises the questions")
            XCTAssertEqual(phone.offer, asksOffer ? .waiting(ask: 1) : .idle(asks: 0), "asksOffer \(asksOffer): only a saving sheet asks for the offer")
        }
    }

    func testSettingsCloseKeepsTheHoldUntilTheWordsAreSeen_US25_AC16d() {
        var phone = Phone()
        phone.done()
        phone.holding = true
        phone.sheetUp = true
        phone.erasedOnTheWebsite()
        XCTAssertEqual(phone.cover, .none, "held under Settings")
        phone.settingsClosed()
        XCTAssertEqual(phone.cover, .none, "the close keeps the hold: the words show first")
        XCTAssertEqual(phone.offer, .waiting(ask: 1), "the close asks for the offer once")
        phone.wordsSeen()
        XCTAssertEqual(phone.cover, .questions(.afterErase), "OK on the words lifts the hold; the look raises the questions")
    }

    // RootView must check again on tab change and foreground. This test only models those calls.
    func testAnEraseUnderAnUnreportedSheetRisesOnALaterLook_US25_AC16d() {
        let looks: [(String, (inout Phone) -> Void)] = [("tab change", { $0.tabChanged() }), ("foreground", { $0.foreground() })]
        for (why, look) in looks {
            var phone = Phone()
            phone.done()
            phone.sheetUp = true
            phone.erasedOnTheWebsite()
            phone.sheetUp = false
            XCTAssertEqual(phone.cover, .none, "\(why): no look yet")
            look(&phone)
            XCTAssertEqual(phone.cover, .questions(.afterErase), "\(why): the look raises the questions")
        }
    }

    private struct Render {
        enum Variant { case fixed, countOnly, old }
        // shown is the connection's session. drawn is the store's session.
        // phoneDrawn means the store shows the phone's copy.
        var source = "", shown: Int? = nil, drawn: Int? = nil, phoneDrawn = true, epoch = 0
        var counted = (epoch: 0, source: "")
        let variant: Variant
        private var key: [String]

        init(_ variant: Variant = .fixed) {
            self.variant = variant
            key = []
            key = currentKey
        }

        private var drawnOpen: Bool { ShownRecord.open(source: source, shown: shown, drawn: drawn, phoneDrawn: phoneDrawn) }
        private var keyOpen: Bool { variant == .fixed ? drawnOpen : shown != nil }
        private var countOpen: Bool { variant == .old ? source.isEmpty || shown != nil : drawnOpen }
        // The key must change when the source's own record appears, even at the same erase count.
        private var currentKey: [String] { [source, "\(keyOpen)", "\(epoch)"] }

        mutating func render() {
            guard currentKey != key else { return }
            key = currentKey
            if source != counted.source { finish() }
        }

        mutating func finish() { if countOpen { counted = (epoch, source) } }

        mutating func connect(cloudEpoch: Int, check: (Render) -> Void = { _ in }) {
            source = "dropbox"; render(); check(self)
            shown = 7; render(); check(self)
            (drawn, phoneDrawn, epoch) = (7, false, cloudEpoch); render()
        }

        mutating func disconnect(phoneEpoch: Int, window: (Render) -> Void = { _ in }) {
            (source, shown) = ("", nil); render(); window(self)
            (drawn, phoneDrawn, epoch) = (nil, true, phoneEpoch); render()
        }
    }

    func testAConnectCountsTheCloudOnlyOnceItsRecordIsDrawn_US54_AC7() {
        var phone = Render()
        phone.connect(cloudEpoch: 2) { step in
            XCTAssertEqual(step.counted.source, "", "the phone's copy is never counted under Dropbox's name")
            XCTAssertEqual(step.counted.epoch, 0)
            var finished = step
            finished.finish()
            XCTAssertEqual(finished.counted.source, "", "a finish before the draw takes nothing")
        }
        XCTAssertEqual(phone.counted.epoch, 2, "the cloud's count")
        XCTAssertEqual(phone.counted.source, "dropbox")

        var old = Render(.old)
        old.connect(cloudEpoch: 2)
        XCTAssertEqual(old.counted.epoch, 0, "main counted the phone's copy at the open")
        XCTAssertEqual(old.counted.source, "dropbox")
    }

    func testAConnectAtAnEqualEpochStillTakesTheCount_US54_AC7() {
        var phone = Render()
        phone.connect(cloudEpoch: 0)
        XCTAssertEqual(phone.counted.epoch, 0)
        XCTAssertEqual(phone.counted.source, "dropbox", "the draw takes the count")

        var countOnly = Render(.countOnly)
        countOnly.connect(cloudEpoch: 0)
        XCTAssertEqual(countOnly.counted.source, "", "the rejected fix takes nothing at the draw")
    }

    func testADisconnectCountsThePhoneOnlyOnceItsRecordIsDrawn_US54_AC7() {
        var phone = Render()
        phone.connect(cloudEpoch: 2)
        phone.disconnect(phoneEpoch: 3) { step in
            XCTAssertEqual(step.counted.source, "dropbox", "the cloud's record is never counted under the phone's name")
            XCTAssertEqual(step.counted.epoch, 2)
            var finished = step
            finished.finish()
            XCTAssertEqual(finished.counted.source, "dropbox", "a finish before the land takes nothing")
        }
        XCTAssertEqual(phone.counted.epoch, 3, "the phone's count")
        XCTAssertEqual(phone.counted.source, "")

        var old = Render(.old)
        old.connect(cloudEpoch: 2)
        old.disconnect(phoneEpoch: 3) { step in
            XCTAssertEqual(step.counted.epoch, 2, "main took the cloud's count in the window")
            XCTAssertEqual(step.counted.source, "")
        }
        XCTAssertEqual(old.counted.epoch, 2, "and kept it past the land")
    }

    func testADisconnectAtAnEqualEpochStillTakesThePhonesCount_US54_AC7() {
        var phone = Render()
        phone.connect(cloudEpoch: 2)
        phone.disconnect(phoneEpoch: 2)
        XCTAssertEqual(phone.counted.epoch, 2)
        XCTAssertEqual(phone.counted.source, "", "the land takes the count")

        var countOnly = Render(.countOnly)
        countOnly.connect(cloudEpoch: 2)
        countOnly.disconnect(phoneEpoch: 2)
        XCTAssertEqual(countOnly.counted.source, "dropbox", "without the flag in the key the land takes nothing")
    }

    private func launchedBeforeTheCloudOpens() -> Phone {
        var phone = Phone()
        phone.offer = .idle(asks: 0)
        phone.cover = .deciding
        (phone.source, phone.open, phone.epoch) = ("dropbox", false, 0)
        phone.send(.launched(.init(welcomed: true, onboarded: false, needsQuestions: false)))
        return phone
    }

    func testALaunchFinishBeforeTheCloudOpensCountsTheCloudOnceOpen_US54_AC7() {
        var phone = launchedBeforeTheCloudOpens()
        XCTAssertEqual(phone.cover, .none, "the launch finished")
        XCTAssertEqual(phone.counted.source, "", "the phone's copy is not counted under Dropbox's name")
        XCTAssertEqual(phone.counted.epoch, 0)
        (phone.open, phone.epoch) = (true, 2)
        let uncounted = phone.source != phone.counted.source && phone.open
        XCTAssertEqual(Cover.onRecordChange(cover: phone.cover, offer: phone.offer, holding: false, sheetUp: false,
                                            erasedElsewhere: false, uncounted: uncounted),
                       .takeCount, "the opening finds the record uncounted")
        phone.recordChanged()
        XCTAssertEqual(phone.counted.epoch, 2, "the cloud's count")
        XCTAssertEqual(phone.counted.source, "dropbox")
    }

    func testALaunchFinishBeforeTheCloudOpensNeverAsksAgainAtTheSameCount_US54_AC7() {
        var phone = launchedBeforeTheCloudOpens()
        (phone.open, phone.epoch, phone.profile) = (true, 2, Phone.erasedProfile)
        phone.recordChanged()
        phone.recordChanged()
        XCTAssertEqual(phone.cover, .none, "no false erase")
    }

    func testALocalLaunchFinishTakesThePhonesCount_US54_AC7() {
        var phone = Phone()
        (phone.offer, phone.cover, phone.source, phone.open, phone.epoch) = (.idle(asks: 0), .deciding, "", true, 1)
        phone.counted = (0, "dropbox")
        phone.send(.launched(.init(welcomed: true, onboarded: false, needsQuestions: false)))
        XCTAssertEqual(phone.counted.epoch, 1)
        XCTAssertEqual(phone.counted.source, "")
    }

    func testTheQuestionsFinishFollowsTheSameRule_US54_AC7() {
        var phone = Phone()
        (phone.offer, phone.cover, phone.source, phone.open, phone.epoch) = (.idle(asks: 0), .questions(.fresh), "dropbox", false, 0)
        phone.send(.finished)
        XCTAssertEqual(phone.cover, .none)
        XCTAssertEqual(phone.counted.source, "", "untaken before the cloud opens")
        (phone.open, phone.epoch) = (true, 2)
        phone.recordChanged()
        XCTAssertEqual(phone.counted.epoch, 2)
        XCTAssertEqual(phone.counted.source, "dropbox")

        var open = Phone()
        (open.offer, open.cover, open.source, open.open, open.epoch) = (.idle(asks: 0), .questions(.onlyMissing), "dropbox", true, 2)
        open.send(.finished)
        XCTAssertEqual(open.counted.epoch, 2, "an open cloud counts at the finish")
        XCTAssertEqual(open.counted.source, "dropbox")
    }

    func testPromptClosesOnceEitherWay_US57_AC8() {
        let notNow = [Offer.Event.due, .promptClosed, .promptClosed].reduce(Offer.idle(asks: 0), Offer.transition)
        XCTAssertEqual(notNow, .idle(asks: 0))
        let backUp = [Offer.Event.due, .backUpTapped, .promptClosed].reduce(Offer.idle(asks: 0), Offer.transition)
        XCTAssertEqual(backUp, .sync)
        XCTAssertEqual(Offer.transition(backUp, .syncClosed), .idle(asks: 0))
    }

    private static func keys(_ seed: [String: Any] = [:]) -> FirstRunKeys {
        let defaults = UserDefaults(suiteName: "FirstRunTests-\(UUID().uuidString)")!
        seed.forEach { defaults.set($1, forKey: $0) }
        return FirstRunKeys(defaults: defaults)
    }

    private func decide(_ keys: FirstRunKeys, needsFlow: Bool?, erasedElsewhere: Bool = false) -> (Cover, Cover.Effect?) {
        Cover.transition(.deciding, .launched(keys.launch(needsFlow: needsFlow, erasedElsewhere: erasedElsewhere)))
    }

    func testSeededInstallsDecideAsBefore_US54_AC7() {
        check(decide(Self.keys(), needsFlow: true), .welcome, nil, "fresh install")
        check(decide(Self.keys(["welcomed": true, "onboardingHealthAsked": true]), needsFlow: false), .questions(.fresh), nil, "mid-run, quit at weight with sex, birth and height saved")
        check(decide(Self.keys(["welcomed": true, "onboardingOnlyMissing": true]), needsFlow: true), .questions(.onlyMissing), nil, "mid-run after I already use Health Roadmap")
        check(decide(Self.keys(["welcomed": true, "onboardingAfterErase": true]), needsFlow: true), .questions(.afterErase), nil, "mid-run after Delete all my data")
        check(decide(Self.keys(["welcomed": true, "onboarded": true, "onboardingHealthAsked": true]), needsFlow: true), .none, nil, "onboarded: never asked again")
        check(decide(Self.keys(["welcomed": true, "onboarded": true]), needsFlow: true, erasedElsewhere: true), .questions(.afterErase), .startOver, "onboarded, erased on another device")
    }

    func testFinishClearsTheRunFlags_US54() {
        let keys = Self.keys(["welcomed": true, "onboardingHealthAsked": true, "onboardingOnlyMissing": true,
                              "onboardingFromHealth": "sex", "onboardingAfterErase": true])
        keys.persist(.none, .finish)
        XCTAssertTrue(keys.onboarded)
        XCTAssertTrue(keys.welcomed)
        for key in ["onboardingHealthAsked", "onboardingOnlyMissing", "onboardingAfterErase"] {
            XCTAssertFalse(keys.defaults.bool(forKey: key), key)
        }
        XCTAssertEqual(keys.defaults.string(forKey: "onboardingFromHealth"), "")
    }

    func testStartOverWritesTheErasedRun_US54_AC7() {
        let keys = Self.keys(["welcomed": true, "onboarded": true, "onboardingHealthAsked": true, "onboardingOnlyMissing": true,
                              "onboardingFromHealth": "sex"])
        let (cover, effect) = Cover.transition(.none, .erased)
        keys.persist(cover, effect)
        XCTAssertFalse(keys.onboarded)
        XCTAssertTrue(keys.welcomed, "not the welcome screen")
        XCTAssertFalse(keys.defaults.bool(forKey: "onboardingHealthAsked"))
        XCTAssertFalse(keys.defaults.bool(forKey: "onboardingOnlyMissing"))
        XCTAssertTrue(keys.defaults.bool(forKey: "onboardingAfterErase"))
        XCTAssertEqual(keys.defaults.string(forKey: "onboardingFromHealth"), "")
        check(decide(keys, needsFlow: true), .questions(.afterErase), nil, "a relaunch resumes the erased run")
    }

    func testWelcomeStartWithAFullRecordFinishes_US57_AC9() {
        let keys = Self.keys()
        XCTAssertEqual(keys.needsQuestions(needsFlow: false), false)
        XCTAssertNil(keys.needsQuestions(needsFlow: nil), "an unread record cannot say")
        let (cover, effect) = Cover.transition(.welcome, .started(needs: keys.needsQuestions(needsFlow: false)))
        keys.persist(cover, effect)
        XCTAssertEqual(effect, .finish)
        XCTAssertTrue(keys.onboarded, "saves now count")
        check(decide(keys, needsFlow: false), .none, nil, "a relaunch opens on the tabs")
    }

    func testWelcomeStartWithAnUnreadRecordLeavesOnboardedFalse_US57_AC9() {
        let keys = Self.keys()
        let (cover, effect) = Cover.transition(.welcome, .started(needs: nil))
        keys.persist(cover, effect)
        XCTAssertTrue(keys.welcomed)
        XCTAssertFalse(keys.onboarded, "not finished: the next launch decides again")
    }

    func testAnUnreadStartThenARecordLackingHeightBringsTheQuestions_US57_AC9() {
        let keys = Self.keys()
        let (cover, effect) = Cover.transition(.welcome, .started(needs: nil))
        keys.persist(cover, effect)
        let profile = MyData.Profile(sex: "female", birthYear: 1980, birthMonth: 6, height: nil, heightUnit: "cm", feetInches: nil)
        XCTAssertTrue(OnboardingSteps.needsFlow(profile), "a record without height needs the questions")
        check(decide(keys, needsFlow: OnboardingSteps.needsFlow(profile)), .questions(.fresh), nil)
    }

    func testAnUnreadStartThenAFullRecordFinishesAtTheNextLaunchOnce_US57_AC9() {
        let keys = Self.keys()
        let (cover, effect) = Cover.transition(.welcome, .started(needs: nil))
        keys.persist(cover, effect)
        check(decide(keys, needsFlow: nil), .none, nil, "still unread: decide again next launch")
        XCTAssertFalse(keys.onboarded)
        let relaunch = decide(keys, needsFlow: false)
        check(relaunch, .none, .finish, "a full record finishes once read")
        keys.persist(relaunch.0, relaunch.1)
        XCTAssertTrue(keys.onboarded, "saves now count")
        check(decide(keys, needsFlow: false), .none, nil, "the launch after: no second finish")
    }

    func testAMidRunLaunchWithAnUnreadRecordDecidesNothing_US57_AC9() {
        let keys = Self.keys(["welcomed": true, "onboardingHealthAsked": true])
        check(decide(keys, needsFlow: nil), .none, nil, "unread: no questions, no finish; the next launch decides")
        XCTAssertFalse(keys.onboarded)
    }

    func testEnteringARunWritesItsPair_US54() {
        let keys = Self.keys()
        keys.persist(.questions(.onlyMissing), nil)
        XCTAssertTrue(keys.welcomed)
        XCTAssertTrue(keys.defaults.bool(forKey: "onboardingOnlyMissing"))
        XCTAssertFalse(keys.defaults.bool(forKey: "onboardingAfterErase"))
        XCTAssertFalse(keys.onboarded, "a run is not a finish")
        keys.persist(.welcome, nil)
        XCTAssertTrue(keys.defaults.bool(forKey: "onboardingOnlyMissing"), "the welcome screen writes nothing")
    }
}
