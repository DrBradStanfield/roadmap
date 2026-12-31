import AuthenticationServices
import HealthKit
import PhotosUI
import StoreKit
import UserNotifications
import XCTest
@testable import HealthRoadmap

@MainActor
final class SwitcherCoverProbe: XCTestCase, ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { scene.windows[0] }
    var scene: UIWindowScene { UIApplication.shared.connectedScenes.first as! UIWindowScene }
    func testProbe() async throws {
        var log: [String] = []
        let names: [Notification.Name] = [UIScene.willDeactivateNotification, UIScene.didActivateNotification, UIScene.didEnterBackgroundNotification]
        let o = names.map { n in NotificationCenter.default.addObserver(forName: n, object: nil, queue: nil) { _ in log.append(n.rawValue) } }
        func say(_ what: String) async throws { try await Task.sleep(for: .seconds(4)); print("PROBE \(what): \(log) state \(scene.activationState.rawValue) cover \(SwitcherCover.shared.state)"); log = [] }
        try await say("start")
        let top = { var c = self.scene.keyWindow!.rootViewController!; while let p = c.presentedViewController { c = p }; return c }
        let host = top()
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.pdf])
        host.present(picker, animated: true); try await say("file picker"); picker.dismiss(animated: true); try await say("file picker closed")
        let share = UIActivityViewController(activityItems: ["x"], applicationActivities: nil)
        host.present(share, animated: true); try await say("share"); share.dismiss(animated: true); try await say("share closed")
        let photos = PHPickerViewController(configuration: PHPickerConfiguration())
        host.present(photos, animated: true); try await say("photos"); photos.dismiss(animated: true); try await say("photos closed")
        AppStore.requestReview(in: scene); try await say("review")
        let session = ASWebAuthenticationSession(url: URL(string: "https://www.dropbox.com/oauth2/authorize")!, callbackURLScheme: "x") { _, e in print("PROBE auth ended \(String(describing: e))") }
        session.presentationContextProvider = self
        print("PROBE auth start", session.start()); try await say("sign-in")
        session.cancel(); try await say("sign-in cancelled")
        Task { try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) }
        try await say("notifications")
        Task { try? await HKHealthStore().requestAuthorization(toShare: [], read: [HKQuantityType(.vo2Max)]) }
        try await say("health")
        _ = o
    }
}
