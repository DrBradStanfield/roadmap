import XCTest

/// SwiftUI makes its accessibility elements only while something asks for them, as a UI test does. This turns that on inside
/// the unit-test app, in the simulator only, and puts it back after the test.
@MainActor
enum Automation {
    static func on(_ test: XCTestCase) throws {
        let library = try XCTUnwrap(dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW) ?? ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"].flatMap {
            dlopen($0 + "/usr/lib/libAccessibility.dylib", RTLD_NOW)
        })
        let set = unsafeBitCast(try XCTUnwrap(dlsym(library, "_AXSSetAutomationEnabled")), to: (@convention(c) (Int32) -> Void).self)
        let get = unsafeBitCast(try XCTUnwrap(dlsym(library, "_AXSAutomationEnabled")), to: (@convention(c) () -> Int32).self)
        let before = get()
        set(1)
        test.addTeardownBlock { set(before) }
    }

    /// The first element, in reading order, that says this value.
    static func find(value: String, in root: NSObject) -> NSObject? {
        if root.accessibilityValue == value { return root }
        let count = root.accessibilityElementCount()
        let made = (0..<(count == NSNotFound ? 0 : count)).compactMap { root.accessibilityElement(at: $0) as? NSObject }
        return (made + ((root as? UIView)?.subviews ?? [])).lazy.compactMap { find(value: value, in: $0) }.first
    }
}
