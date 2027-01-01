import XCTest
@testable import HealthRoadmap

final class TourTipsTests: XCTestCase {
    private typealias Row = (event: String, state: TourState, effects: [TourState.Effect])

    private static let events: [(String, TourState.Event)] = [
        ("started", .started),
        ("ended", .ended),
        ("looked 2 on", .looked(.foundation, onScreen: true)),
        ("looked 2 off", .looked(.foundation, onScreen: false)),
        ("noAnchor 2", .noAnchor(.foundation)),
        ("closed 2", .closed(.foundation)),
        ("closed 3", .closed(.bloodTests)),
        ("acted 1", .acted(.snapshot)),
        ("acted 2", .acted(.foundation)),
        ("acted 3", .acted(.bloodTests)),
        ("skipped 2", .skipped(.foundation)),
        ("skipped 3", .skipped(.bloodTests)),
        ("gone 2", .gone(.foundation)),
        ("gone 3", .gone(.bloodTests)),
    ]

    private static func unchanged(_ state: TourState, except rows: [String: (TourState, [TourState.Effect])]) -> [Row] {
        events.map { name, _ in rows[name].map { (name, $0.0, $0.1) } ?? (name, state, []) }
    }

    private static let table: [(TourState, [Row])] = [
        (.notStarted, unchanged(.notStarted, except: ["started": (.waiting(.snapshot), [])])),
        (.waiting(.foundation), unchanged(.waiting(.foundation), except: [
            "ended": (.finished, []),
            "looked 2 on": (.showing(.foundation), []),
            "looked 2 off": (.bringing(.foundation), [.bringIntoView(.foundation)]),
            "noAnchor 2": (.waiting(.bloodTests), [.logged(.foundation, skipped: false)]),
        ])),
        (.bringing(.foundation), unchanged(.bringing(.foundation), except: [
            "ended": (.finished, []),
            "looked 2 on": (.showing(.foundation), []),
            "looked 2 off": (.bringing(.foundation), [.bringIntoView(.foundation)]),
            "noAnchor 2": (.waiting(.bloodTests), [.logged(.foundation, skipped: false)]),
        ])),
        (.showing(.foundation), unchanged(.showing(.foundation), except: [
            "ended": (.finished, []),
            "closed 2": (.leaving(.foundation, then: .nextTip), [.logged(.foundation, skipped: false)]),
            "skipped 2": (.finished, [.logged(.foundation, skipped: true), .toTop, .tourEnded]),
            "gone 2": (.waiting(.bloodTests), [.logged(.foundation, skipped: false)]),
        ])),
        (.showing(.bloodTests), unchanged(.showing(.bloodTests), except: [
            "ended": (.finished, []),
            "closed 3": (.finished, [.logged(.bloodTests, skipped: false), .toTop, .tourEnded]),
            "acted 3": (.leaving(.bloodTests, then: .labUpload), [.logged(.bloodTests, skipped: false)]),
            "skipped 3": (.finished, [.logged(.bloodTests, skipped: true), .toTop, .tourEnded]),
            "gone 3": (.finished, [.logged(.bloodTests, skipped: false), .toTop, .tourEnded]),
        ])),
        (.leaving(.foundation, then: .nextTip), unchanged(.leaving(.foundation, then: .nextTip), except: [
            "ended": (.finished, []),
            "gone 2": (.waiting(.bloodTests), []),
        ])),
        (.leaving(.bloodTests, then: .labUpload), unchanged(.leaving(.bloodTests, then: .labUpload), except: [
            "ended": (.finished, []),
            "gone 3": (.finished, [.openLabUpload, .toTop, .tourEnded]),
        ])),
        (.finished, unchanged(.finished, except: [:])),
    ]

    func testEveryStateAndEvent_US57_AC2() {
        var rows = 0
        for (state, expected) in Self.table {
            for (row, (name, event)) in zip(expected, Self.events) {
                let (next, effects) = TourState.transition(state, event)
                XCTAssertEqual(next, row.state, "\(state) x \(name)")
                XCTAssertEqual(effects, row.effects, "\(state) x \(name): effects")
                rows += 1
            }
        }
        XCTAssertEqual(rows, 112, "8 states by 14 events")
    }

