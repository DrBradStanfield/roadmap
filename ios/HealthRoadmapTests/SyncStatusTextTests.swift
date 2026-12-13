import XCTest
@testable import HealthRoadmap

/// US-25 AC11e, AC11f: the words that say where the record is. Every privacy
/// sentence must match what the code does (US-09 decisions, 2026-09-10).
final class SyncStatusTextTests: XCTestCase {
    func testNotConnectedSaysThePhoneOnly() {
        XCTAssertEqual(SyncStatusText.headline(.onPhone, provider: nil), "On this iPhone only")
        XCTAssertTrue(SyncStatusText.myDataFooter(provider: nil, earlier: nil).hasPrefix("Saved only on this iPhone"))
    }

    func testConnectedNamesTheCloudAndNeverClaimsTheDataStayed() {
        XCTAssertEqual(SyncStatusText.headline(.synced(.now), provider: .dropbox), "Synced to Dropbox")
        XCTAssertEqual(SyncStatusText.headline(.saving, provider: .googleDrive), "Saving to Google Drive…")
        XCTAssertTrue(SyncStatusText.myDataFooter(provider: .dropbox, earlier: .dropbox).contains("Dropbox"))
    }

    func testAProblemSaysTheChangesAreSafeOnThePhone() {
        // US-09 AC30, US-25 AC11e (owner, 2026-11-12): the web says the same headline.
        XCTAssertEqual(SyncStatusText.headline(.problem(SyncProblem(kind: .unreachable)), provider: .dropbox), "Not synced yet.")
        for kind in [SyncProblem.Kind.unreachable, .signIn, .tooNew, .storageFull, .busy] {
            let words = SyncStatusText.detail(.problem(SyncProblem(kind: kind)), provider: .dropbox) ?? ""
            XCTAssertTrue(words.contains("on this iPhone"), words)
        }
        XCTAssertEqual(SyncProblem(json: #"{"kind":"sign-in","detail":"x"}"#).kind, .signIn)
        XCTAssertEqual(SyncProblem(json: "not json").kind, .unreachable)
        XCTAssertEqual(SyncProblem(json: #"{"kind":"storage-full"}"#).kind, .storageFull)
        XCTAssertFalse(SyncProblem(kind: .storageFull).words(.googleDrive).contains("sign in"))
    }

    /// US-10 AC23: a held erase says the engine's words in place of the kind's; news without them says what it said before.
    func testAHeldEraseSaysTheEnginesWords_US10_AC23() {
        let tooNew = "Your erase has not reached Google Drive yet. A newer version of this app wrote a copy of your record there. Update the app to send the erase. Until then, the copy in Google Drive is unchanged."
        let damaged = "Your erase has not reached Google Drive yet. A copy of your record there cannot be read, so saving is paused. The copy in Google Drive is unchanged."
        let heldNew = SyncProblem(json: #"{"kind":"too-new","detail":"x","eraseHeldWords":"\#(tooNew)"}"#)
        XCTAssertEqual(heldNew.kind, .tooNew)
        XCTAssertEqual(SyncStatusText.detail(.problem(heldNew), provider: .googleDrive), tooNew)
        let heldDamaged = SyncProblem(json: #"{"kind":"unreachable","detail":"x","eraseHeldWords":"\#(damaged)"}"#)
        XCTAssertEqual(heldDamaged.kind, .unreachable)
        XCTAssertEqual(SyncStatusText.detail(.problem(heldDamaged), provider: .googleDrive), damaged)
        XCTAssertEqual(SyncStatusText.headline(.problem(heldDamaged), provider: .googleDrive), "Not synced yet.")
        XCTAssertEqual(SyncProblem(json: #"{"kind":"too-new","detail":"x"}"#).words(.googleDrive),
                       "A newer version of this app wrote this record. Update the app to sync. Your changes are on this iPhone.")
        XCTAssertEqual(SyncProblem(json: #"{"kind":"unreachable","detail":"x"}"#).words(.googleDrive),
                       "Google Drive could not be reached. Your changes are on this iPhone, and go up when it answers.")
        XCTAssertEqual(SyncProblem(json: #"{"kind":"unreachable","eraseHeldWords":5}"#).words(.googleDrive),
                       "Google Drive could not be reached. Your changes are on this iPhone, and go up when it answers.")
    }

    /// US-25 AC11e (2026-10-22): not connected is a phone, never a struck-out
    /// iCloud, which read as "iCloud is off"; each connected state has its own symbol.
    func testTheSymbolSaysPhoneOrCloudState() {
        XCTAssertEqual(SyncStatusText.symbol(.onPhone, provider: nil), "iphone")
        XCTAssertEqual(SyncStatusText.symbol(.synced(.now), provider: nil), "iphone")
        let connected = [CloudSync.Status.connecting, .saving, .synced(.now), .problem(SyncProblem(kind: .unreachable))]
            .map { SyncStatusText.symbol($0, provider: .dropbox) }
        XCTAssertEqual(Set(connected).count, 3, "connecting and saving share one symbol")
        for symbol in connected + ["iphone"] { XCTAssertFalse(symbol.contains("slash"), symbol) }
    }

    /// Adversary A3: after Disconnect the record is still in the cloud, so the
    /// words must not say it never left the phone.
    func testAfterDisconnectNothingClaimsTheDataNeverLeft() {
        let footer = SyncStatusText.myDataFooter(provider: nil, earlier: .dropbox)
        XCTAssertFalse(footer.contains("only"), footer)
        XCTAssertTrue(footer.contains("Dropbox"))
    }
}
