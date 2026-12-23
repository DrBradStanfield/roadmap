import SwiftUI
import XCTest
@testable import HealthRoadmap

@MainActor
final class ChatPendingShots: XCTestCase {
    func testShootThePendingLine_US52_AC6g() throws {
        guard let folder = ProcessInfo.processInfo.environment["THINKING_SHOTS"] else {
            throw XCTSkip("Set TEST_RUNNER_THINKING_SHOTS=<folder> to write the design shots.")
        }
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        // No server, no real chat in the PNGs.
        let question = ChatLine(role: .user, text: "Is my LDL OK?")
        let answer = ChatLine(role: .assistant, text: "Your LDL is above the target for your risk. A repeat test in three months")
        // Turn on Reduce Motion in the simulator for the still indicator.
        let motion = UIAccessibility.isReduceMotionEnabled ? "-reduce-motion" : ""
        let shots: [(String, [ChatLine], String, UIUserInterfaceStyle, DynamicTypeSize)] = [
            ("thinking-light", [question], "Thinking…", .light, .large),
            ("thinking-dark", [question], "Thinking…", .dark, .large),
            ("answering-light", [question, answer], "Answering…", .light, .large),
            ("answering-dark", [question, answer], "Answering…", .dark, .large),
            ("answering-light-ax5", [question, answer], "Answering…", .light, .accessibility5),
        ]
        for (name, lines, words, style, size) in shots {
            let page = VStack(alignment: .leading, spacing: 12) {
                ForEach(lines) { ChatBubble(line: $0) }
                ChatPendingLine(words: words)
                Spacer()
            }
            .padding()
            .dynamicTypeSize(size)
            let host = UIHostingController(rootView: page)
            host.view.backgroundColor = .systemBackground
            let window = UIWindow(windowScene: scene)
            // iPhone SE width in points.
            window.frame = CGRect(x: 0, y: 0, width: 375, height: size.isAccessibilitySize ? 700 : 280)
            window.overrideUserInterfaceStyle = style
            window.rootViewController = host
            window.isHidden = false
            RunLoop.main.run(until: .now.addingTimeInterval(0.5))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
                _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: folder).appending(path: "\(name)\(motion).png"))
            window.isHidden = true
        }
    }
}