    func testTheThreeTipsInOrder_AC2() {
        var state = TourState.notStarted
        let walk: [TourState.Event] = [.started, .looked(.snapshot, onScreen: true), .closed(.snapshot), .gone(.snapshot),
                                       .looked(.foundation, onScreen: true), .closed(.foundation), .gone(.foundation),
                                       .looked(.bloodTests, onScreen: true), .closed(.bloodTests)]
        var seen: [TourState.Effect] = []
        for event in walk {
            let (next, effects) = TourState.transition(state, event)
            state = next
            seen += effects
        }
        XCTAssertEqual(state, .finished)
        XCTAssertEqual(seen, [.logged(.snapshot, skipped: false), .logged(.foundation, skipped: false), .logged(.bloodTests, skipped: false), .toTop, .tourEnded])
    }

    func testTheKeptStepAndWhatItResumesAs_AC1() {
        XCTAssertEqual(TourState.notStarted.step, .notStarted)
        XCTAssertEqual(TourState.waiting(.foundation).step, .foundation)
        XCTAssertEqual(TourState.showing(.foundation).step, .foundation)
        XCTAssertEqual(TourState.leaving(.foundation, then: .nextTip).step, .bloodTests)
        XCTAssertEqual(TourState.leaving(.bloodTests, then: .labUpload).step, .done)
        XCTAssertEqual(TourState.finished.step, .done)
        XCTAssertEqual(TourStep.allCases.map(TourState.init), [.notStarted, .waiting(.snapshot), .waiting(.foundation), .waiting(.bloodTests), .finished])
        XCTAssertEqual(TourStep.allCases.map(\.rawValue), [0, 1, 2, 3, 4], "the kept raw values never move")
        XCTAssertEqual([TourState.notStarted, .waiting(.snapshot), .showing(.snapshot), .leaving(.snapshot, then: .nextTip), .finished].map(\.isRunning),
                       [false, true, true, true, false], "the rating prompt waits while a tip is due, up or going (AC8)")
    }

    private static let screen = CGRect(x: 0, y: 62, width: 402, height: 700)
    private static let targets: [TourStep: TourTarget] = [.snapshot: TourTarget(id: "first", atTop: false), .foundation: TourTarget(id: "card", atTop: false),
                                                           .bloodTests: TourTarget(id: "blood", atTop: true)]

    func testATipLooksOnlyWhenTheListIsOnScreenAndAtRest_AC2() {
        var sight = TourSight(shown: false, bounds: Self.screen, anchors: [.bloodTests: CGRect(x: 20, y: 80, width: 362, height: 44)], targets: Self.targets)
        XCTAssertNil(sight.look(.bloodTests, bringing: false, after: .moved), "another tab, a pushed page or a sheet: nothing yet")
        sight.shown = true
        XCTAssertEqual(sight.look(.bloodTests, bringing: false, after: .moved), .looked(.bloodTests, onScreen: true))
        sight.coverUp = true
        XCTAssertNil(sight.look(.bloodTests, bringing: false, after: .moved), "the first-run cover still going: nothing yet")
        sight.coverUp = false
        sight.moving = true
        XCTAssertNil(sight.look(.bloodTests, bringing: false, after: .moved), "moving: wait for rest")
        sight.moving = false
        sight.anchors[.bloodTests] = nil
        XCTAssertEqual(sight.look(.bloodTests, bringing: false, after: .moved), .looked(.bloodTests, onScreen: false), "its row not drawn: scroll to it")
        sight.targets[.foundation] = nil
        XCTAssertEqual(sight.look(.foundation, bringing: false, after: .moved), .noAnchor(.foundation), "no card for this record: the step passes (review R4)")
    }

    func testOnScreenMeansEnoughOfTheAnchorToPointAt_AC2() {
        var sight = TourSight(shown: true, bounds: Self.screen, targets: Self.targets)
        let at = { (y: CGFloat, height: CGFloat) -> Bool in
            sight.anchors[.foundation] = CGRect(x: 20, y: y, width: 362, height: height)
            return sight.onScreen(.foundation)
        }
        XCTAssertTrue(at(300, 120), "wholly in view")
        XCTAssertFalse(at(40, 44), "partly under the status bar")
        XCTAssertFalse(at(740, 120), "cut off by the tab bar")
        XCTAssertFalse(at(900, 120), "below the screen")
        XCTAssertTrue(at(20, 1200), "a card taller than the screen at the largest text size: 44 points show")
    }


    // The scroll phase can miss the tour’s scroll. Check the anchor position or scroll limits.
    func testTheToursScrollEndsWhereItPutsTheAnchor_AC12() {
        var sight = TourSight(shown: true, bounds: Self.screen, targets: Self.targets)
        sight.scroll = TourScroll(offset: 1000, range: -62...3800)
        sight.anchors[.bloodTests] = CGRect(x: 20, y: 400, width: 362, height: 60)
        XCTAssertNil(sight.look(.bloodTests, bringing: true, after: .moved), "on screen but still on its way to the top")
        XCTAssertEqual(sight.look(.bloodTests, bringing: false, after: .moved), .looked(.bloodTests, onScreen: true),
                       "already on screen when it fell due: no scroll needed")
        sight.anchors[.bloodTests] = CGRect(x: 20, y: 57, width: 362, height: 60)
        XCTAssertEqual(sight.look(.bloodTests, bringing: true, after: .moved), .looked(.bloodTests, onScreen: true),
                       "at the top, 5 points into the list's section spacing, as measured: arrived")
        sight.anchors[.bloodTests] = CGRect(x: 20, y: 90, width: 362, height: 60)
        XCTAssertNil(sight.look(.bloodTests, bringing: true, after: .moved), "28 points short: still on its way")
        sight.anchors[.bloodTests] = CGRect(x: 20, y: 500, width: 362, height: 60)
        sight.scroll?.offset = 3800
        XCTAssertEqual(sight.look(.bloodTests, bringing: true, after: .moved), .looked(.bloodTests, onScreen: true),
                       "near the end of the list it can rise no further: arrived")
        sight.anchors[.snapshot] = CGRect(x: 20, y: 250, width: 362, height: 60)
        sight.scroll?.offset = -62
        XCTAssertTrue(sight.arrived(.snapshot), "the first row above the middle, the list at its top: arrived")
        sight.scroll?.offset = 10
        XCTAssertFalse(sight.arrived(.snapshot), "still moving down towards it")
        sight.anchors[.bloodTests] = CGRect(x: 20, y: 400, width: 362, height: 60)
        sight.scroll?.offset = 1000
        XCTAssertEqual(sight.look(.bloodTests, bringing: true, after: .stopped), .looked(.bloodTests, onScreen: true),
                       "the person's scroll stopped it short but on screen: the tip shows there, no scroll back (review R1)")
        XCTAssertEqual(sight.look(.bloodTests, bringing: true, after: .returned), .looked(.bloodTests, onScreen: false),
                       "the list came back with the scroll unfinished: scroll again")
        sight.anchors[.bloodTests] = CGRect(x: 20, y: 900, width: 362, height: 60)
        XCTAssertEqual(sight.look(.bloodTests, bringing: true, after: .stopped), .looked(.bloodTests, onScreen: false),
                       "the person's scroll took it off screen: scroll again")
    }

    @MainActor
    private func makeGuide(at step: TourStep) -> (TourGuide, scrolls: () -> [String], kept: () -> [TourStep]) {
        var scrolls: [String] = []
        var kept: [TourStep] = []
        let guide = TourGuide(step: step, keptHere: true) { kept.append($0) }
        guide.scroll = { scrolls.append($0.id) }
        guide.targets(Self.targets)
        guide.listBounds(Self.screen)
        return (guide, { scrolls }, { kept })
    }

    @MainActor
    func testTheListMovingAwayNeverLosesTheDueTip_AC2() {
        let (guide, scrolls, kept) = makeGuide(at: .bloodTests)
        let heading = CGRect(x: 20, y: 62, width: 362, height: 48)
        // Tapping near the clock can dismiss a tip and scroll the list to the top.
        guide.listMoving(true)
        guide.listShown(true)
        XCTAssertEqual(scrolls(), [], "nothing while the list moves")
        guide.anchor(.bloodTests, at: nil)
        guide.listMoving(false)
        XCTAssertEqual(scrolls(), ["blood"], "at rest, the heading off screen: scroll it in")
        guide.listMoving(true)
        guide.anchor(.bloodTests, at: heading)
        XCTAssertEqual(guide.state, .bringing(.bloodTests), "never mid-scroll")
        guide.listMoving(false)
        XCTAssertEqual(guide.state, .showing(.bloodTests), "at rest with the heading on screen: tip 3 shows")
        XCTAssertEqual(kept(), [], "showing keeps the same step")
    }

    @MainActor
    func testScrollingAwayWhileATipIsDueBringsItBack_AC2() {
        let (guide, scrolls, _) = makeGuide(at: .bloodTests)
        guide.anchor(.bloodTests, at: CGRect(x: 20, y: 300, width: 362, height: 48))
        guide.listMoving(true)
        guide.listShown(true)
        guide.anchor(.bloodTests, at: CGRect(x: 20, y: -400, width: 362, height: 48))
        guide.listMoving(false)
        XCTAssertEqual(scrolls(), ["blood"])
        XCTAssertEqual(guide.state, .bringing(.bloodTests))
        guide.anchor(.bloodTests, at: CGRect(x: 20, y: 62, width: 362, height: 48))
        XCTAssertEqual(guide.state, .showing(.bloodTests), "an anchor that comes on screen while at rest (no scroll animation) shows")
    }

    @MainActor
    func testADueTipWaitsForTheListToBeOnScreen_AC2() {
        let (guide, scrolls, _) = makeGuide(at: .snapshot)
        guide.anchor(.snapshot, at: CGRect(x: 20, y: 300, width: 362, height: 60))
        XCTAssertEqual(guide.state, .waiting(.snapshot))
        guide.listShown(true)
        XCTAssertEqual(guide.state, .showing(.snapshot))
        XCTAssertEqual(scrolls(), [], "already on screen: no scroll")
    }

    @MainActor
    func testADueTipWaitsForAnySheetInTheWindow_R2() {
        let (guide, _, _) = makeGuide(at: .snapshot)
        var sheetUp = true
        guide.presenting = { sheetUp }
        guide.anchor(.snapshot, at: CGRect(x: 20, y: 300, width: 362, height: 60))
        guide.listShown(true)
        XCTAssertEqual(guide.state, .waiting(.snapshot), "not behind the sheet")
        sheetUp = false
        guide.listShown(false)
        guide.listShown(true)
        XCTAssertEqual(guide.state, .showing(.snapshot), "the sheet gone: the tip shows")
    }

    @MainActor
    func testTheNextTipWaitsForThePopoverToGo_AC2() {
        let (guide, scrolls, kept) = makeGuide(at: .snapshot)
        guide.anchor(.snapshot, at: CGRect(x: 20, y: 300, width: 362, height: 60))
        guide.anchor(.foundation, at: CGRect(x: 20, y: 400, width: 362, height: 200))
        guide.listShown(true)
        guide.send(.closed(.snapshot))
        XCTAssertEqual(guide.state, .leaving(.snapshot, then: .nextTip), "tip 1's popover is still going")
        XCTAssertEqual(kept(), [.foundation], "tip 1 is kept as passed at once")
        guide.send(.gone(.snapshot))
        XCTAssertEqual(guide.state, .showing(.foundation), "the card on screen at rest: tip 2 shows")
        XCTAssertEqual(scrolls(), [])
    }

    @MainActor
    func testAStepWithNoAnchorPassesOnceDue_R4() {
        let (guide, _, kept) = makeGuide(at: .foundation)
        var targets = Self.targets
        targets[.foundation] = nil
        guide.targets(targets)
        XCTAssertEqual(guide.state, .waiting(.foundation), "not before the list is on screen")
        guide.listShown(true)
        XCTAssertEqual(guide.state, .bringing(.bloodTests), "tip 3 is due, its heading being brought in")
        XCTAssertEqual(kept(), [.bloodTests])
    }

    @MainActor
    func testATipCardTakesTheListsWidthNotItsRows_AC11() {
        let (guide, _, _) = makeGuide(at: .snapshot)
        XCTAssertEqual(guide.cardWidth, 402 - 32, "a phone: the list less the popover's margins")
        guide.listBounds(CGRect(x: 0, y: 62, width: 820, height: 1000))
        XCTAssertEqual(guide.cardWidth, 440, "an iPad or a wide window: at most 440")
        guide.anchor(.snapshot, at: CGRect(x: 20, y: 300, width: 120, height: 60))
        XCTAssertEqual(guide.cardWidth, 440, "a narrow anchor changes nothing")
    }

    @MainActor
    func testSkipEndsTheTourAndTheUploadOpensAfterThePopover_AC3_AC7() {
        for step in [TourStep.snapshot, .foundation, .bloodTests] {
            let (guide, _, kept) = makeGuide(at: step)
            var ended = 0
            guide.ended = { ended += 1 }
            guide.anchor(step, at: CGRect(x: 20, y: 300, width: 362, height: 60))
            guide.listShown(true)
            XCTAssertEqual(guide.state, .showing(step))
            guide.send(.skipped(step))
            XCTAssertEqual(guide.state, .finished, "tip \(step.rawValue)")
            XCTAssertEqual(kept(), [.done])
            XCTAssertEqual(ended, 1, "the cloud prompt is offered")
            XCTAssertFalse(guide.start(), "a skipped tour never restarts")
        }
        let (guide, _, _) = makeGuide(at: .bloodTests)
        var opened = 0
        guide.openLabUpload = { opened += 1 }
        guide.anchor(.bloodTests, at: CGRect(x: 20, y: 62, width: 362, height: 48))
        guide.listShown(true)
        guide.send(.acted(.bloodTests))
        XCTAssertEqual(opened, 0, "not over the popover")
        guide.send(.gone(.bloodTests))
        XCTAssertEqual(opened, 1)
        XCTAssertEqual(guide.state, .finished)
    }

    @MainActor
    func testEveryEndByATipTakesTheListToItsTop_AC13() {
        let ends: [(String, TourStep, [TourState.Event])] = [
            ("Done", .bloodTests, [.closed(.bloodTests)]),
            ("gone", .bloodTests, [.gone(.bloodTests)]),
            ("Skip tour on tip 1", .snapshot, [.skipped(.snapshot)]),
            ("Skip tour on tip 3", .bloodTests, [.skipped(.bloodTests)]),
            ("Upload labs", .bloodTests, [.acted(.bloodTests), .gone(.bloodTests)]),
        ]
        for (name, step, events) in ends {
            let (guide, scrolls, _) = makeGuide(at: step)
            guide.anchor(step, at: CGRect(x: 20, y: 300, width: 362, height: 60))
            guide.listShown(true)
            XCTAssertEqual(guide.state, .showing(step), name)
            for event in events { guide.send(event) }
            XCTAssertEqual(guide.state, .finished, name)
            XCTAssertEqual(scrolls(), [TourTarget.top.id], "\(name): the list goes back to its top")
        }
        let (guide, scrolls, _) = makeGuide(at: .bloodTests)
        guide.anchor(.bloodTests, at: CGRect(x: 20, y: 300, width: 362, height: 60))
        guide.listShown(true)
        guide.send(.ended)
        XCTAssertEqual(scrolls(), [], "a save ending the tour leaves the list where the person is")
    }

    @MainActor
    func testTheFirstTipShowsOverTheListDrawnBeforeTheStart_AC1() {
        let (guide, scrolls, _) = makeGuide(at: .notStarted)
        guide.anchor(.snapshot, at: CGRect(x: 20, y: 300, width: 362, height: 60))
        guide.listShown(true)
        XCTAssertTrue(guide.start())
        XCTAssertEqual(guide.state, .showing(.snapshot))
        XCTAssertEqual(scrolls(), [])
    }

    @MainActor
    func testAnEarlierBuildsTourEndsButThisBuildsResumes_R6() {
        var kept: [TourStep] = []
        let upgraded = TourGuide(step: .foundation, keptHere: false) { kept.append($0) }
        XCTAssertEqual(upgraded.state, .finished, "never scrolled to a tip days after the update")
        XCTAssertEqual(kept, [.done], "kept as done, so it never comes back")
        let resumed = TourGuide(step: .foundation, keptHere: true) { kept.append($0) }
        XCTAssertEqual(resumed.state, .waiting(.foundation), "this build's own tour resumes at its tip")
        XCTAssertEqual(TourGuide(step: .notStarted, keptHere: false) { _ in }.state, .notStarted, "nothing saved: unchanged")
        XCTAssertEqual(TourGuide(step: .done, keptHere: false) { _ in }.state, .finished)
    }

    @MainActor
    func testAHiddenTourNeverStarts_R5() {
        let (guide, _, kept) = makeGuide(at: .notStarted)
        TourSetup.presents = false
        defer { TourSetup.presents = true }
        XCTAssertFalse(guide.start())
        XCTAssertEqual(guide.state, .notStarted)
        XCTAssertFalse(guide.state.isRunning)
        XCTAssertEqual(kept(), [])
    }

    @MainActor
    func testTheTourStartsOnlyOnceAndTheThirdSaveEndsIt_AC1_R2b() {
        let (guide, _, kept) = makeGuide(at: .notStarted)
        XCTAssertTrue(guide.start())
        XCTAssertFalse(guide.start(), "once only")
        guide.send(.ended)
        XCTAssertEqual(guide.state, .finished)
        XCTAssertEqual(kept(), [.snapshot, .done])
        let (unstarted, _, _) = makeGuide(at: .notStarted)
        unstarted.send(.ended)
        XCTAssertEqual(unstarted.state, .notStarted, "the third save never starts a tour that never ran")
    }

    func testThreeTipsOneShortLineEach_AC4_AC6_AC7() {
        XCTAssertEqual(TourStep.allCases.filter(\.isTip), [.snapshot, .foundation, .bloodTests])
        XCTAssertEqual([SnapshotTip.step, FoundationTip.step, BloodTestsTip.step], [.snapshot, .foundation, .bloodTests],
                       "each tip carries its own step")
        XCTAssertEqual(SnapshotTip.line(.packaged), "Your numbers, grouped by topic. Tap any row for its history and what it means.")
        XCTAssertEqual(FoundationTip.line(.packaged), "Each card comes with the reason and the evidence. Tap a card to read it.")
        XCTAssertEqual(BloodTestsTip.line(.packaged), "The more data you add, the fuller your record. You can upload lab reports to fill these in for you.")
        XCTAssertEqual(BloodTestsTip.actionTitle, "Upload labs")
    }

    func testEveryTipHasSkipACounterAndNext_AC2_AC3() {
        XCTAssertNil(SnapshotTip.actionTitle, "tips 1 and 2: the row alone")
        XCTAssertNil(FoundationTip.actionTitle)
        XCTAssertEqual(BloodTestsTip.actionTitle, "Upload labs", "tip 3's lab upload, above the row")
        XCTAssertEqual([SnapshotTip.counter, FoundationTip.counter, BloodTestsTip.counter], ["1/3", "2/3", "3/3"])
        XCTAssertEqual([SnapshotTip.spokenCounter(.packaged), FoundationTip.spokenCounter(.packaged), BloodTestsTip.spokenCounter(.packaged)],
                       ["Tip 1 of 3", "Tip 2 of 3", "Tip 3 of 3"], "what VoiceOver reads")
        XCTAssertEqual([SnapshotTip.nextTitle(.packaged), FoundationTip.nextTitle(.packaged), BloodTestsTip.nextTitle(.packaged)], ["Next", "Next", "Done"])
        XCTAssertEqual([SnapshotTip.skippable, FoundationTip.skippable, BloodTestsTip.skippable], [true, true, false], "nothing is left to skip on the last tip")
        XCTAssertEqual([SnapshotTip.side, FoundationTip.side, BloodTestsTip.side], [.top, .bottom, .bottom], "tip 1 sits above the numbers it describes")
    }

    func testUnitTestsNeverConfigureTipKit() {
        XCTAssertEqual(TourSetup.mode(environment: ["XCTestConfigurationFilePath": "x"], arguments: []), .none)
        XCTAssertEqual(TourSetup.mode(environment: ["XCTestConfigurationFilePath": "x"], arguments: ["--ui-testing", "--show-tips"]), .none)
    }

    func testUITestsAndScreenshotsHideTheTips() {
        XCTAssertEqual(TourSetup.mode(environment: [:], arguments: ["HealthRoadmap", Analytics.uiTestingArgument]), .hidden)
    }

    func testATourUITestCanTurnTheTipsOn() {
        XCTAssertEqual(TourSetup.mode(environment: [:], arguments: ["HealthRoadmap", "--ui-testing", TourSetup.showTipsArgument]), .fresh)
    }

    func testANormalLaunchShowsTips() {
        XCTAssertEqual(TourSetup.mode(environment: [:], arguments: ["HealthRoadmap"]), .normal)
        XCTAssertEqual(TourSetup.mode(environment: [:], arguments: ["HealthRoadmap", "--show-tips"]), .normal,
                       "--show-tips alone never resets a real person's tips")
    }
}
